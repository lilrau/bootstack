import { DISTROS, sourceTag, type PlanItem, type SourceType } from "@bootstack/core";
import { isUnchecked } from "../diff-view";
import { plural, SOURCE_STYLE, type Style } from "../output";
import { cellSpan, strip } from "./cells";
import { centered, windowOf } from "./list";
import { categoriesOf, categoryOfRow, isLeftOut, rowsOf, type Cell, type Row } from "./rows";
import { diffOfItem, openInsights, type State } from "./state";
import { clip, fit, gap, span, spread, widthOf, type Line, type Span } from "./text";
import type { Canvas } from "./view";
import { itemPackages } from "./words";

/** Lines of the main list: a mark in front, a name, and what is worth knowing in columns after it. */

interface RowText {
  mark: Span;
  name: Span;
  /** Second column: where it comes from. */
  tag?: Span;
  rest?: Line;
  /** At the right edge. */
  side?: Line;
}

const NAME_WIDTH = 25;
const TAG_WIDTH = 8;
const CATEGORY_WIDTH = 22;

const tagOf = (source: SourceType | null | undefined, state: State): Span => (source ? span(sourceTag(source, state.profile.distro), SOURCE_STYLE[source]) : span("none", "dim"));
const mark = (source: SourceType | "setup" | null, filled: boolean, { set }: Canvas): Span => cellSpan({ source, filled }, set);

function itemText(canvas: Canvas, item: PlanItem, filled: boolean): RowText {
  const source = item.resolution?.source ?? null;
  return {
    mark: mark(source, filled, canvas),
    name: span(item.name, filled ? "bold" : undefined),
    tag: tagOf(source, canvas.state),
    rest: [span(item.resolution ? itemPackages(item) : `not on ${DISTROS[canvas.state.profile.distro].shortName}`, "dim")],
  };
}

const INSIGHT_STYLE: Record<"conflict" | "improve" | "finish", Style> = { conflict: "red", improve: "yellow", finish: "bold" };

function rowText(canvas: Canvas, row: Row): RowText {
  const { state, set } = canvas;
  switch (row.kind) {
    case "app": {
      const text = itemText(canvas, row.item, row.chosen);
      const diff = diffOfItem(state, row.item);
      const here = diff?.status === "present" || diff?.status === "elsewhere";
      const flagged = row.chosen && openInsights(state).some((insight) => insight.items.includes(row.key));
      const side: Line = [
        ...(isLeftOut(state.profile, row.app.id) ? [span("left out", "dim")] : here ? [span("installed", "dim")] : []),
        ...(flagged ? [span(` ${set.attention}`, "yellow")] : []),
      ];
      return { ...text, side };
    }
    case "own":
      return itemText(canvas, row.item, true);
    case "offer":
      return { mark: span("+", "bold"), name: span(`Add "${row.name}" as your own package`) };
    case "insight": {
      const { kind, title, fixes } = row.insight;
      const signs = { conflict: set.bad, improve: set.attention, finish: set.arrow.slice(-1) };
      return { mark: span(signs[kind], INSIGHT_STYLE[kind]), name: span(title), side: fixes.length > 0 ? [span("f ", "bold"), span(fixes.length > 1 ? plural(fixes.length, "fix", "fixes") : "fix", "dim")] : [] };
    }
    case "notice":
      return { mark: span(set.attention, "yellow"), name: span(row.text) };
    case "task": {
      const count = row.task.actions.length;
      return {
        mark: row.stage.id === "setup" ? mark("setup", true, canvas) : span(" "),
        name: span(row.task.title),
        rest: row.task.condition ? [span(row.task.condition, "dim")] : [],
        side: count > 0 ? [span(plural(count, "command"), "dim")] : [],
      };
    }
    case "missing-item":
      return { mark: mark(null, true, canvas), name: span(row.item.name), rest: [span(row.item.reason.text, "dim")] };
    case "missing-step":
      return { mark: mark(null, true, canvas), name: span(row.step.title), rest: [span(row.step.reason ?? "", "dim")] };
    case "diff": {
      const { item, status, source, packages, partial } = row.entry;
      if (status === "unavailable") return { mark: mark(null, true, canvas), name: span(item.name), tag: span("none", "dim"), rest: [span(item.reason.text, "dim")] };
      const text = itemText(canvas, item, status !== "missing");
      if (status === "elsewhere" && source) {
        const { resolution } = item;
        const wanted = !resolution
          ? "nothing in the catalog installs it"
          : resolution.source === source
            ? `as ${packages?.join(" ") ?? "another package"}`
            : `setup wants ${sourceTag(resolution.source, state.profile.distro)}`;
        return { ...text, mark: mark(source, true, canvas), tag: tagOf(source, state), rest: [span(wanted, "dim")] };
      }
      return partial ? { ...text, side: [span("incomplete", "yellow")] } : text;
    }
    case "step":
      return { mark: mark("setup", row.done, canvas), name: span(row.step.title, row.done ? "bold" : undefined), side: [span(row.done ? "done" : isUnchecked(row.step) ? "unknown" : "to do", "dim")] };
    case "found-app":
      return { mark: mark(row.source, true, canvas), name: span(row.name), tag: tagOf(row.source, state), rest: [span(row.packages.join(" "), "dim")] };
    case "found-package":
      return { mark: mark(row.source, true, canvas), name: span(row.custom.name), tag: tagOf(row.source, state) };
    case "found-step":
      return { mark: mark("setup", true, canvas), name: span(row.step.title) };
    case "heading":
    case "text":
      return { mark: span(" "), name: span("") };
  }
}

const withBar = (line: Line): Line => line.map((part) => ({ ...part, bar: true }));

/** The mark keeps its own color on the selected line, so the source stays visible. */
function rowLine(canvas: Canvas, row: Row, width: number, selected: boolean): Line {
  const { screen, set } = canvas;
  const { mark: sign, name, tag, rest = [], side = [] } = rowText(canvas, row);
  const pointer = span(selected && screen.depth === 0 ? ">" : " ");
  const columns: Line = tag
    ? [...fit([name], NAME_WIDTH, set.ellipsis), gap(1), ...fit([tag], TAG_WIDTH, set.ellipsis), gap(1), ...rest]
    : [name, ...(rest.length > 0 ? [gap(2), ...rest] : [])];
  const text = spread([gap(1), ...columns], side.length > 0 ? [gap(1), ...side, gap(1)] : [], width - 2, set.ellipsis);
  return [pointer, sign, ...(selected ? withBar(text) : text)];
}

function headingLine({ set }: Canvas, row: Extract<Row, { kind: "heading" }>, width: number): Line {
  const cells = strip(row.cells.map((source): Cell => ({ source, filled: true })), set, Math.max(0, Math.min(40, width - row.title.length - row.note.length - 12)));
  const left: Line = [gap(1), span(row.title, "bold"), gap(1), ...cells, ...(cells.length > 0 ? [gap(1)] : [])];
  const right: Line = row.note === "" ? [] : [span(` ${row.note} `, "dim")];
  const middle = width - widthOf(left) - widthOf(right) - 1;
  return middle < 1 ? clip([...left, ...right], width, set.ellipsis) : [...left, span(set.line.repeat(middle), "dim"), ...right];
}

/** The search field, with what it found. */
function searchLine({ state, screen, set }: Canvas, rows: readonly Row[], width: number): Line {
  const found = rows.filter((row) => row.kind === "app" || row.kind === "own").length;
  const field: Line = state.search ? inputLine(state.search.value, state.search.cursor, screen.depth === 0) : [span(state.query)];
  return spread([gap(1), span("/ ", "bold"), ...field], [span(` ${plural(found, "match", "matches")} `, "dim")], width, set.ellipsis);
}

/** Text with a cursor in it. */
export function inputLine(value: string, cursor: number, plain: boolean): Line {
  const under = [...new Intl.Segmenter().segment(value.slice(cursor))][0]?.segment ?? "";
  if (plain) return [span(`${value.slice(0, cursor)}_${value.slice(cursor)}`)];
  return [span(value.slice(0, cursor)), span(under || " ", "inverse"), span(value.slice(cursor + under.length))];
}

export function listLines(canvas: Canvas, { width, height }: { width: number; height: number }): Line[] {
  const { state } = canvas;
  const rows = rowsOf(state);
  const list = state.lists[state.view];
  const { rows: visible, start, sticky } = windowOf(list, rows, height);
  const active = state.pane === "apps" || state.view !== "catalog";
  const lines = visible.map((row, index): Line => {
    const shown = index === 0 && sticky ? sticky : row;
    if (shown.kind === "heading") return headingLine(canvas, shown, width);
    if (shown.kind === "text") return [gap(3), span(shown.text, "dim")];
    return rowLine(canvas, shown, width, active && start + index === list.index);
  });
  return state.view === "catalog" && (state.search !== null || state.query !== "") ? [searchLine(canvas, rows, width), ...lines] : lines;
}

// ---- Categories

export function categoryLines(canvas: Canvas, width: number, height: number): Line[] {
  const { state, set, screen } = canvas;
  const entries = categoriesOf(state.profile);
  const current = Math.max(0, entries.findIndex((entry) => entry.id === categoryOfRow(rowsOf(state)[state.lists.catalog.index])));
  const active = state.pane === "categories";
  // With room for it every category shows all of its apps, otherwise only the ones in the setup.
  const tall = height >= entries.length * 2;
  const wide = width >= 60;
  const size = tall ? 2 : 1;
  const start = centered(current, entries.length, Math.floor(height / size));
  return entries.slice(start, start + Math.ceil(height / size)).flatMap((entry, index): Line[] => {
    const selected = start + index === current;
    const chosen = entry.cells.filter((cell) => cell.filled);
    const total = String(entry.cells.length);
    const count = !tall ? total.padStart(3) : chosen.length > 0 ? `${chosen.length} of ${total}` : total;
    const name: Line = [span(entry.name, selected ? "bold" : undefined)];
    const pointer = span(selected && (screen.depth === 0 || !active) ? (screen.depth === 0 ? ">" : set.bar) : " ", "bold");
    const cells = tall ? [] : strip(wide ? entry.cells : chosen, set, width - (wide ? NAME_WIDTH : CATEGORY_WIDTH) - count.length - 1);
    // Full rows start at the same column, so they can be compared. The short ones lean on the count.
    const lead = wide ? fit(name, NAME_WIDTH - 2, set.ellipsis) : name;
    const space = gap(width - 3 - widthOf(lead) - widthOf(cells) - count.length);
    const highlight = (part: Line): Line => (selected && active ? withBar(part) : part);
    // Cells stay outside of the highlight, which would take their color.
    const line: Line = [pointer, ...highlight([gap(1), ...lead]), ...(wide ? [...cells, space] : cells.length > 0 ? [space, ...cells] : highlight([space])), ...highlight([span(count, "dim"), gap(1)])];
    return tall ? [line, [gap(2), ...strip(entry.cells, set, width - 3)]] : [line];
  });
}
