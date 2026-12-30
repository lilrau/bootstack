"use client";

import { useCopy, type LandingApp } from "../context";

export interface Pointed {
  app: LandingApp;
  index: number;
  /** Where its key is in the window, and how wide it looks there. */
  x: number;
  y: number;
  width: number;
}

/** Decorative: every key is announced with the same words. */
export function KeyLabel({ pointed: { app, x, y, width }, distro, ring }: { pointed: Pointed; distro: string; /** Marks the key too, where the browser cannot. */ ring: boolean }) {
  const copy = useCopy();
  return (
    <>
      {ring ? <span aria-hidden data-testid="key-ring" className="key-ring" style={{ left: x, top: y, width }} /> : null}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 z-(--layer-label) flex -translate-y-[calc(100%+10px)] px-2" style={{ top: y }}>
        {/* Puts the label over its key, and shrinks for one that would not fit. */}
        <span className="min-w-0" style={{ flexBasis: x }} />
        <div data-testid="key-label" className="flex max-w-[min(460px,100%)] shrink-0 items-baseline gap-3 rounded-key bg-rail px-4 py-2.5 whitespace-nowrap text-rail-ink">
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
        </div>
      </div>
    </>
  );
}
