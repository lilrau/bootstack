"use client";

import type { SourceType } from "@bootstack/core";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { COPY, type Copy, type Locale } from "@/lib/copy";
import type { Wall, WallApp, WallDistro } from "@/lib/landing";
import { builderLink, FIRST_DISTRO, useWallChoice } from "@/lib/wall-choice";

const SOURCES: Record<string, SourceType> = { n: "native", v: "vendor", f: "flatpak", a: "aur", s: "snap", x: "script", b: "script" };

/** An app of the catalog, as the chosen distro gets it. */
export interface LandingApp {
  id: string;
  name: string;
  /** Null when the distro has no way to get it. */
  source: SourceType | null;
  /** What gets installed. */
  packages: string;
  /** How the command that installs it starts. */
  command: string;
}

const LandingContext = createContext<{ locale: Locale; wall: Wall } | null>(null);

export function LandingProvider({ locale, wall, children }: { locale: Locale; wall: Wall; children: ReactNode }) {
  const value = useMemo(() => ({ locale, wall }), [locale, wall]);
  return <LandingContext value={value}>{children}</LandingContext>;
}

function useContextValue() {
  const value = useContext(LandingContext);
  if (!value) throw new Error("Only the landing page has this");
  return value;
}

export const useLocale = (): Locale => useContextValue().locale;
export const useCopy = (): Copy => COPY[useContextValue().locale];

/** A category as the chosen distro has it. Its key picks all of it. */
export interface LandingCategory {
  id: string;
  /** How many keys it has. They follow each other in the order of the apps. */
  count: number;
  /** The place of its first key. */
  start: number;
  /** The apps that exist for this distro. */
  here: readonly string[];
  /** How many of those are picked. */
  picked: number;
}

/** Whether there is nothing left to pick, so that its key takes the apps out again. */
export const isFull = ({ here, picked }: LandingCategory): boolean => here.length > 0 && picked === here.length;

export interface Landing {
  distro: WallDistro;
  distros: readonly WallDistro[];
  /** Whether somebody chose it, or it is only where the page starts. */
  chosen: boolean;
  /** The whole catalog, in the order of the keys. */
  apps: readonly LandingApp[];
  /** How that order is divided. */
  categories: readonly LandingCategory[];
  /** What was picked and exists for this distro, in the order it was picked. */
  picked: readonly LandingApp[];
  /** To the builder, with the choice. */
  href: string;
}

export function useLanding(): Landing {
  const { wall } = useContextValue();
  const choice = useWallChoice();
  return useMemo(() => {
    const index = Math.max(
      0,
      wall.distros.findIndex((entry) => entry.id === (choice.distro ?? FIRST_DISTRO)),
    );
    const distro = wall.distros[index] as WallDistro;
    const as = ({ id, name, sources, packages }: WallApp): LandingApp => {
      const letter = sources[index] ?? "";
      return { id, name, source: SOURCES[letter] ?? null, packages: packages[index] ?? packages[0] ?? "", command: distro.commands[letter] ?? "" };
    };
    const apps = wall.categories.flatMap((category) => category.apps).map(as);
    const byId = new Map(apps.map((app) => [app.id, app]));
    // An app that this distro lacks stays chosen, and is back with the next distro that has it.
    const picked = choice.apps.flatMap((id) => {
      const app = byId.get(id);
      return app?.source ? [app] : [];
    });
    const chosen = new Set(picked.map(({ id }) => id));
    const categories = wall.categories.map(({ id, apps: { length: count } }, group): LandingCategory => {
      const start = wall.categories.slice(0, group).reduce((sum, category) => sum + category.apps.length, 0);
      const here = apps.slice(start, start + count).flatMap((app) => (app.source ? [app.id] : []));
      return { id, count, start, here, picked: here.filter((entry) => chosen.has(entry)).length };
    });
    return { distro, distros: wall.distros, chosen: choice.distro !== null, apps, categories, picked, href: builderLink({ apps: picked.map(({ id }) => id), distro: choice.distro && distro.id }) };
  }, [wall, choice]);
}
