"use client";

import { isFull, useCopy, type LandingApp, type LandingCategory } from "../context";

/** Where a key is in the window. */
export interface Spot {
  x: number;
  y: number;
  width: number;
  height: number;
  /** How far the scene turned it, in degrees. */
  angle: number;
}

export interface Pointed extends Spot {
  index: number;
}

interface KeyLabelProps {
  pointed: Pointed;
  /** One of these two. */
  app?: LandingApp;
  category?: LandingCategory;
  distro: string;
  /** Marks the key too, where the browser cannot. */
  ring: boolean;
}

/** Decorative: every key is announced with the same words. */
export function KeyLabel({ pointed: { x, y, width, height, angle }, app, category, distro, ring }: KeyLabelProps) {
  return (
    <>
      {ring ? <span aria-hidden data-testid="key-ring" className="key-ring" style={{ left: x, top: y, width, height, rotate: `${angle}deg` }} /> : null}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 z-(--layer-label) flex -translate-y-[calc(100%+10px)] px-2" style={{ top: y }}>
        {/* Puts the label over its key, and shrinks for one that would not fit. */}
        <span className="min-w-0" style={{ flexBasis: x }} />
        <div data-testid="key-label" className="flex max-w-[min(460px,100%)] shrink-0 items-baseline gap-3 rounded-key bg-rail px-4 py-2.5 whitespace-nowrap text-rail-ink">
          {app ? <AppWords app={app} distro={distro} /> : null}
          {category ? <CategoryWords category={category} distro={distro} /> : null}
        </div>
      </div>
    </>
  );
}

function AppWords({ app, distro }: { app: LandingApp; distro: string }) {
  const copy = useCopy();
  return (
    <>
      <span className="text-action">{app.name}</span>
      {app.source ? (
        <>
          <span className="min-w-0 truncate font-mono text-[13px] text-rail-soft">{app.packages}</span>
          <span data-key={app.source} className="flex shrink-0 items-center gap-2 text-note">
            <span className="size-3 rounded-[3px] bg-cap" />
            {copy.sources[app.source](distro)}
          </span>
        </>
      ) : (
        <span className="text-note text-rail-soft">{copy.keyboard.notHere(distro)}</span>
      )}
    </>
  );
}

/** What a press would do now. */
function CategoryWords({ category, distro }: { category: LandingCategory; distro: string }) {
  const { keyboard } = useCopy();
  const { length } = category.here;
  return (
    <>
      <span className="text-action">{keyboard.categories[category.id] ?? category.id}</span>
      <span className="text-note text-rail-soft">{length === 0 ? keyboard.notHere(distro) : isFull(category) ? keyboard.dropAll(length) : keyboard.pickAll(length)}</span>
    </>
  );
}
