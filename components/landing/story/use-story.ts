"use client";

import { useMemo } from "react";
import { useLanding, type LandingApp } from "../context";
import { EXAMPLE } from "../keyboard/use-example";

/** Whose keys the story is about: those that were picked, or the example. */
export function useStory(): { apps: readonly LandingApp[]; example: boolean } {
  const { apps, picked } = useLanding();
  return useMemo(() => {
    if (picked.length > 0) return { apps: picked, example: false };
    return { apps: EXAMPLE.flatMap((id) => apps.find((app) => app.id === id && app.source) ?? []), example: true };
  }, [apps, picked]);
}
