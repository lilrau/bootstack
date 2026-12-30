"use client";

import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { wallChoice } from "@/lib/wall-choice";
import { useCopy, useLanding, type LandingApp } from "../context";
import { FlatKeyboard } from "./flat-keyboard";
import { KeyLabel, type Pointed } from "./key-label";
import { useExample } from "./use-example";

const indexOf = (target: EventTarget): number | null => {
  const key = target instanceof Element ? target.closest<HTMLElement>("[data-app]") : null;
  return key ? Number(key.dataset.app) : null;
};

/** Every app of the catalog as a key. Pressing one picks it. */
export function Keyboard() {
  const copy = useCopy();
  const { apps, distro, picked } = useLanding();
  const root = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<(Pointed & { index: number }) | null>(null);
  const [active, setActive] = useState(0);
  const typed = useRef({ text: "", at: 0 });
  const example = useExample(picked.length === 0);
  const down = useMemo(() => new Set(example.length > 0 ? example : picked.map((app) => app.id)), [example, picked]);

  /** Puts the label over a key, wherever that key is right now. */
  const pointAt = (index: number | null) => {
    const app = index === null ? undefined : apps[index];
    const box = root.current?.getBoundingClientRect();
    const key = root.current?.querySelector(`[data-app="${index}"]`)?.getBoundingClientRect();
    setPointed(index !== null && app && box && key ? { app, index, x: key.left - box.left, y: key.top - box.top } : null);
  };
  const point = (event: PointerEvent | FocusEvent | MouseEvent) => pointAt(indexOf(event.target));
  const follow = () => {
    if (pointed) pointAt(pointed.index);
  };

  // A finger is gone as soon as it lifts, and also passes over keys to scroll. Only its tap counts.
  const hover = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    if (event.type === "pointerleave") setPointed(null);
    else point(event);
  };

  const press = (app: LandingApp | undefined) => {
    if (app?.source) wallChoice.toggle(app.id);
  };

  const onClick = (event: MouseEvent) => {
    point(event);
    const index = indexOf(event.target);
    if (index === null) return;
    setActive(index);
    press(apps[index]);
  };

  const focusKey = (index: number) => {
    setActive(index);
    root.current?.querySelector<HTMLElement>(`[data-app="${index}"]`)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || indexOf(event.target) === null) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      press(apps[active]);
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
    const next = event.key === "Home" ? 0 : event.key === "End" ? keys.length - 1 : neighbor(keys, active, event.key);
    if (next === null) return;
    event.preventDefault();
    focusKey(next);
  };

  useEffect(() => {
    const hide = () => setPointed(null);
    window.addEventListener("resize", hide);
    return () => window.removeEventListener("resize", hide);
  }, []);

  return (
    <div ref={root} className="keyboard-area" onPointerOver={hover} onPointerLeave={hover} onFocus={point} onBlur={() => setPointed(null)} onClick={onClick} onKeyDown={onKeyDown}>
      <p className="keyboard-note" aria-hidden={example.length === 0} data-shown={example.length > 0 || undefined}>
        {copy.keyboard.example}
      </p>
      <FlatKeyboard apps={apps} distro={distro.name} down={down} picked={picked} active={active} onScroll={follow} />
      {pointed ? <KeyLabel pointed={pointed} distro={distro.name} /> : null}
    </div>
  );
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
