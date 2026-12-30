import { SOURCE_LABELS, SOURCE_TYPES, sourceName, type Plan, type SourceType, type DistroId } from "@bootstack/core";
import process from "node:process";
import { colorDepth, columnsOf, marks, padEnd, SOURCE_STYLE, styled, truncate, visibleWidth, wrap, type Style } from "./output";

/** A stream seen as a page: how wide it is and which colors it has. */
export interface Screen {
  width: number;
  /** Somebody is looking at it, instead of a pipe or a file. */
  live: boolean;
  paint: (style: Style | readonly Style[], text: string) => string;
  line: (text?: string) => void;
}

export function screenOf(stream: NodeJS.WriteStream = process.stdout): Screen {
  const depth = colorDepth(stream);
  return {
    width: columnsOf(stream),
    live: stream.isTTY === true,
    paint: (style, text) => styled(style, text, depth),
    line: (text = "") => void stream.write(`${text}\n`),
  };
}

/** Like `wrap`, but also breaks words that are wider than the line, such as addresses. */
export function fold(text: string, width: number): string[] {
  const pieces = (word: string): string[] =>
    visibleWidth(word) <= width ? [word] : [word.slice(0, width), ...pieces(word.slice(width))];
  return text.split("\n").flatMap((line) => wrap(line.split(" ").flatMap(pieces).join(" "), width));
}

/** "a, b, c and 4 more" */
export function shortList(names: readonly string[], limit: number): string {
  // Saying "and 1 more" takes as much room as the name.
  if (names.length <= limit + 1) return names.join(", ");
  return `${names.slice(0, limit).join(", ")} and ${names.length - limit} more`;
}

/** A bold name with what matters about it, on one line when it fits. */
export function title(screen: Screen, name: string, facts: string): void {
  const shown = truncate(name, screen.width);
  if (visibleWidth(shown) + visibleWidth(facts) + 2 <= screen.width) {
    screen.line(`${screen.paint("bold", shown)}  ${facts}`);
    return;
  }
  screen.line(screen.paint("bold", shown));
  for (const line of wrap(facts, screen.width)) screen.line(line);
}

export function heading(screen: Screen, text: string, detail = ""): void {
  screen.line();
  screen.line(screen.paint("bold", text) + (detail ? ` ${screen.paint("dim", detail)}` : ""));
}

/** A command to run next. It gets a line of its own when it would not fit whole. */
export function suggest(screen: Screen, text: string, command: string, { indent = 0, style }: { indent?: number; style?: Style } = {}): void {
  const line = `${text}: ${command}`;
  if (visibleWidth(line) + indent <= screen.width) screen.line(" ".repeat(indent) + (style ? screen.paint(style, line) : line));
  else {
    paragraph(screen, `${text}:`, { indent, ...(style ? { style } : {}) });
    screen.line(`${" ".repeat(indent + 2)}${command}`);
  }
}

export function paragraph(screen: Screen, text: string, { indent = 2, style }: { indent?: number; style?: Style } = {}): void {
  for (const line of fold(text, screen.width - indent)) screen.line(" ".repeat(indent) + (style ? screen.paint(style, line) : line));
}

// ---- Tables

export interface Row {
  /** One column wide and already in color, such as a cell. */
  mark?: string;
  /** Plain texts. The last one wraps under itself, the others are cut when they are too long. */
  cells: readonly string[];
}

export interface GridOptions {
  indent?: number;
  /** Widest a column may get, except for the last one. */
  max?: number;
  /** Narrowest first column, to line up with another table. */
  min?: number;
  /** Style of each column. */
  styles?: readonly (Style | undefined)[];
  /** Cuts the last column to one line, for lists where it only helps to recognize an entry. Pipes get all of it. */
  oneLine?: boolean;
}

/** Below this, the last column goes under its row instead of next to it. */
const NARROWEST_COLUMN = 18;

export function grid(screen: Screen, rows: readonly Row[], { indent = 2, max = 26, min = 0, styles = [], oneLine = false }: GridOptions = {}): void {
  const columns = Math.max(0, ...rows.map((row) => row.cells.length));
  const lead = indent + (rows.some((row) => row.mark !== undefined) ? 2 : 0);
  const color = (text: string, index: number) => {
    const style = styles[index];
    return style ? screen.paint(style, text) : text;
  };
  const first = ({ mark }: Row) => " ".repeat(indent) + (lead > indent ? `${mark ?? " "} ` : "");
  const last = (cells: readonly string[], width: number) => {
    const text = cells[columns - 1] ?? "";
    return oneLine ? [screen.live ? truncate(text, width) : text] : fold(text, width);
  };

  const widths = Array.from({ length: Math.max(0, columns - 1) }, (_, index) =>
    Math.min(max, Math.max(index === 0 ? min : 0, ...rows.map((row) => visibleWidth(row.cells[index] ?? "")))),
  );
  const start = lead + widths.reduce((sum, width) => sum + width + 2, 0);
  const room = screen.width - start;
  const longest = Math.max(0, ...rows.flatMap((row) => (row.cells[columns - 1] ?? "").split("\n").map(visibleWidth)));
  if (columns > 1 && room < Math.min(NARROWEST_COLUMN, longest)) {
    for (const row of rows) {
      const names = truncate(row.cells.slice(0, -1).filter(Boolean).join("  "), screen.width - lead);
      screen.line(`${first(row)}${names}`.trimEnd());
      if (row.cells[columns - 1]) for (const line of last(row.cells, screen.width - lead - 2)) screen.line(" ".repeat(lead + 2) + color(line, columns - 1));
    }
    return;
  }
  for (const row of rows) {
    const left = widths.map((width, index) => `${color(padEnd(truncate(row.cells[index] ?? "", width), width), index)}  `).join("");
    const [text = "", ...more] = last(row.cells, Math.max(1, room));
    screen.line(`${first(row)}${left}${color(text, columns - 1)}`.trimEnd());
    for (const line of more) screen.line(" ".repeat(start) + color(line, columns - 1));
  }
}

/** Names side by side in columns, top to bottom like ls. */
export function columnsOfNames(screen: Screen, names: readonly string[], { indent = 2, mark = "" }: { indent?: number; mark?: string } = {}): void {
  const room = screen.width - indent;
  const lead = mark ? 2 : 0;
  const width = Math.min(room, Math.max(0, ...names.map(visibleWidth)) + lead + 2);
  const columns = Math.max(1, Math.floor((room + 2) / width));
  const height = Math.ceil(names.length / columns);
  for (let row = 0; row < height; row += 1) {
    const cells = names.filter((_, index) => index % height === row).map((name) => (mark ? `${mark} ` : "") + padEnd(truncate(name, room - lead), width - lead));
    screen.line((" ".repeat(indent) + cells.join("")).trimEnd());
  }
}

// ---- Cells

/** How many packages (or steps) of one kind there are, and how many of them are in place. */
export interface Tally {
  kind: SourceType | "setup";
  filled: number;
  hollow: number;
}

const KINDS = [...SOURCE_TYPES, "setup"] as const;
/** Without a distro for what stands for two of them. */
export function kindLabel(kind: Tally["kind"], distro?: DistroId): string {
  if (kind === "setup") return "Steps";
  return distro ? sourceName(kind, distro) : SOURCE_LABELS[kind];
}

/** Counts what a plan can do here, by source. `isThere` gets the key of an item or a step. */
export function tallyPlan(plan: Plan, isThere: (key: string) => boolean = () => true): Tally[] {
  return KINDS.flatMap((kind) => {
    const keys =
      kind === "setup"
        ? plan.steps.filter((step) => step.status === "ready").map((step) => step.key)
        : plan.items.filter((item) => item.resolution?.source === kind).map((item) => item.key);
    const filled = keys.filter(isThere).length;
    return keys.length > 0 ? [{ kind, filled, hollow: keys.length - filled }] : [];
  });
}

/** One cell per package, grouped by source. A gap keeps the groups apart without color too. */
export function cellLines(screen: Screen, tallies: readonly Tally[], width: number = screen.width): string[] {
  const { cell, hollow } = marks();
  const cells = tallies.flatMap(({ kind, filled, hollow: missing }, index) => [
    ...(index > 0 ? [{ text: " ", kind }] : []),
    ...Array.from({ length: filled + missing }, (_, position) => ({ text: position < filled ? cell : hollow, kind })),
  ]);
  const lines: string[] = [];
  for (let start = 0; start < cells.length; start += width) {
    let line = "";
    let run: { text: string; kind: Tally["kind"] } | null = null;
    for (const next of cells.slice(start, start + width)) {
      if (run?.kind === next.kind) run.text += next.text;
      else {
        if (run) line += screen.paint(SOURCE_STYLE[run.kind], run.text);
        run = { ...next };
      }
    }
    if (run) line += screen.paint(SOURCE_STYLE[run.kind], run.text);
    lines.push(line);
  }
  return lines;
}

export function cellBar(screen: Screen, tallies: readonly Tally[]): void {
  for (const line of cellLines(screen, tallies)) screen.line(line);
}

/** Says what the colors of the bar mean, with counts. */
export function legend(screen: Screen, tallies: readonly Tally[], { distro, indent = 0, progress = false }: { distro?: DistroId; indent?: number; progress?: boolean } = {}): void {
  const { cell } = marks();
  let line = "";
  for (const { kind, filled, hollow } of tallies) {
    const count = progress ? `${filled} of ${filled + hollow}` : String(filled + hollow);
    const entry = `${screen.paint(SOURCE_STYLE[kind], cell)} ${kindLabel(kind, distro)} ${count}`;
    if (line !== "" && visibleWidth(line) + 3 + visibleWidth(entry) > screen.width - indent) {
      screen.line(" ".repeat(indent) + line);
      line = "";
    }
    line += (line === "" ? "" : "   ") + entry;
  }
  if (line !== "") screen.line(" ".repeat(indent) + line);
}

export const sourceMark = (screen: Screen, kind: Tally["kind"], there = true): string => screen.paint(SOURCE_STYLE[kind], there ? marks().cell : marks().hollow);
