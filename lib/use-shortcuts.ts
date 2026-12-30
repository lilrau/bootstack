"use client";

import { useEffect, useRef } from "react";
import { isTyping } from "./browser";

/**
 * Handlers by key. "mod+k" stands for Ctrl or Command; the rest are single keys,
 * ignored while typing. One that returns false leaves the key to the browser.
 */
export type Shortcuts = Record<string, (() => unknown) | undefined>;

export function useShortcuts(shortcuts: Shortcuts): void {
  const latest = useRef(shortcuts);
  useEffect(() => {
    latest.current = shortcuts;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      const mod = event.ctrlKey || event.metaKey;
      // Anything open on top has its own keys, until it starts to close. Whether the palette may open over it is up to its handler.
      const covered = document.querySelector(':is([role="dialog"], [role="menu"]):not([data-state="closed"])') !== null;
      const name = mod ? `mod+${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}` : event.key;
      if (!mod && (covered || isTyping(event.target))) return;
      if (mod && name !== "mod+k" && (covered || isTyping(event.target))) return;
      const action = latest.current[name];
      if (!action || action() === false) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
