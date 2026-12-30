import type { SourceType } from "@bootstack/core";
import type { LandingApp } from "../context";

/** The apps of one source. A rail holds their keys. */
export interface Rail {
  source: SourceType;
  /** Apps with the same command. Only official scripts have more than one. */
  parts: { command: string; apps: LandingApp[] }[];
  /** Apps that have no room on it. */
  more: number;
}

/** In the order in which the script installs. */
const ORDER: readonly SourceType[] = ["native", "vendor", "flatpak", "aur", "snap", "script"];
/** More keys than this say nothing anymore. */
export const MOST_KEYS = 80;

export function railsOf(picked: readonly LandingApp[], most = MOST_KEYS): Rail[] {
  const groups = ORDER.map((source) => ({ source, apps: picked.filter((app) => app.source === source) })).filter(({ apps }) => apps.length > 0);
  // Every source gets the same room, and what one does not need goes to the others.
  let room = most;
  const shares = new Map<SourceType, number>();
  for (const [index, { source, apps }] of groups.toSorted((one, other) => one.apps.length - other.apps.length).entries()) {
    const share = Math.min(apps.length, Math.floor(room / (groups.length - index)));
    shares.set(source, share);
    room -= share;
  }
  return groups.map(({ source, apps }) => {
    const shown = apps.slice(0, shares.get(source));
    const commands = [...new Set(shown.map(({ command }) => command))];
    return { source, parts: commands.map((command) => ({ command, apps: shown.filter((app) => app.command === command) })), more: apps.length - shown.length };
  });
}
