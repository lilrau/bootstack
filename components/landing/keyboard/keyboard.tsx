"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { wallChoice } from "@/lib/wall-choice";
import { useCopy, useLanding, type LandingApp } from "../context";
import { FlatKeyboard } from "./flat-keyboard";
import { KeyLabel, type Pointed } from "./key-label";
import { SceneCanvas, type SceneHandle } from "../scene/scene-canvas";
import { useExample } from "./use-example";

const indexOf = (target: EventTarget): number | null => {
  const key = target instanceof Element ? target.closest<HTMLElement>("[data-app]") : null;
  return key ? Number(key.dataset.app) : null;
};

/** Every app of the catalog as a key. Pressing one picks it. */
export function Keyboard() {
  const copy = useCopy();
  const { apps, categories, distro, picked } = useLanding();
  const named = useMemo(() => categories.map(({ id, count }) => ({ name: copy.keyboard.categories[id] ?? id, count })), [categories, copy]);
  const root = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [active, setActive] = useState(0);
  const typed = useRef({ text: "", at: 0 });
  const example = useExample(picked.length === 0);
  const down = useMemo(() => new Set(example.length > 0 ? example : picked.map((app) => app.id)), [example, picked]);

  const scene = useRef<SceneHandle>(null);
  const [solid, setSolid] = useState(false);
  const [ring, setRing] = useState(false);

  /** Where the label of a key goes, wherever that key is right now. */
  const spotOf = (index: number): Pointed | null => {
    const app = apps[index];
    const key = root.current?.querySelector(`[data-app="${index}"]`)?.getBoundingClientRect();
    if (!app || !key) return null;
    return { app, index, ...(scene.current?.locate(index) ?? { x: key.left, y: key.top, width: key.width }) };
  };
  const pointAt = (index: number | null) => setPointed((before) => settled(before, index === null ? null : spotOf(index)));
  // Asks for the latest key, because a frame of the scene can come between a new key and its render.
  const follow = () => setPointed((before) => settled(before, before && spotOf(before.index)));

  const onFocus = (event: FocusEvent) => {
    const index = indexOf(event.target);
    if (index === null) return;
    setRing(event.target.matches(":focus-visible"));
    scene.current?.reveal(index);
    pointAt(index);
  };

  // A finger is gone as soon as it lifts, and also passes over keys to scroll. Only its tap counts.
  const hover = (event: PointerEvent) => {
    if (event.pointerType === "touch" || event.target instanceof HTMLCanvasElement) return;
    pointAt(event.type === "pointerleave" ? null : indexOf(event.target));
  };

  const press = (app: LandingApp | undefined) => {
    if (app?.source) wallChoice.toggle(app.id);
  };

  const choose = (index: number) => {
    setActive(index);
    pointAt(index);
    press(apps[index]);
  };
  const onClick = (event: MouseEvent) => {
    const index = indexOf(event.target);
    if (index !== null) return choose(index);
    // The key of a category brings its apps into view, on a keyboard that is wider than the screen.
    const group = event.target instanceof Element && event.target.closest("[data-category]")?.parentElement;
    if (group) group.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest", inline: "center" });
  };

  const focusKey = (index: number) => {
    setActive(index);
    root.current?.querySelector<HTMLElement>(`[data-app="${index}"]`)?.focus({ preventScroll: solid });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const from = indexOf(event.target);
    if (event.ctrlKey || event.metaKey || event.altKey || from === null) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      press(apps[from]);
      return;
    }
    if (event.key.length === 1) {
      const now = event.timeStamp;
      const text = (now - typed.current.at < 900 ? typed.current.text : "") + event.key;
      typed.current = { text, at: now };
      const found = findApp(apps, text);
      if (found !== null) focusKey(found);
      return;
    }
    const keys = [...(root.current?.querySelectorAll<HTMLElement>("[data-app]") ?? [])];
    const next = event.key === "Home" ? 0 : event.key === "End" ? keys.length - 1 : neighbor(keys, from, event.key);
    if (next === null) return;
    event.preventDefault();
    focusKey(next);
  };

  const followed = useRef(follow);
  useEffect(() => {
    followed.current = follow;
  });
  useEffect(() => {
    const update = () => followed.current();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
    };
  }, []);
  // A tap somewhere else puts the label away.
  useEffect(() => {
    if (!pointed) return;
    const away = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setPointed(null);
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [pointed]);
  const onFrame = useCallback(() => followed.current(), []);

  return (
    <div ref={root} className="keyboard-area" data-solid={solid || undefined} onPointerOver={hover} onPointerLeave={hover} onFocus={onFocus} onBlur={() => setPointed(null)} onClick={onClick} onKeyDown={onKeyDown}>
      <SceneCanvas ref={scene} apps={apps} categories={named} down={down} pointed={pointed?.index ?? null} onReady={setSolid} onPoint={pointAt} onPress={choose} onFrame={onFrame} />
      <p data-clear className="keyboard-note" aria-hidden={example.length === 0} data-shown={example.length > 0 || undefined}>
        {copy.keyboard.example}
      </p>
      <FlatKeyboard apps={apps} categories={categories} distro={distro.name} down={down} picked={picked} active={active} onScroll={follow} />
      {pointed ? <KeyLabel pointed={pointed} distro={distro.name} ring={solid && ring} /> : null}
    </div>
  );
}

/** The same object when nothing moved, so that React has nothing to do. */
function settled(before: Pointed | null, now: Pointed | null): Pointed | null {
  return before && now && before.app === now.app && Math.abs(before.x - now.x) + Math.abs(before.y - now.y) < 0.5 ? before : now;
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}+]/gu, "");

/** "vscode", "visual" and "code" all find Visual Studio Code. A name that starts with the text comes first. */
export function findApp(apps: readonly Pick<LandingApp, "id" | "name">[], text: string): number | null {
  const wanted = plain(text);
  if (!wanted) return null;
  const names = apps.map((app) => [plain(app.name), plain(app.id)] as const);
  for (const match of [(name: string) => name === wanted, (name: string) => name.startsWith(wanted), (name: string) => name.includes(wanted)]) {
    const index = names.findIndex((both) => both.some(match));
    if (index >= 0) return index;
  }
  return null;
}

/** The closest key in the direction of an arrow, whatever way the keyboard is laid out. */
function neighbor(keys: readonly HTMLElement[], from: number, arrow: string): number | null {
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[arrow];
  const start = keys[from]?.getBoundingClientRect();
  if (!direction || !start) return null;
  const [dx = 0, dy = 0] = direction;
  let best: { index: number; distance: number } | null = null;
  for (const [index, key] of keys.entries()) {
    const box = key.getBoundingClientRect();
    const along = (box.left - start.left) * dx + (box.top - start.top) * dy;
    if (along <= 1) continue;
    const across = Math.abs((box.left - start.left) * dy) + Math.abs((box.top - start.top) * dx);
    // Staying in the row or column matters more than being near.
    const distance = along + across * 6;
    if (!best || distance < best.distance) best = { index, distance };
  }
  return best?.index ?? null;
}
