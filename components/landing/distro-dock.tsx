"use client";

import { DistroGlyph } from "@/components/brand-icon";
import { wallChoice } from "@/lib/wall-choice";
import { useCopy, useLanding } from "./context";

/** A second, tiny keyboard with one key per distro. It stays in reach for the whole story. */
export function DistroDock() {
  const copy = useCopy();
  const { distro, distros } = useLanding();
  return (
    <div className="dock">
      <div role="group" aria-label={copy.distro} className="dock-case">
        {distros.map((entry) => (
          <button key={entry.id} type="button" aria-pressed={entry.id === distro.id} title={entry.name} onClick={() => wallChoice.setDistro(entry.id)} className="dock-key">
            <DistroGlyph id={entry.id} />
            <span className="max-lg:sr-only">{entry.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
