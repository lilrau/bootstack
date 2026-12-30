"use client";

import Link from "next/link";
import { memo, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { AppGlyph, DistroIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import type { Wall, WallApp } from "@/lib/landing";
import { cn } from "@/lib/utils";
import { FIRST_DISTRO, useWallChoice, wallChoice } from "@/lib/wall-choice";
import { SetupLink } from "./setup-link";

const SOURCE_OF: Record<string, string> = { n: "native", v: "vendor", f: "flatpak", a: "aur", s: "snap", x: "script" };
const sourceOf = (app: WallApp, distro: number) => SOURCE_OF[app.sources[distro] ?? ""] ?? "none";
const packagesOf = (app: WallApp, distro: number) => app.packages[distro] ?? app.packages[0] ?? "";

/** The product in one picture: every app of the catalog, in the color of where the chosen distro gets it. */
export function Hero({ wall }: { wall: Wall }) {
  const choice = useWallChoice();
  const distro = wall.distros.findIndex((entry) => entry.id === (choice.distro ?? FIRST_DISTRO));
  const target = wall.distros[distro];
  if (!target) return null;
  const missing = wall.categories.flatMap((category) => category.apps).filter((app) => sourceOf(app, distro) === "none").length;

  return (
    <section className="mx-auto max-w-[1240px] px-4 pt-10 pb-16 sm:px-6 sm:pt-14 lg:pb-24">
      <h1 className="font-display text-[clamp(2.5rem,6.6vw,5.5rem)] leading-[0.98]">Reinstall Linux without starting over</h1>
      <div className="mt-7 flex flex-wrap items-end justify-between gap-x-12 gap-y-7">
        <p className="max-w-[56ch] text-lg leading-7 text-pretty text-soft">
          Pick your apps or capture the machine you have. BootStack finds the right package for each one on seven distro families and writes one script you can read
          before you run it.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild size="lg">
            <SetupLink />
          </Button>
          {choice.apps.length > 0 ? (
            <Button size="lg" variant="outline" onClick={wallChoice.clear}>
              Clear
            </Button>
          ) : (
            <Button asChild size="lg" variant="outline">
              <Link href="/dashboard#import">Import a package list</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="mt-10 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-t pt-4">
        <div role="group" aria-label="Show packages for" className="-ml-2 flex flex-wrap">
          {wall.distros.map((entry, index) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={index === distro}
              onClick={() => wallChoice.setDistro(entry.id)}
              className={cn(
                "flex h-9 items-center gap-2 rounded-md px-2.5 text-sm transition-colors",
                index === distro ? "bg-fill-strong font-medium" : "text-soft hover:bg-fill hover:text-ink",
              )}
            >
              <DistroIcon id={entry.id} />
              {entry.name}
            </button>
          ))}
        </div>
        <ul aria-label={`Where ${target.name} gets them`} className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px]">
          {target.counts.map(({ source, label, tag, count }) => (
            <li key={source} data-source={source} title={label} className="flex items-center gap-1.5">
              <span aria-hidden className="size-2 bg-src" />
              {count} <span className="text-src-text">{tag}</span>
            </li>
          ))}
          {missing > 0 ? (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="size-2 border border-edge" />
              {missing} <span className="text-faint">not available</span>
            </li>
          ) : null}
        </ul>
      </div>

      <AppWall wall={wall} distro={distro} chosen={choice.apps} onToggle={wallChoice.toggle} />
    </section>
  );
}

interface AppWallProps {
  wall: Wall;
  distro: number;
  chosen: readonly string[];
  onToggle: (id: string) => void;
}

interface Pointed {
  app: WallApp;
  /** Where its square is on the wall. */
  x: number;
  y: number;
}

const indexOf = (target: EventTarget): number | null => {
  const cell = target instanceof Element ? target.closest<HTMLElement>("[data-app]") : null;
  return cell ? Number(cell.dataset.app) : null;
};

function AppWall({ wall, distro, chosen, onToggle }: AppWallProps) {
  const root = useRef<HTMLDivElement>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const [active, setActive] = useState(0);
  const apps = useMemo(() => wall.categories.flatMap((category) => category.apps), [wall]);

  const point = (event: PointerEvent | FocusEvent | MouseEvent) => {
    const index = indexOf(event.target);
    const app = index === null ? undefined : apps[index];
    const box = root.current?.getBoundingClientRect();
    if (!app || !box) {
      setPointed(null);
      return;
    }
    const cell = (event.target as Element).closest("[data-app]")?.getBoundingClientRect();
    if (!cell) return;
    setPointed({ app, x: cell.left - box.left, y: cell.top - box.top });
  };

  // A finger is gone as soon as it lifts, and also passes over squares to scroll. Only its tap counts.
  const hover = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    if (event.type === "pointerleave") setPointed(null);
    else point(event);
  };

  const onClick = (event: MouseEvent) => {
    point(event);
    const index = indexOf(event.target);
    const app = index === null ? undefined : apps[index];
    if (index === null || !app) return;
    setActive(index);
    onToggle(app.id);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      const app = apps[active];
      if (app) onToggle(app.id);
      return;
    }
    const cells = [...(root.current?.querySelectorAll<HTMLElement>("[data-app]") ?? [])];
    const next = event.key === "Home" ? 0 : event.key === "End" ? cells.length - 1 : neighbor(cells, active, event.key);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
    cells[next]?.focus();
  };

  return (
    <div className="relative mt-5" ref={root} onPointerOver={hover} onPointerLeave={hover} onFocus={point} onBlur={() => setPointed(null)} onClick={onClick} onKeyDown={onKeyDown}>
      <div role="listbox" aria-multiselectable="true" aria-label={`${apps.length} apps`} data-choosing={chosen.length > 0 || undefined}>
        <Cells wall={wall} distro={distro} chosen={chosen} active={active} />
      </div>
      {pointed ? <Label pointed={pointed} wall={wall} distro={distro} /> : null}
    </div>
  );
}

/** The closest square in the direction of an arrow key, whatever way the groups wrap. */
function neighbor(cells: readonly HTMLElement[], from: number, key: string): number | null {
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  const start = cells[from]?.getBoundingClientRect();
  if (!direction || !start) return null;
  const [dx = 0, dy = 0] = direction;
  let best: { index: number; distance: number } | null = null;
  for (const [index, cell] of cells.entries()) {
    const box = cell.getBoundingClientRect();
    const along = (box.left - start.left) * dx + (box.top - start.top) * dy;
    if (along <= 1) continue;
    const across = Math.abs((box.left - start.left) * dy) + Math.abs((box.top - start.top) * dx);
    // Staying in the row or column matters more than being near.
    const distance = along + across * 6;
    if (!best || distance < best.distance) best = { index, distance };
  }
  return best?.index ?? null;
}

const Cells = memo(function Cells({ wall, distro, chosen, active }: { wall: Wall; distro: number; chosen: readonly string[]; active: number }) {
  const picked = new Set(chosen);
  const sources = new Map(wall.distros[distro]?.counts.map((entry) => [entry.source as string, entry.label]));
  const positions = new Map(wall.categories.flatMap((category) => category.apps).map((app, index) => [app.id, index]));
  return (
    <div className="flex flex-wrap gap-1 sm:gap-x-6 sm:gap-y-6">
      {wall.categories.map((category) => (
        <div key={category.name} role="group" aria-label={category.name} className="contents sm:block">
          <p aria-hidden className="mb-2 hidden text-[13px] text-soft sm:block">
            {category.name.split(" and ")[0]}
          </p>
          <div className="contents gap-1 sm:grid sm:grid-flow-col sm:grid-rows-[repeat(5,28px)]">
            {category.apps.map((app) => {
              const index = positions.get(app.id) ?? 0;
              const source = sourceOf(app, distro);
              const packages = packagesOf(app, distro);
              return (
                <span
                  key={app.id}
                  role="option"
                  aria-selected={picked.has(app.id)}
                  aria-label={source === "none" ? `${app.name}, not available` : `${app.name}, ${packages} from ${sources.get(source) ?? ""}`}
                  tabIndex={index === active ? 0 : -1}
                  data-app={index}
                  data-source={source}
                  className="wall-cell"
                  style={{ "--i": index } as CSSProperties}
                >
                  <AppGlyph id={app.id} name={app.name} />
                </span>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
});

/** Decorative: every square is announced with the same words. */
function Label({ pointed: { app, x, y }, wall, distro }: { pointed: Pointed; wall: Wall; distro: number }) {
  const source = sourceOf(app, distro);
  const tag = wall.distros[distro]?.counts.find((entry) => entry.source === source)?.tag;
  return (
    <div aria-hidden data-source={source} className="pointer-events-none absolute inset-x-0 z-10 flex -translate-y-[calc(100%+8px)]" style={{ top: y }}>
      {/* Puts the label over its square, and shrinks for one that would not fit on the wall. */}
      <span className="min-w-0" style={{ flexBasis: x }} />
      <div data-testid="wall-label" className="flex max-w-[min(420px,100%)] shrink-0 items-baseline gap-2.5 rounded-md bg-ink px-3 py-2 text-sm whitespace-nowrap text-page">
        <span className="font-medium">{app.name}</span>
        {tag ? (
          <>
            <span className="min-w-0 truncate font-mono text-[11px] opacity-75">{packagesOf(app, distro)}</span>
            <span className="flex shrink-0 items-center gap-1.5 self-center font-mono text-[11px]">
              <span className="size-2 bg-src" />
              {tag}
            </span>
          </>
        ) : (
          <span className="text-[13px] opacity-75">not available</span>
        )}
      </div>
    </div>
  );
}
