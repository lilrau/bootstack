"use client";

import type { DistroId } from "@bootstack/core";
import { useSyncExternalStore } from "react";

/*
 * What was picked on the keyboard of the landing page. The tab remembers it,
 * because another language is another document and would start from nothing.
 */
export interface WallChoice {
  apps: readonly string[];
  /** Null until somebody chooses one. */
  distro: DistroId | null;
}

/** The distro of the page until then. */
export const FIRST_DISTRO: DistroId = "ubuntu";
export const CHOICE_KEY = "bootstack:landing";

const NOTHING: WallChoice = { apps: [], distro: null };
let choice: WallChoice | null = null;
const listeners = new Set<() => void>();

function read(): WallChoice {
  try {
    const saved = JSON.parse(sessionStorage.getItem(CHOICE_KEY) ?? "null") as Partial<WallChoice> | null;
    // Names that no longer exist are harmless: the keyboard and the link only take apps they know.
    const apps = Array.isArray(saved?.apps) ? saved.apps.filter((id) => typeof id === "string") : [];
    return { apps, distro: typeof saved?.distro === "string" ? saved.distro : null };
  } catch {
    return NOTHING;
  }
}

const current = (): WallChoice => (choice ??= read());

function set(next: Partial<WallChoice>): void {
  choice = { ...current(), ...next };
  try {
    sessionStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {
    // Without storage it lasts as long as the page.
  }
  for (const listener of listeners) listener();
}

export const wallChoice = {
  toggle(id: string) {
    const { apps } = current();
    set({ apps: apps.includes(id) ? apps.filter((entry) => entry !== id) : [...apps, id] });
  },
  /** All of them at once, for a whole category. */
  pick(ids: readonly string[]) {
    set({ apps: [...new Set([...current().apps, ...ids])] });
  },
  drop(ids: readonly string[]) {
    set({ apps: current().apps.filter((id) => !ids.includes(id)) });
  },
  clear() {
    set({ apps: [] });
  },
  setDistro(distro: DistroId) {
    set({ distro });
  },
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useWallChoice = (): WallChoice => useSyncExternalStore(subscribe, current, () => NOTHING);

/** Written by hand instead of with the core's `buildQuickLink`, which would pull the whole catalog into the landing page. */
export function builderLink({ apps, distro }: WallChoice): string {
  if (apps.length > 0) return `/dashboard#apps=${apps.join(",")}&distro=${distro ?? FIRST_DISTRO}`;
  return distro ? `/dashboard#distro=${distro}` : "/dashboard";
}
