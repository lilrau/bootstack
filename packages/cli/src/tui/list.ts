/** Where the cursor of a list is, and which part of the list is on screen. */
export interface ListState {
  /** Row under the cursor. Survives other rows coming and going. */
  key: string;
  index: number;
  top: number;
}
export const LIST_START: ListState = { key: "", index: 0, top: 0 };

export interface ListRow {
  key: string;
  /** Headings and remarks are only read. */
  selectable: boolean;
  heading?: boolean;
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The closest row the cursor can be on, looking ahead first. */
function nearest(rows: readonly ListRow[], index: number, direction: 1 | -1 = 1): number {
  const start = clamp(index, 0, rows.length - 1);
  for (let at = start; at >= 0 && at < rows.length; at += direction) if (rows[at]?.selectable) return at;
  for (let at = start; at >= 0 && at < rows.length; at -= direction) if (rows[at]?.selectable) return at;
  return -1;
}

function scroll({ top, index: cursor }: ListState, rows: readonly ListRow[], height: number): number {
  const index = Math.max(0, cursor);
  const margin = Math.min(2, Math.floor((height - 1) / 2));
  // The first line is taken by the heading of whatever scrolled past it.
  const above = rows[index - 1]?.heading ? 1 : Math.max(1, margin);
  return clamp(clamp(top, index - height + 1 + margin, index - above), 0, Math.max(0, rows.length - height));
}

/** Finds the cursor again after the rows changed, and keeps it in view. */
export function settleList(list: ListState, rows: readonly ListRow[], height: number): ListState {
  let index = list.index;
  if (rows[index]?.key !== list.key) {
    const found = list.key === "" ? -1 : rows.findIndex((row) => row.key === list.key);
    index = found === -1 ? nearest(rows, index) : found;
  }
  if (!rows[index]?.selectable) index = nearest(rows, index);
  const key = rows[index]?.key ?? "";
  const top = scroll({ ...list, index }, rows, Math.max(1, height));
  return key === list.key && index === list.index && top === list.top ? list : { key, index, top };
}

const at = (list: ListState, rows: readonly ListRow[], index: number): ListState => ({ ...list, index, key: rows[index]?.key ?? "" });

/** Moves over rows that can be selected. Large steps stop at the ends. */
export function moveList(list: ListState, rows: readonly ListRow[], step: number): ListState {
  const direction = step < 0 ? -1 : 1;
  const target = clamp(list.index + step, 0, rows.length - 1);
  const index = nearest(rows, target, direction);
  // Only headings are left in this direction.
  if (index === -1 || (index - list.index) * direction < 0) return list;
  return at(list, rows, index);
}

/** Puts the cursor on a row and its heading on the first line. */
export function jumpList(list: ListState, rows: readonly ListRow[], index: number): ListState {
  const target = nearest(rows, index);
  return target === -1 ? list : { ...at(list, rows, target), top: Math.max(0, target - 1) };
}

interface ListWindow<Row> {
  rows: readonly Row[];
  /** Index of the first of them. */
  start: number;
  /** Heading of the first row, when it scrolled away. Takes the place of that row. */
  sticky: Row | null;
}

export function windowOf<Row extends ListRow>(list: ListState, rows: readonly Row[], height: number): ListWindow<Row> {
  const start = scroll(list, rows, height);
  let sticky: Row | null = null;
  if (start > 0 && !rows[start]?.heading) {
    for (let index = start - 1; index >= 0 && !sticky; index -= 1) if (rows[index]?.heading) sticky = rows[index] ?? null;
  }
  return { rows: rows.slice(start, start + height), start, sticky };
}

/** Start of a short list that keeps the cursor in the middle. Needs no memory. */
export const centered = (cursor: number, count: number, height: number): number => clamp(cursor - Math.floor(height / 2), 0, Math.max(0, count - height));
