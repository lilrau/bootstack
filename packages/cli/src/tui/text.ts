import { isSimple, marks, styled, truncate, visibleWidth, wrap, type Marks, type Style } from "../output";

/**
 * Text for a fixed grid. Lines stay lists of plain pieces until the very end, so
 * they can be measured, cut and laid over each other without parsing escape codes.
 */
export interface Look {
  depth: 0 | 16 | 256;
  unicode: boolean;
  /** Known only when the terminal answers. Decides how the selected line is drawn. */
  background?: "dark" | "light";
}

type Ink = Style | readonly Style[];
export interface Span {
  text: string;
  ink?: Ink;
  /** Part of the selected line. */
  bar?: boolean;
}
export type Line = readonly Span[];

/** Would move the cursor, or show text in another order than it runs. */
const UNSAFE = /[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu;

export const span = (text: string, ink?: Ink): Span => {
  const clean = text.replace(UNSAFE, " ");
  return ink ? { text: clean, ink } : { text: clean };
};
export const gap = (width: number): Span => ({ text: " ".repeat(Math.max(0, width)) });

export interface Glyphs extends Marks {
  corners: readonly [topLeft: string, topRight: string, bottomLeft: string, bottomRight: string];
  /** Where a vertical line meets a horizontal one: from below, from above, from the right. */
  joints: { down: string; up: string; right: string };
  attention: string;
  more: string;
}
export const glyphs = (unicode: boolean): Glyphs => ({
  ...marks(unicode),
  ...(unicode
    ? { corners: ["┌", "┐", "└", "┘"], joints: { down: "┬", up: "┴", right: "├" }, attention: "!", more: "↓" }
    : { corners: ["+", "+", "+", "+"], joints: { down: "+", up: "+", right: "+" }, attention: "!", more: "v" }),
});

export const widthOf = (line: Line): number => line.reduce((sum, part) => sum + visibleWidth(part.text), 0);

/** Shortens a line to a number of columns, ending in an ellipsis. */
export function clip(line: Line, width: number, ellipsis: string): Line {
  if (widthOf(line) <= width) return line;
  const limit = width - ellipsis.length;
  const result: Span[] = [];
  let used = 0;
  for (const part of line) {
    const size = visibleWidth(part.text);
    if (used + size > limit) {
      const kept = truncate(part.text, Math.max(0, limit - used), "").trimEnd();
      result.push({ ...part, text: truncate(kept + ellipsis, width, "") });
      break;
    }
    result.push(part);
    used += size;
  }
  return result;
}

/** Exactly `width` columns: shortened or filled with spaces. */
export function fit(line: Line, width: number, ellipsis: string): Line {
  const short = clip(line, width, ellipsis);
  const missing = width - widthOf(short);
  if (missing <= 0) return short;
  const last = short.at(-1);
  return [...short, last?.bar ? { ...gap(missing), bar: true } : gap(missing)];
}

/** Text on both ends of a line. The left end gives way when there is not enough room. */
export function spread(left: Line, right: Line, width: number, ellipsis: string): Line {
  const reserved = widthOf(right);
  if (reserved === 0 || reserved + 4 > width) return fit(left, width, ellipsis);
  return [...fit(left, width - reserved - 1, ellipsis), gap(1), ...right];
}

const segmenter = new Intl.Segmenter();

function dropColumns(text: string, count: number): string {
  if (isSimple(text)) return text.slice(count);
  let used = 0;
  let index = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (used >= count) break;
    used += visibleWidth(segment);
    index += segment.length;
  }
  // Half of a wide character cannot be drawn.
  return " ".repeat(used - Math.min(used, count)) + text.slice(index);
}

function dropLine(line: Line, count: number): Line {
  const result: Span[] = [];
  let left = count;
  for (const part of line) {
    const size = visibleWidth(part.text);
    if (left >= size) left -= size;
    else {
      result.push(left > 0 ? { ...part, text: dropColumns(part.text, left) } : part);
      left = 0;
    }
  }
  return result;
}

/** Lays a piece over a line, starting at column `x`. */
export function overlay(base: Line, x: number, piece: Line): Line {
  return [...fit(base, x, ""), ...piece, ...dropLine(base, x + widthOf(piece))];
}

/** Breaks a text at spaces, and words that are longer than the line anywhere. */
function wrapText(text: string, width: number): string[] {
  const size = Math.max(1, width);
  return wrap(text, size).flatMap((line) => {
    const pieces: string[] = [];
    let rest = line;
    while (visibleWidth(rest) > size) {
      const head = truncate(rest, size, "");
      if (head === "") break;
      pieces.push(head);
      rest = rest.slice(head.length);
    }
    return [...pieces, rest];
  });
}

/** A wrapped text whose first line starts with `lead`; the others are indented to match. */
export function paragraph(text: string, width: number, options: { ink?: Ink; lead?: Line } = {}): Line[] {
  const lead = options.lead ?? [];
  const indent = widthOf(lead);
  return wrapText(text, width - indent).map((line, index) => [...(index === 0 ? lead : [gap(indent)]), span(line, options.ink)]);
}

/** The first lines of a text, with an ellipsis when there are more. */
export function firstLines(lines: readonly Line[], count: number, ellipsis: string): Line[] {
  const shown = lines.slice(0, count);
  const last = shown.at(-1);
  return last && lines.length > count ? [...shown.slice(0, -1), [...last, span(ellipsis, last.at(-1)?.ink)]] : shown;
}

const BAR: Record<NonNullable<Look["background"]>, string> = { dark: "\u001b[48;5;238m", light: "\u001b[48;5;253m" };

/** Names from outside may have letters this terminal cannot show. Each keeps its width. */
const plainLetters = (text: string): string =>
  text.replace(/[^\x20-\x7e]/gu, (letter) => {
    const base = letter.normalize("NFD").charAt(0);
    return base >= " " && base <= "~" ? base : "?".repeat(visibleWidth(letter));
  });

export function toAnsi(line: Line, look: Look): string {
  return line
    .map(({ text: full, ink, bar }) => {
      const text = look.unicode ? full : plainLetters(full);
      if (text === "" || look.depth === 0) return text;
      if (!bar) return ink ? styled(ink, text, look.depth) : text;
      // Inverting is the one highlight that is readable on any background.
      if (!look.background || look.depth !== 256) return styled("inverse", text, look.depth);
      // Dim text would drown in the highlight.
      return `${BAR[look.background]}${ink && ink !== "dim" ? styled(ink, text, look.depth) : `${text}\u001b[0m`}`;
    })
    .join("");
}
