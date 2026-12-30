"use client";

import type { SourceType } from "@bootstack/core";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { COPY, type Copy, type Locale } from "@/lib/copy";
import type { Wall, WallApp, WallDistro } from "@/lib/landing";
import { builderLink, FIRST_DISTRO, useWallChoice } from "@/lib/wall-choice";

const LETTERS: Record<string, SourceType> = { n: "native", v: "vendor", f: "flatpak", a: "aur", s: "snap", x: "script" };

/** An app of the catalog, as the chosen distro gets it. */
export interface LandingApp {
  id: string;
  name: string;
  /** Null when the distro has no way to get it. */
  source: SourceType | null;
  /** What gets installed. */
  packages: string;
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

export interface Landing {
  distro: WallDistro;
  distros: readonly WallDistro[];
  /** Whether somebody chose it, or it is only where the page starts. */
  chosen: boolean;
  /** The whole catalog, in the order of the keys. */
  apps: readonly LandingApp[];
  /** How that order is divided. */
  categories: readonly { id: string; count: number }[];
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
    const as = (app: WallApp): LandingApp => ({ id: app.id, name: app.name, source: LETTERS[app.sources[index] ?? ""] ?? null, packages: app.packages[index] ?? app.packages[0] ?? "" });
    const apps = wall.categories.flatMap((category) => category.apps).map(as);
    const byId = new Map(apps.map((app) => [app.id, app]));
    // An app that this distro lacks stays chosen, and is back with the next distro that has it.
    const picked = choice.apps.flatMap((id) => {
      const app = byId.get(id);
      return app?.source ? [app] : [];
    });
    const categories = wall.categories.map(({ id, apps: { length } }) => ({ id, count: length }));
    return { distro, distros: wall.distros, chosen: choice.distro !== null, apps, categories, picked, href: builderLink({ apps: picked.map(({ id }) => id), distro: choice.distro && distro.id }) };
  }, [wall, choice]);
}
