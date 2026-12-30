import { buildShareUrl, LONG_LINK_LENGTH } from "@bootstack/core";
import { argument, PROGRAM } from "../program";
import { APP_KEYS, CATALOG_KEYS, MACHINE_KEYS, PLAN_KEYS, SETUP_KEYS, type Binding } from "./bindings";
import { commandsPage } from "./commands";
import { leftOutOfLink, setupPath } from "./menus";
import type { PagerDialog, State } from "./state";
import { fit, paragraph, span, type Line } from "./text";

/** Full pages of text: every key, every command and the share link. */

const MOVES: readonly (readonly [string, string])[] = [
  ["j k", "Down and up, or the arrows"],
  ["g G", "First and last, or Home and End"],
  ["ctrl+d ctrl+u", "Half a page down and up"],
  ["ctrl+f ctrl+b", "A page, or PageDown and PageUp"],
  ["J K", "Scroll the details"],
];

const KEY_WIDTH = 14;

function keyBlock(title: string, entries: readonly (readonly [string, string])[], width: number): Line[] {
  return [[span(title, "bold")], ...entries.flatMap(([keys, help]) => paragraph(help, width, { lead: fit([span(keys, "bold")], KEY_WIDTH, "") })), []];
}

const NAMES: Record<string, string> = { left: "", right: "", escape: "esc", delete: "", insert: "", f1: "", "=": "", "ctrl+r": "ctrl+r" };
const keysOf = ({ keys }: Binding): string => keys.flatMap((key) => NAMES[key] ?? key).filter(Boolean).join(" ");
const entriesOf = (bindings: readonly Binding[]) => bindings.map((binding) => [keysOf(binding), binding.help] as const);

function helpPage(width: number): Line[] {
  const wide = width >= 96;
  const column = wide ? Math.floor((width - 4) / 2) : width;
  const left = [...keyBlock("Catalog", entriesOf(CATALOG_KEYS), column), ...keyBlock("Plan", entriesOf(PLAN_KEYS), column), ...keyBlock("Machine", entriesOf(MACHINE_KEYS), column)];
  const right = [...keyBlock("Everywhere", entriesOf(SETUP_KEYS), column), ...keyBlock("Moving around", MOVES, column), ...keyBlock("The app", entriesOf(APP_KEYS), column)];
  if (!wide) return [...left, ...right].slice(0, -1);
  return Array.from({ length: Math.max(left.length, right.length) - 1 }, (_, index) => {
    const line = fit(left[index] ?? [], column + 4, "");
    return [...line, ...(right[index] ?? [])];
  });
}

function linkPage(state: State, width: number): Line[] {
  const link = buildShareUrl(state.profile, state.webUrl);
  const left = leftOutOfLink(state);
  return [
    ...paragraph("Sent to the clipboard. Not every terminal allows that, so select the link if pasting gives you something else.", width),
    [],
    ...paragraph(link, width, { ink: "bold" }),
    [],
    // Selected here, the link comes with the line breaks of this page.
    ...(link.length > width
      ? [...paragraph(`BootStack opens it in several lines too, in a shell with quotes around it. A chat needs it in one piece. For that, save the setup and run: ${PROGRAM} share ${argument(setupPath(state))}`, width), []]
      : []),
    ...paragraph("The whole setup is in the link. Nothing is uploaded, and whoever opens it gets a copy of their own.", width, { ink: "dim" }),
    ...(left ? paragraph(`Left out ${left}: links may not run code. Send the file instead to keep everything.`, width, { ink: "yellow" }) : []),
    ...(link.length > LONG_LINK_LENGTH ? paragraph(`The link has ${link.length} characters, and some chat apps cut long links. The file is safer.`, width, { ink: "yellow" }) : []),
  ];
}

export const PAGE_TITLES: Record<PagerDialog["kind"], string> = { help: "Keys", commands: "Every command, in order", link: "Share link" };

export function pageLines(state: State, dialog: PagerDialog, width: number): readonly Line[] {
  switch (dialog.kind) {
    case "help":
      return helpPage(width);
    case "commands":
      return commandsPage(state.profile, width).lines;
    case "link":
      return linkPage(state, width);
  }
}

