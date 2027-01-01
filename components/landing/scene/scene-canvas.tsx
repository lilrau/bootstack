"use client";

import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState, type PointerEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { AUTHOR } from "@/lib/site";
import { CONTACTS, LETTERS } from "../author";
import { type LandingApp, useCopy } from "../context";
import type { Spot } from "../keyboard/key-label";
import { layoutKeyboard, STRIP, WIDE } from "../keyboard/layout";
import { followPage, framesOf, placeLinks } from "./page";
import type { Pose } from "./pose";
import type { KeyboardScene, KeyLook } from "./scene";
import { STAGE_ID } from "./stage-id";
import type { Tale } from "./tale";

export interface SceneHandle {
  /** Where the label of a key goes, in the window. Null while there is no scene. */
  locate: (index: number) => Spot | null;
  /** Brings a key into view, for whoever moves with the arrows. */
  reveal: (index: number) => void;
}

interface SceneCanvasProps {
  ref: Ref<SceneHandle>;
  apps: readonly LandingApp[];
  categories: readonly { name: string; count: number; full: boolean }[];
  down: ReadonlySet<string>;
  /** What happens to the keys further down. Told in 3D only on a large screen. */
  story: Tale;
  pointed: number | null;
  /** From here on the scene is what people see, or no longer. */
  onReady: (ready: boolean) => void;
  onPoint: (index: number | null) => void;
  onPress: (index: number) => void;
  /** After anything moved, so that labels can follow. */
  onFrame: () => void;
}

const LARGE = "(min-width: 1024px)";
/** With room for a whole step of the story in the window. */
const STAGE = "(min-width: 1024px) and (min-height: 600px)";
/** Keys smaller than this say nothing anymore. A window too low for them scrolls instead. */
const SMALLEST = 25;

/** Not for those who asked for calm or for less data, nor for machines that would draw it without a graphics card. */
function wanted(): boolean {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return false;
  const context = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
  if (!context) return false;
  // Chrome does not count its own software renderer as a caveat, and that one makes the whole page slow.
  const details = context.getExtension("WEBGL_debug_renderer_info");
  const renderer = String(context.getParameter(details?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER));
  context.getExtension("WEBGL_lose_context")?.loseContext();
  return !/swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
}

/** The colors of `landing.css`, for a place that CSS does not reach. */
function readColors(element: HTMLElement) {
  const probe = document.createElement("i");
  probe.hidden = true;
  element.append(probe);
  const read = (name: string) => getComputedStyle(probe).getPropertyValue(name).trim();
  const plain = { key: [read("--key"), read("--key-legend")], off: [read("--key-off"), read("--key-off-legend")], case: read("--case"), ink: read("--rail-ink"), enter: [read("--cta"), read("--cta-ink")], plain: [read("--key-mod"), read("--key-mod-legend")] } as const;
  const sources = Object.fromEntries(
    ["native", "vendor", "flatpak", "aur", "snap", "script"].map((source) => {
      probe.dataset.key = source;
      return [source, [read("--cap"), read("--cap-legend")] as const];
    }),
  );
  probe.remove();
  return { ...plain, sources };
}

const floorColor = (element: HTMLElement) => getComputedStyle(element).getPropertyValue("--scene").trim();

export function SceneCanvas({ ref, apps, categories, down, story, pointed, onReady, onPoint, onPress, onFrame }: SceneCanvasProps) {
  const { signature } = useCopy();
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<KeyboardScene | null>(null);
  const colors = useRef<ReturnType<typeof readColors> | null>(null);
  const drag = useRef<{ x: number; pan: number; moved: boolean; index: number | null } | null>(null);
  const pan = useRef(0);
  /** Where the mouse rests, because the keys also move under it. Null when somebody uses the keyboard instead. */
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const [mode, setMode] = useState<"small" | "large" | "stage" | null>(null);
  const large = mode === "large" || mode === "stage";
  const staged = mode === "stage";
  /** Past the first screen, where the keys belong to the story. */
  const [away, setAway] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  const looks = useEffectEvent((): KeyLook[] => {
    const set = colors.current;
    if (!set) return [];
    const told = new Set(story.apps);
    const keys = apps.map((app, index): KeyLook => {
      const picked = app.source !== null && (down.has(app.id) || (away && told.has(index)));
      const [cap = "#fff", legend = "#000"] = picked && app.source ? (set.sources[app.source] ?? []) : app.source ? set.key : set.off;
      return { cap, legend, picked };
    });
    // A category with nothing left to pick lights up, like the chosen distro.
    const groups = categories.map(({ full }): KeyLook => {
      const [cap = "#000", legend = "#fff"] = full ? set.key : set.plain;
      return { cap, legend, picked: full };
    });
    return [...keys, ...groups];
  });

  const pointTo = ({ x, y }: { x: number; y: number }) => {
    const letter = scene.current?.letterAt(x, y) ?? null;
    scene.current?.pointLetter(letter);
    const index = letter === null ? (scene.current?.keyAt(x, y) ?? null) : null;
    if (canvas.current) canvas.current.style.cursor = letter === null && (index === null || away) ? "" : "pointer";
    onPoint(index);
  };
  const finish = useEffectEvent((done: boolean) => {
    setReady(done);
    onReady(done);
  });
  const frame = useEffectEvent(() => {
    if (mouse.current) pointTo(mouse.current);
    onFrame();
    placeLinks(scene.current);
  });
  const tellStory = useEffectEvent(() => story);
  const travel = useEffectEvent((progress: number) => {
    setAway(progress > 0.02);
    // Without a mouse nobody points anymore at what goes away.
    if (progress > 0.02 && !mouse.current) onPoint(null);
  });

  useEffect(() => {
    const queries = [window.matchMedia(LARGE), window.matchMedia(STAGE)] as const;
    const update = () => setMode(queries[1].matches ? "stage" : queries[0].matches ? "large" : "small");
    const idle = window.setTimeout(() => {
      if (!wanted()) return;
      update();
      for (const query of queries) query.addEventListener("change", update);
    }, 300);
    return () => {
      clearTimeout(idle);
      for (const query of queries) query.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    const element = canvas.current;
    const area = document.querySelector<HTMLElement>(".keyboard-area");
    const hero = area?.parentElement;
    if (mode === null || failed || !element || !area || !hero) return;
    let over = false;
    let made: KeyboardScene | null = null;
    const cleanups: (() => void)[] = [];
    const start = async () => {
      const { createScene } = await import("./scene");
      if (over) return;
      const set = readColors(element);
      colors.current = set;
      made = await createScene({
        canvas: element,
        apps,
        layout: layoutKeyboard(
          categories.map(({ count }) => count),
          large ? WIDE : STRIP,
        ),
        categories: categories.map(({ name }) => name),
        // Without their fallbacks, which are local fonts that many machines lack, and then loading them fails.
        fontFamily: getComputedStyle(element).fontFamily.split(",")[0] || "sans-serif",
        codeFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-martian-mono").split(",")[0] || "monospace",
        colors: { case: set.case, ink: set.ink, plain: set.plain, enter: set.enter, letters: LETTERS.map((source) => set.sources[source] ?? set.key) },
        author: { name: AUTHOR.name, contacts: CONTACTS.map(([id]) => signature.contacts[id]) },
        light: !large,
        decorated: staged,
        onLost: () => setFailed(true),
      });
      if (over) return made.dispose();
      const built = made;
      scene.current = built;
      // How much the first screen grows, so that the page can scroll to the end of the keyboard.
      let below = 0;
      cleanups.push(() => hero.style.removeProperty("--below"));
      const measure = () => {
        const { width, height } = element.getBoundingClientRect();
        const seen = document.documentElement.clientHeight;
        // A large screen shows exactly one window of it, whatever the flat keyboard would take.
        return { width, own: large ? seen : Math.round(height - below), window: seen };
      };
      const fit = (seconds: number) => {
        const { width, own, window: seen } = measure();
        built.resize(width, own + below, seen);
        const pose = heroPose(built, hero, element, large);
        // A phone needs keys for a finger, and there the page scrolls too.
        below = staged || (large && pose.pitch > SMALLEST + 0.1) ? 0 : Math.max(0, Math.round(built.lowest(pose) + 96 - own));
        hero.style.setProperty("--below", `${below}px`);
        built.resize(width, own + below, seen);
        built.move(pose, seconds);
        if (staged) built.frame(framesOf(width, seen));
      };
      let fitted = measure();
      built.resize(fitted.width, element.getBoundingClientRect().height, fitted.window);
      built.look(looks(), true);
      built.move(flatPose(area, element));
      built.onFrame(frame);
      pan.current = 0;
      built.pan(0, true);
      built.tell(tellStory());
      built.tint(floorColor(element));
      if (staged) cleanups.push(followPage(built, hero, travel));
      // One frame exactly over the flat keyboard, then it tilts.
      requestAnimationFrame(() => {
        if (over) return;
        finish(true);
        // Whoever is already further down does not see it, and needs the story in its place at once.
        if (window.scrollY > 40) fit(0);
        else setTimeout(() => !over && fit(1.7), 160);
      });
      const resized = new ResizeObserver(() => {
        const now = measure();
        if (Math.abs(now.width - fitted.width) < 1 && Math.abs(now.own - fitted.own) < 2 && now.window === fitted.window) return;
        fitted = now;
        fit(0);
      });
      resized.observe(element);
      const seen = new IntersectionObserver(([entry]) => built.setVisible(entry?.isIntersecting ?? true));
      seen.observe(element);
      cleanups.push(() => resized.disconnect(), () => seen.disconnect());
    };
    // Whatever goes wrong here, the flat keyboard is still there.
    start().catch((error: unknown) => {
      console.info("The 3D keyboard stays off:", error);
      if (!over) setFailed(true);
    });
    return () => {
      over = true;
      for (const cleanup of cleanups) cleanup();
      finish(false);
      scene.current = null;
      made?.dispose();
    };
    // The catalog never changes; its colors do, below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, failed]);

  useEffect(() => scene.current?.look(looks()), [apps, categories, down, story, away, ready]);
  useEffect(() => {
    scene.current?.tell(story);
    // Another distro is another floor.
    if (canvas.current) scene.current?.tint(floorColor(canvas.current));
  }, [story]);
  useEffect(() => scene.current?.point(pointed), [pointed]);

  const limits = () => scene.current?.limits() ?? { least: 0, most: 0 };
  const panTo = (target: number) => {
    const { least, most } = limits();
    pan.current = Math.min(most, Math.max(least, target));
    scene.current?.pan(pan.current);
  };

  /** Slides a key to the middle, unless it is already further inside than a share of the width. */
  const bringIn = (index: number, inside: number) => {
    const x = scene.current?.restOf(index)?.x;
    const width = canvas.current?.getBoundingClientRect().width ?? 0;
    if (x === undefined || (x > width * inside && x < width * (1 - inside))) return;
    panTo(pan.current + width / 2 - x);
  };

  useImperativeHandle(ref, () => ({
    locate(index) {
      const spot = ready ? scene.current?.topOf(index) : null;
      const box = canvas.current?.getBoundingClientRect();
      return spot && box ? { ...spot, x: spot.x + box.left, y: spot.y + box.top } : null;
    },
    reveal(index) {
      mouse.current = null;
      // The keyboard is on the first screen, all of it.
      if (staged) window.scrollTo({ top: 0, behavior: "instant" });
      bringIn(index, 0.12);
      // The browser would scroll to the flat key, which is somewhere else.
      const y = (scene.current?.restOf(index)?.y ?? 0) + (canvas.current?.getBoundingClientRect().top ?? 0);
      const [top, bottom] = [130, window.innerHeight - (large ? 20 : 130)];
      if (y < top || y > bottom) window.scrollBy({ top: y < top ? y - top : y - bottom, behavior: "smooth" });
    },
  }));

  const at = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top, width: box.width };
  };

  const onPointerMove = (event: PointerEvent) => {
    const { x, y, width } = at(event);
    const held = drag.current;
    if (held && event.pointerType !== "mouse") {
      if (Math.abs(event.clientX - held.x) > 8) held.moved = true;
      if (held.moved) {
        scene.current?.hold(null);
        panTo(held.pan + (event.clientX - held.x) * 1.15);
      }
      return;
    }
    if (event.pointerType === "touch") return;
    mouse.current = { x, y };
    pointTo(mouse.current);
    // The end of a long keyboard comes closer as the pointer goes there.
    if (away) return;
    const { least, most } = limits();
    const share = Math.max(-1, Math.min(1, ((x / width) * 2 - 1) * 1.1));
    panTo(share > 0 ? least * share : -most * share);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const { x, y } = at(event);
    const letter = scene.current?.letterAt(x, y) ?? null;
    if (letter !== null) scene.current?.holdLetter(letter);
    // Further down the keys only say what they are.
    if (away) return;
    const index = scene.current?.keyAt(x, y) ?? null;
    drag.current = { x: event.clientX, pan: pan.current, moved: false, index };
    scene.current?.hold(index !== null && (index >= apps.length || apps[index]?.source) ? index : null);
  };

  const onPointerUp = (event: PointerEvent) => {
    const held = drag.current;
    drag.current = null;
    scene.current?.hold(null);
    scene.current?.releaseLetters();
    if (!held || held.moved || event.type !== "pointerup") return;
    onPoint(held.index);
    if (held.index === null) return;
    onPress(held.index);
    // A mouse already moves the keyboard by itself.
    if (held.index >= apps.length && event.pointerType !== "mouse") bringIn(held.index, 0.5);
  };

  const drawn = (
    <canvas
      ref={canvas}
      aria-hidden
      data-ready={ready || undefined}
      className="scene-canvas"
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={(event) => {
        if (event.pointerType === "touch") return;
        mouse.current = null;
        scene.current?.pointLetter(null);
        onPointerUp(event);
        onPoint(null);
      }}
    />
  );
  const stage = staged ? document.getElementById(STAGE_ID) : null;
  return stage ? createPortal(drawn, stage) : drawn;
}

/** Where the canvas is in the window while the first screen is in it. */
function restBox(canvas: HTMLElement) {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  // One that sticks to the window is there already, and the rest of the page would be further up.
  return { left, top: canvas.parentElement?.id === STAGE_ID ? -window.scrollY : top, width, height };
}

/** Exactly over the flat keyboard. */
function flatPose(area: HTMLElement, canvas: HTMLElement): Pose {
  const box = restBox(canvas);
  const body = area.querySelector(".keyboard-case")?.getBoundingClientRect() ?? box;
  // The bottom row of the layout in use is exactly as high as a key.
  const pitch = Math.max(...[...area.querySelectorAll(".keyboard-bottom")].map((row) => row.getBoundingClientRect().height)) || 40;
  return { x: body.left + body.width / 2 - box.left - box.width / 2, y: body.top + body.height / 2 - box.top - document.documentElement.clientHeight / 2, pitch, tilt: 0, turn: 0 };
}

/** Leaning on the desk, larger than the screen, and as high as the text leaves room for. */
function heroPose(scene: KeyboardScene, hero: HTMLElement, canvas: HTMLElement, large: boolean): Pose {
  const box = restBox(canvas);
  const space = large ? 20 : 12;
  const texts = [...hero.querySelectorAll("[data-clear]")].flatMap((text) => {
    const { left, right, bottom } = text.getBoundingClientRect();
    return [left, right].map((x) => ({ x: x - box.left, y: bottom - box.top + space }));
  });
  if (!large) {
    // Keys for a finger, and larger ones where there is room between the text and the distros.
    const room = document.documentElement.clientHeight - 90 - (Math.max(...texts.map(({ y }) => y)) + box.top + window.scrollY);
    return scene.under({ pitch: Math.min(92, Math.max(54, room / 9.4)), tilt: 26, turn: 0 }, 8, texts);
  }
  const seen = document.documentElement.clientHeight;
  const dock = document.querySelector(".dock-case")?.getBoundingClientRect();
  // The distros rest at the lower edge of the window, wherever the page is scrolled to.
  const floor = [{ x: 0, y: seen - 6 }, ...(dock ? [{ x: dock.left - box.left - 8, y: seen - dock.height - 24 }] : [])];
  return scene.between({ tilt: 50, turn: -13 }, box.width * 0.04, texts, floor, [SMALLEST, box.width / 25]);
}
