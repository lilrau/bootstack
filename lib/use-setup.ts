"use client";

import { createPlan, type Plan, type Profile } from "@bootstack/core";
import { useState, useSyncExternalStore } from "react";
import { getServerSnapshot, getSnapshot, subscribe, type SetupState } from "./setup-store";

/** The current setup, or null until the browser has loaded it. */
export function useSetup(): SetupState | null {
  return useSyncExternalStore<SetupState | null>(subscribe, getSnapshot, getServerSnapshot);
}

/** The new plan with the items of the old one wherever they are equal, so that a memoized row can tell them apart from changed ones. */
export function keepItems(before: Plan, after: Plan): Plan {
  const known = new Map(before.items.map((item) => [item.key, item]));
  return {
    ...after,
    items: after.items.map((item) => {
      const old = known.get(item.key);
      return old && JSON.stringify(old) === JSON.stringify(item) ? old : item;
    }),
  };
}

/** The plan of a setup. An edit only replaces the items it changes. */
export function usePlan(profile: Profile): Plan {
  const [current, setCurrent] = useState(() => ({ profile, plan: createPlan(profile) }));
  if (current.profile === profile) return current.plan;
  const next = { profile, plan: keepItems(current.plan, createPlan(profile)) };
  setCurrent(next);
  return next.plan;
}
