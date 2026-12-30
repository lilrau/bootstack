"use client";

import { CornerDownLeft } from "lucide-react";
import { memo, type CSSProperties } from "react";
import { AppGlyph } from "@/components/brand-icon";
import { useCopy, type LandingApp } from "../context";
import { layoutKeyboard, STRIP, WIDE, type PlainKey } from "./layout";

interface FlatKeyboardProps {
  apps: readonly LandingApp[];
  distro: string;
  /** What looks picked: the choice, or the example. */
  down: ReadonlySet<string>;
  picked: readonly LandingApp[];
  active: number;
  onScroll: () => void;
}

/**
 * The keyboard in HTML. It is the real control even when the 3D scene is on
 * screen, and what everybody sees who has no WebGL or asked for less motion.
 */
export const FlatKeyboard = memo(function FlatKeyboard({ apps, distro, down, picked, active, onScroll }: FlatKeyboardProps) {
  const copy = useCopy();
  const chosen = new Set(picked.map((app) => app.id));
  const wide = layoutKeyboard(apps.length, WIDE);
  const strip = layoutKeyboard(apps.length, STRIP);
  return (
    <div className="keyboard-scroll" onScroll={onScroll}>
      <div className="keyboard-case" style={{ "--wide": wide.columns, "--strip": strip.columns } as CSSProperties}>
        <div role="listbox" aria-multiselectable="true" aria-label={copy.keyboard.label(apps.length)} className="keyboard-keys">
          {apps.map((app, index) => (
            <span
              key={app.id}
              role="option"
              aria-selected={chosen.has(app.id)}
              aria-disabled={app.source === null || undefined}
              aria-label={app.source ? copy.keyboard.key(app.name, app.packages, copy.sources[app.source](distro)) : copy.keyboard.missing(app.name, distro)}
              tabIndex={index === active ? 0 : -1}
              data-app={index}
              data-key={down.has(app.id) && app.source ? app.source : undefined}
              className="keycap"
              style={{ "--i": index } as CSSProperties}
            >
              <AppGlyph id={app.id} name={app.name} />
            </span>
          ))}
          <Fillers keys={wide.plain} className="max-lg:hidden" />
          <Fillers keys={strip.plain} className="lg:hidden" />
        </div>
        <Bottom keys={wide.plain} columns={wide.columns} className="max-lg:hidden" />
        <Bottom keys={strip.plain} columns={strip.columns} className="lg:hidden" />
      </div>
    </div>
  );
});

function Fillers({ keys, className }: { keys: readonly PlainKey[]; className: string }) {
  return keys.filter((key) => key.legend === "" && key.width === 1).map((key) => <span key={`${key.column}/${key.row}`} aria-hidden className={`keycap keycap-plain ${className}`} />);
}

function Bottom({ keys, columns, className }: { keys: readonly PlainKey[]; columns: number; className: string }) {
  const last = Math.max(...keys.map((key) => key.row));
  return (
    <div aria-hidden className={`keyboard-bottom ${className}`} style={{ "--columns": columns } as CSSProperties}>
      {keys
        .filter((key) => key.row === last)
        .map((key) => (
          <span key={key.column} className="keycap keycap-plain" style={{ flexGrow: key.width }}>
            {key.legend === "enter" ? <CornerDownLeft className="fill-none! stroke-current" /> : key.legend}
          </span>
        ))}
    </div>
  );
}
