"use client";

import type { DistroId } from "@bootstack/core";
import { useSyncExternalStore } from "react";

/*
 * What was picked on the wall of the landing page. It is kept outside of the
 * wall because every button that leads to the builder takes it along.
 */
interface WallChoice {
  apps: readonly string[];
  /** Null until somebody chooses one. */
  distro: DistroId | null;
}

/** The distro of the wall until then. */
export const FIRST_DISTRO: DistroId = "ubuntu";

const NOTHING: WallChoice = { apps: [], distro: null };
let choice = NOTHING;
const listeners = new Set<() => void>();

function set(next: Partial<WallChoice>): void {
  choice = { ...choice, ...next };
  for (const listener of listeners) listener();
}

export const wallChoice = {
  toggle(id: string) {
    set({ apps: choice.apps.includes(id) ? choice.apps.filter((entry) => entry !== id) : [...choice.apps, id] });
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

export function useWallChoice(): WallChoice {
  return useSyncExternalStore(
    subscribe,
    () => choice,
    () => NOTHING,
  );
}

/** Written by hand instead of with the core's `buildQuickLink`, which would pull the whole catalog into the landing page. */
export function builderLink({ apps, distro }: WallChoice): string {
  if (apps.length > 0) return `/dashboard#apps=${apps.join(",")}&distro=${distro ?? FIRST_DISTRO}`;
  return distro ? `/dashboard#distro=${distro}` : "/dashboard";
}
