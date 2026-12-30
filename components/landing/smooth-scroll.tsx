"use client";

import Lenis from "lenis";
import { useEffect } from "react";
import { aim, PULL, type Told, wish } from "./story/pace";

/** Null while the page is not the stage of the story. */
function toldPart(): Told | null {
  const story = document.querySelector<HTMLElement>(".story[data-stage]");
  if (!story) return null;
  const window = document.documentElement.clientHeight;
  return { end: story.getBoundingClientRect().bottom + scrollY - window, window };
}

/** Smooth wheel scrolling for the landing page, no faster than the story can be seen. The builder keeps native scrolling. */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let wanted: number | null = null;
    let aimed = 0;
    let frame = 0;
    const follow = () => {
      frame = 0;
      const told = toldPart();
      // Something else took over, like a link to another step.
      if (wanted === null || !told || lenis.targetScroll !== aimed) {
        wanted = null;
        return;
      }
      const next = Math.round(aim(lenis.animatedScroll, wanted, told));
      lenis.scrollTo(next, { programmatic: false, lerp: PULL / 60 });
      aimed = lenis.targetScroll;
      // The end of the page may come first.
      if (next === Math.round(wanted) || aimed !== next) wanted = null;
      else frame = requestAnimationFrame(follow);
    };
    const lenis = new Lenis({
      autoRaf: true,
      smoothWheel: true,
      duration: 1.1,
      anchors: true,
      virtualScroll: ({ deltaX, deltaY, event }) => {
        if (!event.type.includes("wheel") || event.ctrlKey || Math.abs(deltaX) >= Math.abs(deltaY)) return true;
        const told = toldPart();
        const at = lenis.animatedScroll;
        if (!told || (at >= told.end && at + deltaY >= told.end)) {
          wanted = null;
          return true;
        }
        if (event.cancelable) event.preventDefault();
        wanted = wish(at, wanted ?? (lenis.isScrolling === "smooth" ? lenis.targetScroll : null), deltaY, told);
        aimed = lenis.targetScroll;
        if (!frame) follow();
        return false;
      },
    });
    return () => {
      cancelAnimationFrame(frame);
      lenis.destroy();
    };
  }, []);
  return null;
}
