"use client";

import { useEffect, useMemo, useState } from "react";
import { useLanding } from "../context";

/** A machine many people would recognize. It shows what the keyboard does until somebody presses a key, and never reaches the builder. */
export const EXAMPLE = ["firefox", "git", "docker", "vscode", "nodejs", "spotify", "discord", "steam", "starship"] as const;

/** The keys of the example that are down by now. They go down one by one, once, after the page had time to be read. */
export function useExample(empty: boolean): readonly string[] {
  const { apps } = useLanding();
  const [count, setCount] = useState(0);
  const [over, setOver] = useState(false);
  // The first choice ends it for good: after "Clear", keys that light up by themselves would look like a mistake.
  if (!empty && !over) setOver(true);

  useEffect(() => {
    if (over || count >= EXAMPLE.length) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => setCount(calm ? EXAMPLE.length : count + 1), calm ? 0 : count === 0 ? 1400 : 170);
    return () => clearTimeout(timer);
  }, [count, over]);

  return useMemo(() => {
    if (over) return [];
    const here = new Set(apps.filter((app) => app.source).map((app) => app.id));
    return EXAMPLE.slice(0, count).filter((id) => here.has(id));
  }, [apps, count, over]);
}
