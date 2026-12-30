import type { DistroId } from "@bootstack/core";
import type { CSSProperties } from "react";
import icons from "@/lib/brand-icons.generated.json";
import { cn } from "@/lib/utils";

interface IconEntry {
  symbol: string;
  light: string | null;
  dark: string | null;
}
const APPS: Record<string, (IconEntry & { cell: number }) | undefined> = icons.apps;
const DISTRO_ICONS: Record<DistroId, IconEntry> = icons.distros;

function Sprite({ entry, className }: { entry: IconEntry; className?: string }) {
  const style = { "--icon": entry.light ?? "currentColor", "--icon-dark": entry.dark ?? "currentColor" } as CSSProperties;
  return (
    <svg aria-hidden className={cn("size-5 shrink-0 fill-(--icon) dark:fill-(--icon-dark)", className)} style={style}>
      <use href={`/brand-icons.svg#${entry.symbol}`} />
    </svg>
  );
}

function initialsOf(name: string): string {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, " ").split(/\s+/).filter(Boolean);
  const initials = words.length > 1 ? `${words[0]?.[0] ?? ""}${words[1]?.[0] ?? ""}` : (words[0]?.slice(0, 2) ?? "?");
  return initials.toLowerCase();
}

/** For drawing a logo somewhere else than in HTML. */
export const logoSymbol = (id: string, name: string) => ({ symbol: APPS[id]?.symbol, initials: initialsOf(name) });

/** The app's logo, or its initials when it has no logo we may use. */
export function AppIcon({ id, name, className }: { id: string; name: string; className?: string }) {
  const entry = APPS[id];
  if (entry) return <Sprite entry={entry} className={className} />;
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-sm bg-fill-strong font-mono text-[10px] leading-none text-soft",
        className,
      )}
    >
      {initialsOf(name)}
    </span>
  );
}

/** The logo on a key, in the color of the key's legend. A picture, see scripts/build-brand-icons.mjs. */
export function AppGlyph({ id, name }: { id: string; name: string }) {
  const entry = APPS[id];
  // Drawn like a picture: as text they would count as a label that differs from the app's name.
  if (!entry) return <span aria-hidden data-initials={initialsOf(name)} className="before:content-[attr(data-initials)]" />;
  const { side } = icons;
  return <span aria-hidden className="key-logo" style={{ "--side": side, "--column": entry.cell % side, "--row": Math.floor(entry.cell / side) } as CSSProperties} />;
}

export function DistroIcon({ id, className }: { id: DistroId; className?: string }) {
  return <Sprite entry={DISTRO_ICONS[id]} className={cn("size-4", className)} />;
}

/** In the color of the text around it. */
export function DistroGlyph({ id, className }: { id: DistroId; className?: string }) {
  return (
    <svg aria-hidden className={cn("size-5 shrink-0 fill-current", className)}>
      <use href={`/brand-icons.svg#${DISTRO_ICONS[id].symbol}`} />
    </svg>
  );
}

export function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden className={cn("size-4 shrink-0 fill-current", className)}>
      <use href="/brand-icons.svg#github" />
    </svg>
  );
}
