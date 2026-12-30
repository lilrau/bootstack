import type { KeyPlace } from "../keyboard/layout";

export interface PlainPlace extends KeyPlace {
  legend: "" | "ctrl" | "super";
}

/** The small keyboard at the end: only the keys somebody picked, and Enter. In units of one key. */
export interface Deck {
  columns: number;
  /** With the one of Enter. */
  rows: number;
  /** One per key, in the order they were given. */
  keys: KeyPlace[];
  plain: PlainPlace[];
  enter: KeyPlace;
}

export const ENTER = 4;
const FEWEST = 8;

/**
 * Fills a rectangle with keys that are one or two wide. What is left over goes
 * to the ends of the rows as wide plain keys, like Tab and Shift. `stretch` is
 * about how many times wider than deep it gets.
 */
export function layoutDeck(widths: readonly number[], most = 26, stretch = 2.4): Deck {
  const taken = widths.reduce((sum, width) => sum + width, 0);
  const columns = Math.max(FEWEST, Math.min(most, Math.round(Math.sqrt(taken * stretch))));
  const { keys, plain, rows } = close(widths, columns, taken);
  plain.push({ column: 0, row: rows, width: 1, legend: "ctrl" }, { column: 1, row: rows, width: 1, legend: "super" }, { column: 2, row: rows, width: columns - ENTER - 2, legend: "" });
  return { columns, rows: rows + 1, keys, plain, enter: { column: columns - ENTER, row: rows, width: ENTER } };
}

/** The fewest rows that hold all keys, with as much as possible of what is left spread over them. */
function close(widths: readonly number[], columns: number, taken: number) {
  for (let rows = Math.max(1, Math.ceil(taken / columns)); ; rows += 1) {
    // A key for two may not fit at the end of a row. That costs a place, which then cannot be spread.
    for (let left = rows * columns - taken; left >= 0; left -= 1) {
      const filled = fill(widths, columns, rows, left);
      if (filled) return filled;
    }
  }
}

function fill(widths: readonly number[], columns: number, rows: number, left: number) {
  const keys: KeyPlace[] = [];
  const plain: PlainPlace[] = [];
  for (let row = 0; row < rows; row += 1) {
    const spare = Math.floor(((row + 1) * left) / rows) - Math.floor((row * left) / rows);
    const places: KeyPlace[] = [];
    let room = columns - spare;
    for (let next = widths[keys.length]; next !== undefined && next <= room; next = widths[keys.length + places.length]) {
      places.push({ column: columns - spare - room, row, width: next });
      room -= next;
    }
    // In turns at the end and at the start, and at both when it is a lot.
    const rest = spare + room;
    // A few keys alone stay on the left, where nothing on the space bar stands in front of them.
    const before = rows === 1 && rest > 3 ? Math.max(0, 2 - (columns - rest)) : rest > 3 ? Math.floor(rest / 2) : row % 2 === 0 ? 0 : rest;
    if (before > 0) plain.push({ column: 0, row, width: before, legend: "" });
    if (rest > before) plain.push({ column: columns - rest + before, row, width: rest - before, legend: "" });
    for (const place of places) keys.push({ ...place, column: place.column + before });
  }
  return keys.length === widths.length ? { keys, plain, rows } : null;
}
