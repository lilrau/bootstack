"use client";

import Lenis from "lenis";
import { useEffect } from "react";

/** Smooth wheel scrolling for the landing page. The builder keeps native scrolling. */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ autoRaf: true, smoothWheel: true, duration: 1.1, anchors: true });
    return () => lenis.destroy();
  }, []);
  return null;
}
