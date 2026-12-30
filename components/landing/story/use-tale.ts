"use client";

import { useMemo } from "react";
import { useCopy, useLanding } from "../context";
import type { Tale } from "../scene/tale";
import { railsOf } from "./rails";
import { useStory } from "./use-story";

/** The story for the 3D scene, with the same rails and words as the one in HTML. */
export function useTale(): Tale {
  const copy = useCopy();
  const { apps: all, distro, picked } = useLanding();
  const { apps } = useStory();
  return useMemo(() => {
    const places = new Map(all.map((app, index) => [app.id, index]));
    const placesOf = (some: readonly { id: string }[]) => some.flatMap(({ id }) => places.get(id) ?? []);
    return {
      rails: railsOf(apps).map(({ source, parts, more }) => ({
        source,
        name: copy.sources[source](distro.name),
        parts: parts.map(({ command, apps: some }) => ({ command, apps: placesOf(some) })),
        more: more > 0 ? copy.story.more(more) : "",
      })),
      apps: placesOf(apps),
      enter: (picked.length > 0 ? copy.carry(picked.length) : copy.open).join(" "),
      distro: distro.name,
    };
  }, [all, apps, copy, distro, picked]);
}
