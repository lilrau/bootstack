"use client";

import { CornerDownLeft } from "lucide-react";
import { memo, type CSSProperties } from "react";
import { AppGlyph } from "@/components/brand-icon";
import { isFull, useCopy, type Landing, type LandingApp } from "../context";
import { layoutGroup, layoutKeyboard, STRIP, WIDE, type PlainKey } from "./layout";

interface FlatKeyboardProps {
  apps: readonly LandingApp[];
  categories: Landing["categories"];
  distro: string;
  /** What looks picked: the choice, or the example. */
  down: ReadonlySet<string>;
  picked: readonly LandingApp[];
  active: number;
  /** The category that was just pressed. Its keys follow one after the other. */
  running: number | null;
  onScroll: () => void;
}

/**
 * The keyboard in HTML. It is the real control even when the 3D scene is on
 * screen, and what everybody sees who has no WebGL or asked for less motion.
 */
export const FlatKeyboard = memo(function FlatKeyboard({ apps, categories, distro, down, picked, active, running, onScroll }: FlatKeyboardProps) {
  const copy = useCopy();
  const chosen = new Set(picked.map((app) => app.id));
  const counts = categories.map(({ count }) => count);
  const wide = layoutKeyboard(counts, WIDE);
  const strip = layoutKeyboard(counts, STRIP);
  const key = (app: LandingApp, index: number, place: number) => (
    <span
      key={app.id}
      role="option"
      aria-selected={chosen.has(app.id)}
      aria-disabled={app.source === null || undefined}
      aria-label={app.source ? copy.keyboard.key(app.name, app.packages, copy.sources[app.source](distro)) : copy.keyboard.missing(app.name, distro)}
      tabIndex={index === active ? 0 : -1}
      data-app={index}
      data-key={down.has(app.id) && app.source ? app.source : undefined}
      data-double={[wide.apps[index]?.width === 2 && "wide", strip.apps[index]?.width === 2 && "strip"].filter(Boolean).join(" ") || undefined}
      className="keycap"
      style={{ "--i": index, "--place": place } as CSSProperties}
    >
      <AppGlyph id={app.id} name={app.name} />
    </span>
  );
  return (
    <div className="keyboard-scroll" onScroll={onScroll}>
      <div className="keyboard-case" style={{ "--wide": wide.columns, "--strip": strip.columns } as CSSProperties}>
        <div role="listbox" aria-multiselectable="true" aria-label={copy.keyboard.label(apps.length)} className="keyboard-keys">
          {categories.map((category, group) => {
            const { id, count, start, here } = category;
            const [large, small] = [layoutGroup(count, WIDE), layoutGroup(count, STRIP)];
            const name = copy.keyboard.categories[id] ?? id;
            return (
              <div key={id} role="group" aria-label={name} data-group={group} data-running={group === running || undefined} className="keyboard-group" style={{ "--wide": large.columns, "--strip": small.columns } as CSSProperties}>
                {/* Picks the whole group. A listbox can only have options, so it is one. */}
                <span
                  role="option"
                  aria-selected={isFull(category)}
                  aria-disabled={here.length === 0 || undefined}
                  aria-label={copy.keyboard.category(name, category.picked, here.length)}
                  tabIndex={apps.length + group === active ? 0 : -1}
                  data-category={group}
                  className="keycap keycap-plain keycap-category"
                >
                  {name}
                </span>
                {apps.slice(start, start + count).map((app, index) => key(app, start + index, index))}
                <Fillers count={large.empty} className="max-lg:hidden" />
                <Fillers count={small.empty} className="lg:hidden" />
              </div>
            );
          })}
        </div>
        <Bottom keys={wide.plain} columns={wide.columns} className="max-lg:hidden" />
        <Bottom keys={strip.plain} columns={strip.columns} className="lg:hidden" />
      </div>
    </div>
  );
});

function Fillers({ count, className }: { count: number; className: string }) {
  return Array.from({ length: count }, (_, index) => <span key={index} aria-hidden className={`keycap keycap-plain ${className}`} />);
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
