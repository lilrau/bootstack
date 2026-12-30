/*
 * Where every key sits, in units of one key. The flat keyboard and the 3D scene
 * share it, so that one can turn into the other.
 */

export interface KeyPlace {
  column: number;
  row: number;
  /** In columns. */
  width: number;
}

export type Legend = "" | "ctrl" | "super" | "alt" | "fn" | "enter";

export interface PlainKey extends KeyPlace {
  legend: Legend;
}

export interface KeyboardLayout {
  columns: number;
  /** With the row of categories at the top and the one of plain keys at the bottom. */
  rows: number;
  /** One per app, in the order of the catalog. */
  apps: KeyPlace[];
  /** One per category, as wide as its apps below it. */
  categories: KeyPlace[];
  /** Keys that stand for nothing. They close the rectangle. */
  plain: PlainKey[];
}

/** Rows of apps on a large screen, and on a strip that slides sideways. */
export const WIDE = 9;
export const STRIP = 7;

/** Between two categories, like between the letters and the arrows of a real keyboard. */
export const GROUP_GAP = 0.3;

/** How a category fills its rows. The keys that are missing make others twice as wide, like Shift and Enter do. */
export function layoutGroup(count: number, rows: number) {
  const columns = Math.ceil(count / rows);
  const missing = columns * rows - count;
  // A single column has no neighbor to grow into, so its end stays without apps.
  const doubles = columns > 1 ? missing : 0;
  const places: KeyPlace[] = [];
  for (let row = 0; row < rows; row += 1) {
    // Spread over the rows, and in turns at the end and at the start of them.
    const before = Math.floor((row * doubles) / rows);
    const double = Math.floor(((row + 1) * doubles) / rows) > before;
    const last = columns - (double ? 2 : 1);
    for (let index = 0, column = 0; index <= last && places.length < count; index += 1) {
      const width = double && index === (before % 2 === 0 ? last : 0) ? 2 : 1;
      places.push({ column, row, width });
      column += width;
    }
  }
  return { columns, places, empty: missing - doubles };
}

const LEFT: [Legend, number][] = [
  ["ctrl", 1.5],
  ["super", 1.5],
  ["alt", 1.5],
];
const RIGHT: [Legend, number][] = [
  ["alt", 1.5],
  ["fn", 1.5],
  ["enter", 3],
];

export function layoutKeyboard(counts: readonly number[], appRows: number): KeyboardLayout {
  const apps: KeyPlace[] = [];
  const categories: KeyPlace[] = [];
  const plain: PlainKey[] = [];
  let columns = 0;
  for (const count of counts) {
    if (columns > 0) columns += GROUP_GAP;
    const start = columns;
    const group = layoutGroup(count, appRows);
    categories.push({ column: start, row: 0, width: group.columns });
    for (const { column, row, width } of group.places) apps.push({ column: start + column, row: row + 1, width });
    for (let index = 0; index < group.empty; index += 1) plain.push({ column: start, row: appRows - index, width: 1, legend: "" });
    columns += group.columns;
  }

  let column = 0;
  const add = ([legend, width]: [Legend, number]) => {
    plain.push({ column, row: appRows + 1, width, legend });
    column += width;
  };
  const taken = [...LEFT, ...RIGHT].reduce((sum, [, width]) => sum + width, 0);
  for (const key of LEFT) add(key);
  // The space bar takes what is left.
  add(["", columns - taken]);
  for (const key of RIGHT) add(key);

  return { columns, rows: appRows + 2, apps, categories, plain };
}
