import { countItems, DISTROS } from "@bootstack/core";
import { plural, visibleWidth } from "../output";
import { sourceBar } from "./cells";
import { dialogBox, dialogKeys } from "./dialogs";
import { detailsOf } from "./details";
import { APP_KEYS, SETUP_KEYS, VIEW_KEYS, type Binding } from "./bindings";
import { PAGE_MARGIN, pageWidth } from "./commands";
import { categoryLines, listLines } from "./lists";
import { pageLines, PAGE_TITLES } from "./pages";
import { isSearching, isTooSmall, MIN_COLUMNS, MIN_ROWS, pageHeight, panesOf, type Panes } from "./panes";
import { isDirty, planOf, sameMachine, VIEWS, type State } from "./state";
import { clip, fit, gap, glyphs, overlay, span, spread, toAnsi, widthOf, type Glyphs, type Line, type Look } from "./text";

export interface Screen extends Look {
  columns: number;
  rows: number;
}

/** Everything the parts of a view need to draw themselves. */
export interface Canvas {
  state: State;
  screen: Screen;
  set: Glyphs;
}

/** Draws the whole screen: exactly `rows` lines, none of them wider than `columns`. */
export function render(state: State, screen: Screen): string[] {
  const canvas: Canvas = { state, screen, set: glyphs(screen.unicode) };
  const lines = isTooSmall(screen) ? smallScreen(canvas) : fullScreen(canvas);
  return Array.from({ length: screen.rows }, (_, index) => toAnsi(clip(lines[index] ?? [], screen.columns, canvas.set.ellipsis), screen));
}

function smallScreen({ state, screen }: Canvas): Line[] {
  const keys = state.dialog?.kind === "quit" ? ["Not everything is saved.", "ctrl+c quits anyway, esc stays"] : ["q quits"];
  const text = ["This window is too small.", `Make it at least ${MIN_COLUMNS} by ${MIN_ROWS},`, `it is ${screen.columns} by ${screen.rows} now.`, "", ...keys];
  const above = Math.max(0, Math.floor((screen.rows - text.length) / 2));
  return [...Array.from({ length: above }, () => []), ...text.map((line) => [gap(Math.floor((screen.columns - visibleWidth(line)) / 2)), span(line)])];
}

function fullScreen(canvas: Canvas): Line[] {
  const { state, screen, set } = canvas;
  const panes = panesOf(state, screen);
  const { dialog } = state;
  const page = dialog && "top" in dialog ? dialog : null;
  const front = dialog && !("top" in dialog) ? dialog : null;
  const body = page ? pageBody(canvas, panes, page) : viewBody(canvas, panes);
  const joints = page ? [] : separators(panes);
  const lines = [headerLine(canvas), barLine(canvas), tabsLine(canvas, joints), ...body, messageLine(canvas, joints), keysLine(canvas)];
  if (!front) return lines;
  const box = dialogBox(canvas, front, { width: screen.columns, height: panes.body });
  const x = Math.floor((screen.columns - widthOf(box[0] ?? [])) / 2);
  const y = 3 + Math.max(0, Math.floor((panes.body - box.length) / 3));
  return lines.map((line, index) => {
    const piece = box[index - y];
    const behind = index > 2 && index < 3 + panes.body ? faded(line) : line;
    return piece ? overlay(fit(behind, screen.columns, set.ellipsis), x, piece) : behind;
  });
}

/** What is behind a dialog steps back, so the dialog is the only thing to read. */
const faded = (line: Line): Line => line.map(({ text }) => ({ text, ink: "dim" }));

// ---- Header

function headerLine({ state, screen, set }: Canvas): Line {
  const plan = planOf(state.profile);
  const steps = plan.steps.length;
  const facts = `${countItems(plan.items)}${steps > 0 ? `, ${plural(steps, "step")}` : ""}`;
  const right: Line = [span(facts, "dim"), span(`  ${DISTROS[plan.distro].name} `, "bold")];
  const lead = span(screen.columns >= 80 ? " bootstack  " : " ", "dim");
  const unsaved: Line = isDirty(state) ? [span("  unsaved", "yellow")] : [];
  // A long name gives way, never the warning that it is not saved.
  const room = screen.columns - widthOf([lead, ...unsaved, ...right]) - 1;
  return spread([lead, ...clip([span(state.profile.name, "bold")], Math.max(8, room), set.ellipsis), ...unsaved], right, screen.columns, set.ellipsis);
}

function barLine({ state, screen, set }: Canvas): Line {
  const bar = sourceBar(state.profile, set, screen.columns - 2);
  if (bar.length > 0) return [gap(1), ...bar];
  const wide = screen.columns >= 80;
  const other = state.view === "catalog" ? `space to add${wide ? " the app below" : ""}` : "1 for the catalog";
  const hint = `Nothing here yet. Press p ${wide ? "to start from a stack" : "for stacks"}, or ${other}`;
  return [gap(1), span(hint, "dim")];
}

// ---- Lines that divide the screen

/** Columns with a vertical line in them. */
function separators({ categories, list, details }: Panes): number[] {
  const after = categories > 0 && list.width > 0 ? [categories] : [];
  return details.place === "beside" ? [...after, (after.length > 0 ? categories + 1 : 0) + list.width] : after;
}

function rule(width: number, set: Glyphs, joints: readonly number[] = [], joint = set.line): Line {
  const at = new Set(joints);
  return [span(Array.from({ length: width }, (_, index) => (at.has(index) ? joint : set.line)).join(""), "dim")];
}

function tabsLine({ state, screen, set }: Canvas, joints: readonly number[]): Line {
  const names = { catalog: "Catalog", plan: "Plan", machine: "Machine" };
  const tabs = VIEWS.filter((view) => view !== "machine" || state.machine).flatMap((view, index): Line => {
    const label = `${index + 1} ${names[view]}`;
    if (view !== state.view) return [span(` ${label} `), span(set.line, "dim")];
    return screen.depth === 0 ? [span(`[${label}]`), span(set.line)] : [{ ...span(` ${label} `, "bold"), bar: true }, span(set.line, "dim")];
  });
  const line = overlay(rule(screen.columns, set, joints, set.joints.down), 1, tabs);
  const status = machineStatus(state);
  if (!status) return line;
  const text: Line = [span(` ${status} `, "dim")];
  return overlay(line, screen.columns - widthOf(text) - 1, text);
}

function machineStatus(state: State): string | null {
  if (state.view === "catalog" && state.only !== null) return "only what is in the setup";
  const machine = sameMachine(state);
  if (state.view !== "machine" || !machine) return null;
  if (machine.status === "looking") return "looking at this machine";
  const warnings = machine.found?.warnings ?? [];
  if (warnings.length > 0) return warnings.length === 1 ? (warnings[0] ?? "") : `${warnings.length} package managers did not answer`;
  return null;
}

function messageLine({ state, screen, set }: Canvas, joints: readonly number[]): Line {
  const line = rule(screen.columns, set, joints, set.joints.up);
  const { message } = state;
  if (!message) return line;
  const mark = { done: span(` ${set.ok} `, "green"), info: span(" "), error: span(` ${set.bad} `, "red") }[message.kind];
  const text = clip([mark, span(message.text, "bold"), span(" ")], screen.columns - 4, set.ellipsis);
  return overlay(line, 1, text);
}

// ---- Footer

function hintsFor(state: State): readonly (readonly [string, string])[] {
  if (state.dialog) return dialogKeys(state, state.dialog);
  if (state.search) return [["enter", "go to the list"], ["up down", "move"], ["esc", "clear"]];
  const hints = (bindings: readonly Binding[]) =>
    bindings.flatMap((binding) => {
      const text = binding.hint?.(state) ?? null;
      return text === null ? [] : [[binding.shown, text] as const];
    });
  return [...hints(VIEW_KEYS[state.view]), ...hints(SETUP_KEYS), ...hints(APP_KEYS)];
}

/** As many keys as fit. The way to all of them is always there. */
function keysLine({ state, screen }: Canvas): Line {
  const hints = hintsFor(state);
  const help = state.dialog || state.search ? [] : hints.slice(-2);
  const width = (entries: readonly (readonly [string, string])[]) => entries.reduce((sum, [key, text]) => sum + key.length + text.length + 3, 1);
  const room = screen.columns - width(help);
  const shown: (readonly [string, string])[] = [];
  for (const hint of hints.slice(0, hints.length - help.length)) {
    if (width([...shown, hint]) > room) break;
    shown.push(hint);
  }
  return [gap(1), ...[...shown, ...help].flatMap(([key, text]) => [span(key, "bold"), span(` ${text}  `, "dim")])];
}

// ---- Body

const filled = (lines: readonly Line[], height: number): Line[] => Array.from({ length: height }, (_, index) => lines[index] ?? []);

/** Puts panes next to each other, with a line between them. */
function beside(left: readonly Line[], right: readonly Line[], width: number, height: number, canvas: Canvas, joints: ReadonlySet<number> = new Set()): Line[] {
  const { set } = canvas;
  return Array.from({ length: height }, (_, index) => [
    ...fit(left[index] ?? [], width, set.ellipsis),
    span(joints.has(index) ? set.joints.right : set.bar, "dim"),
    ...(right[index] ?? []),
  ]);
}

function viewBody(canvas: Canvas, panes: Panes): Line[] {
  const { state, set } = canvas;
  const { body, categories, list, details } = panes;
  if (list.width === 0) return filled(categoryLines(canvas, categories, body), body);
  const rows = listLines(canvas, list);
  const facts = detailLines(canvas, details);
  if (details.place === "beside") {
    const main = beside(rows, facts, list.width, body, canvas);
    return categories > 0 ? beside(categoryLines(canvas, categories, body), main, categories, body, canvas) : main;
  }
  const height = list.height + (isSearching(state) ? 1 : 0);
  const main = [...filled(rows, height), rule(list.width, set), ...facts];
  return categories > 0 ? beside(categoryLines(canvas, categories, body), main, categories, body, canvas, new Set([height])) : filled(main, body);
}

function detailLines({ state, screen, set }: Canvas, { width, height }: Panes["details"]): Line[] {
  const lines = detailsOf(state, width - 2, screen.unicode);
  const shown = lines.slice(state.detailTop, state.detailTop + height).map((line): Line => [gap(1), ...line]);
  const hidden = lines.length - state.detailTop - height;
  const last = shown.at(-1);
  if (hidden <= 0 || !last) return shown;
  // Takes the place of the last line, so there is room for one more.
  return [...shown.slice(0, -1), [gap(1), span(`${set.more} J for ${plural(hidden + 1, "more line")}`, "dim")]];
}

function pageBody({ state, set }: Canvas, { body }: Panes, dialog: Parameters<typeof pageLines>[1]): Line[] {
  const width = pageWidth(state);
  const lines = pageLines(state, dialog, width);
  const height = pageHeight(body);
  const shown = lines.slice(dialog.top, dialog.top + height).map((line): Line => [gap(PAGE_MARGIN), ...line]);
  const place = lines.length > height ? `${dialog.top + 1} to ${Math.min(lines.length, dialog.top + height)} of ${lines.length} lines` : "";
  const heading = spread([gap(PAGE_MARGIN), span(PAGE_TITLES[dialog.kind], "bold")], [span(place, "dim")], width + PAGE_MARGIN, set.ellipsis);
  return Array.from({ length: body }, (_, index) => (index === 0 ? heading : index === 1 ? [] : (shown[index - 2] ?? [])));
}
