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
  /** With the row of plain keys at the bottom. */
  rows: number;
  /** One per app, in the order of the catalog. */
  apps: KeyPlace[];
  /** Keys that stand for nothing. They close the rectangle, however many apps there are. */
  plain: PlainKey[];
}

/** A wide keyboard fills row by row. A strip that scrolls sideways fills column by column. */
export type Shape = { columns: number } | { appRows: number };

export const WIDE: Shape = { columns: 32 };
export const STRIP: Shape = { appRows: 7 };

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

export function layoutKeyboard(count: number, shape: Shape): KeyboardLayout {
  const byColumn = "appRows" in shape;
  const columns = byColumn ? Math.ceil(count / shape.appRows) : shape.columns;
  const appRows = byColumn ? shape.appRows : Math.ceil(count / columns);
  const place = (index: number): KeyPlace =>
    byColumn ? { column: Math.floor(index / appRows), row: index % appRows, width: 1 } : { column: index % columns, row: Math.floor(index / columns), width: 1 };

  const plain: PlainKey[] = [];
  for (let index = count; index < columns * appRows; index += 1) plain.push({ ...place(index), legend: "" });

  let column = 0;
  const add = ([legend, width]: [Legend, number]) => {
    plain.push({ column, row: appRows, width, legend });
    column += width;
  };
  const taken = [...LEFT, ...RIGHT].reduce((sum, [, width]) => sum + width, 0);
  for (const key of LEFT) add(key);
  // The space bar takes what is left.
  add(["", columns - taken]);
  for (const key of RIGHT) add(key);

  return { columns, rows: appRows + 1, apps: Array.from({ length: count }, (_, index) => place(index)), plain };
}
