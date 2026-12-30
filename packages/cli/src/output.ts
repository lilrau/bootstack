import type { SourceType } from "@bootstack/core";
import process from "node:process";

/** POSIX-style exit codes, shared with the generated scripts. */
export const EXIT = {
  ok: 0,
  failed: 1,
  usage: 2,
  notReady: 3,
  invalidSetup: 4,
  cancelled: 130,
} as const;

/** An expected failure: printed without a stack trace. */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number,
    readonly details: readonly string[] = [],
  ) {
    super(message);
  }
}

type Stream = NodeJS.WriteStream;
const codes = {
  bold: "1",
  dim: "2",
  inverse: "7",
  red: "31",
  green: "32",
  yellow: "33",
  blue: "34",
  magenta: "35",
  cyan: "36",
  orange: "38;5;208",
} as const;
export type Style = keyof typeof codes;

/** What a stream can show: no color, the 16 basic ones, or 256. */
export function colorDepth(stream: Stream = process.stdout): 0 | 16 | 256 {
  // https://no-color.org: any non-empty value turns color off.
  if (process.env.NO_COLOR) return 0;
  const forced = process.env.FORCE_COLOR !== undefined && process.env.FORCE_COLOR !== "0";
  if (!forced && (stream.isTTY !== true || process.env.TERM === "dumb")) return 0;
  return /256|truecolor|24bit|direct/i.test(`${process.env.TERM ?? ""} ${process.env.COLORTERM ?? ""}`) ? 256 : 16;
}

/** The escape codes around a text, for a given depth. The basic colors have no orange. */
export function styled(style: Style | readonly Style[], text: string, depth: 0 | 16 | 256): string {
  if (depth === 0 || text === "") return text;
  const list = typeof style === "string" ? [style] : style;
  const sequence = list.map((name) => codes[name === "orange" && depth === 16 ? "magenta" : name]).join(";");
  return `\u001b[${sequence}m${text}\u001b[0m`;
}

export function paint(style: Style | readonly Style[], text: string, stream: Stream = process.stdout): string {
  return styled(style, text, colorDepth(stream));
}

/** One color per source, from the distro's own packages (cool) to scripts from the internet (hot). */
export const SOURCE_STYLE: Record<SourceType | "setup", Style> = {
  native: "blue",
  vendor: "cyan",
  flatpak: "green",
  aur: "yellow",
  snap: "orange",
  script: "red",
  setup: "bold",
};

/** Terminals without UTF-8 get plain ASCII marks. */
export const hasUnicode = (): boolean => /utf-?8/i.test(process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || "");

export interface Marks {
  /** One package. Always shown next to the name of its source, never on its own. */
  cell: string;
  /** A package that is not chosen, or not there. */
  hollow: string;
  ok: string;
  same: string;
  bad: string;
  bar: string;
  line: string;
  arrow: string;
  ellipsis: string;
}
export const marks = (unicode: boolean = hasUnicode()): Marks =>
  unicode
    ? { cell: "■", hollow: "□", ok: "✓", same: "·", bad: "✗", bar: "│", line: "─", arrow: "→", ellipsis: "…" }
    : { cell: "#", hollow: ".", ok: "+", same: "=", bad: "x", bar: "|", line: "-", arrow: "->", ellipsis: "~" };

export const cell = (source: SourceType | "setup", stream: Stream = process.stdout): string => paint(SOURCE_STYLE[source], marks().cell, stream);

const ANSI = /\u001b\[[0-9;]*m/g;
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const segmenter = new Intl.Segmenter();

/** Letters, lines and cells that take one column each. Splitting text into graphemes is slow. */
const SIMPLE = /^[\x20-\x7e\u00c0-\u017f\u00b7\u2026\u2190-\u2193\u2500-\u257f\u25a0-\u25a1\u2713\u2717]*$/;

/** Whether every character of the text takes one column. */
export const isSimple = (text: string): boolean => SIMPLE.test(text);

/** Columns a text takes on screen: without escape codes, and two for wide characters. */
export function visibleWidth(text: string): number {
  const plain = text.replace(ANSI, "");
  if (isSimple(plain)) return plain.length;
  let width = 0;
  for (const { segment } of segmenter.segment(plain)) width += WIDE.test(segment) ? 2 : 1;
  return width;
}

/** Cuts a plain text (no escape codes) to a number of columns. */
export function truncate(text: string, width: number, ellipsis: string = marks().ellipsis): string {
  if (visibleWidth(text) <= width) return text;
  const limit = width - ellipsis.length;
  if (limit <= 0) return ellipsis.slice(0, Math.max(0, width));
  let result = "";
  let used = 0;
  for (const { segment } of segmenter.segment(text)) {
    used += WIDE.test(segment) ? 2 : 1;
    if (used > limit) break;
    result += segment;
  }
  return result + ellipsis;
}

export const padEnd = (text: string, width: number): string => text + " ".repeat(Math.max(0, width - visibleWidth(text)));

/** Breaks a plain text at spaces. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line !== "" && visibleWidth(line) + 1 + visibleWidth(word) > width) {
      lines.push(line);
      line = word;
    } else line = line === "" ? word : `${line} ${word}`;
  }
  return [...lines, line];
}

/** Columns to lay text out in. Pipes get a fixed width, so output does not depend on where it runs. */
export const columnsOf = (stream: Stream = process.stdout): number => (stream.isTTY ? Math.max(40, Math.min(stream.columns || 80, 120)) : 100);

/** Results go to stdout, so they can be piped. */
export function print(text = ""): void {
  process.stdout.write(`${text}\n`);
}

/** Progress and commentary go to stderr, so they never end up in a pipe. */
export function note(text = ""): void {
  const { isTTY } = process.stderr;
  for (const line of text.split("\n")) {
    const indent = /^ */.exec(line)?.[0] ?? "";
    // Logs keep one line per message; a terminal would break it in the middle of a word.
    const parts = isTTY ? wrap(line.slice(indent.length), columnsOf(process.stderr) - indent.length) : [line.slice(indent.length)];
    for (const part of parts) process.stderr.write(`${indent}${part}\n`);
  }
}

/** Something the user should know, without stopping. */
export function warn(text: string): void {
  note(`${paint("yellow", "warning:", process.stderr)} ${text}`);
}

export function printJson(value: unknown): void {
  print(JSON.stringify(value, null, 2));
}

export function table(rows: readonly (readonly string[])[], indent = "  "): string {
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, index) => (widths[index] = Math.max(widths[index] ?? 0, visibleWidth(cell))));
  return rows
    .map((row) => indent + row.map((cell, index) => (index === row.length - 1 ? cell : padEnd(cell, widths[index] ?? 0))).join("  ").trimEnd())
    .join("\n");
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
