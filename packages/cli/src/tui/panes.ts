import type { State } from "./state";

export const MIN_COLUMNS = 60;
export const MIN_ROWS = 16;
/** Two lines of header, the tabs, the line with messages and the keys. */
const CHROME = 5;

export interface Panes {
  /** Lines between the tabs and the messages. */
  body: number;
  /** Width of the categories, or 0 when they are not on screen. */
  categories: number;
  /** Width 0 when the categories take its place. */
  list: { width: number; height: number };
  details: { width: number; height: number; place: "below" | "beside" };
}

export const isTooSmall = ({ columns, rows }: State["size"]): boolean => columns < MIN_COLUMNS || rows < MIN_ROWS;
export const isSearching = (state: Pick<State, "view" | "query" | "search">): boolean => state.view === "catalog" && (state.search !== null || state.query !== "");

/** The longest name, nine cells and a count. */
const CATEGORIES_WIDTH = 35;

/**
 * One pane with a few lines of details below on a small terminal, and up to
 * three next to each other on a large one.
 */
export function panesOf(state: Pick<State, "view" | "pane" | "query" | "search">, { columns, rows }: State["size"]): Panes {
  const body = Math.max(1, rows - CHROME);
  const search = isSearching(state) ? 1 : 0;
  const below = (width: number, height: number): Pick<Panes, "list" | "details"> => ({
    list: { width, height: Math.max(1, body - height - 1 - search) },
    details: { width, height, place: "below" },
  });
  if (columns < 100) {
    const { list, details } = below(columns, rows < 20 ? 3 : rows < 28 ? 5 : 8);
    const browsing = state.view === "catalog" && state.pane === "categories";
    return { body, categories: browsing ? columns : 0, list: browsing ? { ...list, width: 0 } : list, details };
  }
  if (state.view === "catalog" && columns < 140) {
    return { body, categories: CATEGORIES_WIDTH, ...below(columns - CATEGORIES_WIDTH - 1, rows < 24 ? 5 : rows < 36 ? 8 : 11) };
  }
  const categories = state.view === "catalog" ? CATEGORIES_WIDTH : 0;
  const beside = state.view === "catalog" ? Math.min(64, Math.floor(columns * 0.33)) : Math.floor(columns * 0.46);
  return {
    body,
    categories,
    list: { width: columns - beside - 1 - (categories > 0 ? categories + 1 : 0), height: Math.max(1, body - search) },
    details: { width: beside, height: body, place: "beside" },
  };
}

/** Lines of a full page of text, below its title. */
export const pageHeight = (body: number): number => Math.max(1, body - 2);
