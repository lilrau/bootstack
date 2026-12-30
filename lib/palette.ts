import { rankMatches, type SearchEntry } from "@bootstack/core";

/** What the command palette finds. Pure, so it can be tested without a browser. */
export interface PaletteEntry {
  id: string;
  group: string;
  label: string;
  search: SearchEntry;
}

const FILLER = new Set(["a", "an", "the", "to"]);

/** People write "install ripgrep" and mean the app. Alone, both words are names or actions like any other. */
export const withoutVerb = (query: string): string => query.trim().replace(/^(?:add|install)\s+(?=\S)/i, "");

/** What is left of "copy the script" once only the words that say something count. */
function telling(query: string): string {
  const text = withoutVerb(query);
  return (
    text
      .split(/\s+/)
      .filter((word) => !FILLER.has(word.toLowerCase()))
      .join(" ") || text
  );
}

/** Best matches first, then regrouped so each group appears once, led by its best match. */
export function searchPalette<T extends PaletteEntry>(query: string, entries: readonly T[], limit = 40): { group: string; entries: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const entry of rankMatches(telling(query), entries).slice(0, limit)) groups.set(entry.group, [...(groups.get(entry.group) ?? []), entry]);
  return [...groups].map(([group, list]) => ({ group, entries: list }));
}
