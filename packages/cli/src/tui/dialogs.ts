import { serviceOf } from "@bootstack/core";
import { visibleWidth } from "../output";
import { cellSpan, sourceStrip, strip } from "./cells";
import { FORM_TITLES, visibleFields, type Field, type StepForm } from "./form";
import { inputLine } from "./lists";
import { centered } from "./list";
import { menuOf, PATH_TITLES, type Menu, type MenuItem } from "./menus";
import { planOf, type Dialog, type State, type WriteKind } from "./state";
import { firstLines, fit, gap, paragraph, span, widthOf, type Line } from "./text";
import type { Canvas } from "./view";

/** Boxes in front of a view: menus, forms and single fields. */
type BoxDialog = Exclude<Dialog, { top: number }>;

interface Room {
  width: number;
  height: number;
}

const MAX_WIDTH = 84;
const MIN_WIDTH = 48;

export function dialogBox(canvas: Canvas, dialog: BoxDialog, room: Room): Line[] {
  const most = Math.min(MAX_WIDTH, room.width - 4);
  const height = room.height - 2;
  if ("cursor" in dialog) {
    const menu = menuOf(canvas.state, dialog);
    const width = Math.max(MIN_WIDTH, Math.min(most, menuWidth(menu) + 4));
    return frame(canvas, menu.title, menuLines(canvas, menu, dialog.cursor, width - 4, height), width);
  }
  const width = most;
  const inner = width - 4;
  if (dialog.kind === "form") return frame(canvas, FORM_TITLES[dialog.form.type], formLines(canvas, dialog.form, inner, height), width);
  const label = dialog.kind === "name" ? "Name of the setup" : PATH_TITLES[dialog.what];
  const help = dialog.kind === "path" ? pathHelp(canvas.state, dialog.what) : "Shown at the top, in the script and in the README";
  return frame(canvas, label, [fieldLine(canvas, dialog.input, true, inner), ...problemLines(canvas, dialog.error, inner, help)], width);
}

function pathHelp({ path, apart }: State, what: WriteKind): string {
  if (what === "bundle") return "Folder. It is created if needed";
  return what === "setup" && path === null && apart ? apart.why : "File name or path. ~/ is your home";
}

function frame({ set }: Canvas, title: string, content: readonly Line[], width: number): Line[] {
  const [topLeft, topRight, bottomLeft, bottomRight] = set.corners;
  const name: Line = fit([span(` ${title} `, "bold")], Math.min(width - 4, widthOf([span(title)]) + 2), set.ellipsis);
  return [
    [span(topLeft + set.line), ...name, span(set.line.repeat(width - 3 - widthOf(name)) + topRight)],
    ...content.map((line): Line => [span(set.bar), gap(1), ...fit(line, width - 4, set.ellipsis), gap(1), span(set.bar)]),
    [span(bottomLeft + set.line.repeat(width - 2) + bottomRight)],
  ];
}

// ---- Menus

/** Space for the cells of a menu: enough for a stack, and never so much that the notes get lost. */
const MAX_STRIP = 40;
const stripWidth = (items: readonly MenuItem[]) => Math.min(MAX_STRIP, Math.max(0, ...items.map((item) => (item.cells ?? item.sources ?? []).length)));

const longest = (texts: readonly string[]) => Math.max(0, ...texts.map(visibleWidth));
const notesWidth = (items: readonly MenuItem[]) => longest(items.map((item) => item.note ?? ""));

function menuWidth({ title, intro, items }: Menu): number {
  const strips = stripWidth(items);
  const rows = longest(items.map((item) => item.label)) + notesWidth(items) + (strips > 0 ? strips + 2 : 0) + 7;
  // Explanations wrap well, so they only widen the box up to a comfortable line.
  return Math.max(rows, longest([title]) + 4, Math.min(66, longest([...intro, ...items.map((item) => item.detail ?? "")])));
}

function menuLines(canvas: Canvas, { intro, items }: Menu, cursor: number, width: number, height: number): Line[] {
  const { set } = canvas;
  const head = intro.flatMap((line) => paragraph(line, width, { ink: "dim" }));
  // On a short screen the explanations give way to the choices.
  const free = height - items.length;
  const opening = head.length > 0 && free > head.length + 2 ? [...head, []] : [];
  // The room for the details is the same for every item, so the box does not jump.
  const deepest = Math.max(0, ...items.map((item) => (item.detail ? paragraph(item.detail, width).length : 0)));
  const foot = deepest === 0 ? 0 : Math.max(1, Math.min(deepest, free - opening.length - 1));
  const rows = Math.max(1, Math.min(items.length, height - opening.length - (foot > 0 ? foot + 1 : 0)));
  const start = centered(cursor, items.length, rows);
  const labels = longest(items.map((item) => item.label));
  const strips = Math.min(stripWidth(items), Math.max(8, width - labels - notesWidth(items) - 8));
  const boxes = items.some((item) => item.cell);
  const detail = firstLines(paragraph(items[cursor]?.detail ?? "", width, { ink: "dim" }), foot, set.ellipsis);
  return [
    ...opening,
    ...items.slice(start, start + rows).map((item, index) => menuLine(canvas, item, { width, labels, strips, boxes, selected: start + index === cursor })),
    ...(foot > 0 ? [[], ...detail, ...Array.from({ length: foot - detail.length }, (): Line => [])] : []),
  ];
}

interface MenuColumns {
  width: number;
  labels: number;
  strips: number;
  /** Whether any item has a checkbox, so the others line up with it. */
  boxes: boolean;
  selected: boolean;
}

function menuLine({ screen, set }: Canvas, item: MenuItem, { width, labels, strips, boxes, selected }: MenuColumns): Line {
  const lead: Line = [span(selected && screen.depth === 0 ? ">" : " "), ...(item.cell ? [cellSpan(item.cell, set)] : boxes ? [gap(1)] : [])];
  const cells = item.cells ? strip(item.cells, set, strips) : item.sources ? sourceStrip(item.sources, set, strips) : null;
  const note = item.note ? [gap(1), span(item.note, "dim")] : [];
  const rest = width - widthOf(lead);
  const highlight = (line: Line): Line => (selected ? line.map((part) => ({ ...part, bar: true })) : line);
  const label: Line = [gap(1), ...fit([span(item.label, item.cell?.filled ? "bold" : undefined)], Math.min(labels, rest - 2), set.ellipsis), gap(1)];
  // Cells keep their colors, so they stay outside of the highlight.
  if (cells) return fit([...lead, ...highlight(label), gap(1), ...fit(cells, strips, set.ellipsis), gap(2), ...note], width, set.ellipsis);
  return [...lead, ...highlight(fit([...label, gap(1), ...note], rest, set.ellipsis))];
}

// ---- Fields

function fieldLine({ screen, set }: Canvas, input: { value: string; cursor: number }, active: boolean, width: number): Line {
  if (!active) return fit([span(input.value)], width, set.ellipsis);
  // Long values scroll, so the cursor is always in sight.
  const shown = input.value.slice(0, input.cursor);
  const hidden = Math.max(0, widthOf([span(shown)]) - (width - 6));
  const line = inputLine(input.value.slice(hidden), input.cursor - hidden, screen.depth === 0);
  return fit(hidden > 0 ? [span(set.ellipsis, "dim"), ...line] : line, width, set.ellipsis);
}

const problemLines = ({ set }: Canvas, error: string | null, width: number, help: string): Line[] =>
  error ? paragraph(error, width, { ink: "red", lead: [span(`${set.bad} `, "red")] }) : paragraph(help, width, { ink: "dim" });

/** Lines kept for the help or the problem below the fields, so nothing moves while going through them. */
const HELP_LINES = 2;

function formLines(canvas: Canvas, form: StepForm, width: number, height: number): Line[] {
  const { screen, set, state } = canvas;
  const fields = visibleFields(form);
  const labels = Math.max(...fields.map((field) => field.label.length)) + 2;
  const lines = fields.map((field): Line => {
    const active = field.id === form.focus;
    const sign = form.errors[field.id] ? span(`${set.bad} `, "red") : span(active && screen.depth === 0 ? "> " : "  ");
    return [sign, ...fit([span(field.label, active ? "bold" : "dim")], labels, ""), ...fieldValue(canvas, field, active, width - labels - 2)];
  });
  const focus = fields.findIndex((field) => field.id === form.focus);
  const room = Math.max(1, height - HELP_LINES - 1);
  const start = centered(focus, lines.length, room);
  const field = fields[focus];
  const notes = field ? problemLines(canvas, form.errors[field.id] ?? form.errors[""] ?? null, width, fieldHelp(state, form, field)) : [];
  return [...lines.slice(start, start + room), [], ...Array.from({ length: HELP_LINES }, (_, index) => notes[index] ?? [])];
}

function fieldValue(canvas: Canvas, field: Field, active: boolean, width: number): Line {
  const { set, screen } = canvas;
  switch (field.kind) {
    case "text":
      if (field.input.value === "") return [...(active ? inputLine("", 0, screen.depth === 0) : []), span(`${active ? " " : ""}${field.empty}`, "dim")];
      return fieldLine(canvas, field.input, active, width);
    case "toggle":
      return [span(field.on ? set.cell : set.hollow, active ? "bold" : undefined), span(field.on ? " yes" : " no")];
    case "choice":
      return field.options.flatMap((option, index): Line => {
        const chosen = index === field.index;
        if (!chosen) return [span(` ${option} `, "dim")];
        return [screen.depth === 0 ? span(`[${option}]`) : { ...span(` ${option} `, "bold"), bar: true }];
      });
  }
}

/** The names that make sense for this setup, next to the general help. */
function fieldHelp(state: State, form: StepForm, field: Field): string {
  if (field.id !== "name" || (form.type !== "service" && form.type !== "group")) return field.help;
  const services = planOf(state.profile).items.flatMap((item) => (item.kind === "app" ? (serviceOf(item.id) ?? []) : []));
  const names = [...new Set(services.flatMap((service) => (form.type === "service" ? [service.id] : service.group ? [service.group] : [])))];
  return names.length > 0 ? `${field.help}. In this setup: ${names.join(", ")}` : field.help;
}

// ---- Keys for the footer

export function dialogKeys(state: State, dialog: Dialog): readonly (readonly [string, string])[] {
  if ("top" in dialog) return [["j k", "scroll"], ["g G", "ends"], ["esc", "close"]];
  if ("cursor" in dialog) {
    const { verb, many } = menuOf(state, dialog);
    if (dialog.kind === "order") return [["space", verb], ["J K", "move down or up"], ["u", "undo"], ["esc", "done"]];
    if (many) return [["space", verb], ["j k", "move"], ["u", "undo"], ["esc", "done"]];
    return [["enter", verb], ["j k", "move"], ["esc", "back"]];
  }
  if (dialog.kind === "form") return [["enter", dialog.form.replaces === null ? "add the step" : "save the step"], ["tab", "next field"], ["esc", "back"], ["left right", "choose"]];
  return [["enter", dialog.kind === "name" ? "rename" : "write"], ["esc", "back"]];
}
