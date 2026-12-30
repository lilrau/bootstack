import { validateProfile } from "@bootstack/core";
import { EXIT, plural } from "../output";
import { argument, PROGRAM } from "../program";
import type { ScriptRun } from "../run-script";
import { APP_KEYS, moveCategory, SETUP_KEYS, VIEW_KEYS, type Binding } from "./bindings";
import { pageWidth } from "./commands";
import { detailsOf } from "./details";
import { edit, saveStep, say } from "./edits";
import { editForm, pasteIntoForm, readForm } from "./form";
import { editInput, insertText, textInput } from "./input";
import { moveList, settleList } from "./list";
import { askQuit, menuOf, moveSource, openMenu, write } from "./menus";
import { pageLines } from "./pages";
import { isTooSmall, pageHeight, panesOf } from "./panes";
import { rowsOf } from "./rows";
import { covers, only, sameMachine, withEffect, type Dialog, type Event, type MenuDialog, type PagerDialog, type Result, type State } from "./state";

/** The whole behavior of the app: what a key or a result changes, and what has to happen outside. */
export function update(state: State, event: Event): Result {
  const { state: next, effects } = handle(state, event);
  const looking = lookAgain(next);
  return { state: settle(stayClose(state, looking.state)), effects: [...effects, ...looking.effects] };
}

/** What the app does before the first key. */
export function start(state: State): Result {
  return { state: settle(state), effects: state.machine ? [{ type: "look", profile: state.profile, distro: state.machine.distro, known: null }] : [] };
}

function handle(state: State, event: Event): Result {
  switch (event.type) {
    case "key":
      return onKey({ ...state, message: null }, event.key, event.text);
    case "paste":
      return onPaste({ ...state, message: null }, event.text);
    case "reply":
      return only(state);
    case "resize":
      return only({ ...state, size: { columns: event.columns, rows: event.rows } });
    case "found":
      return only(state.machine ? { ...state, machine: { ...state.machine, status: "ready", found: event.found, error: null } } : state);
    case "not-found":
      return only(state.machine ? { ...state, machine: { ...state.machine, status: "failed", error: event.error } } : state);
    case "written":
      return onWritten(state, event.request);
    case "exists":
      return openMenu(state, { kind: "replace", request: event.request, existing: event.existing, bases: event.bases ?? [], cursor: 0 });
    case "not-written": {
      const { what, path } = event.request;
      return only({ ...state, dialog: { kind: "path", what, input: textInput(path), error: event.error } });
    }
    case "applied":
      return lookAfterApply(say(state, ...describeRun(event.run, event.dryRun)).state);
    case "not-applied":
      return say(state, event.error, "error");
  }
}

// ---- Keeping things consistent

const clamp = (value: number, high: number) => Math.max(0, Math.min(value, high));

/**
 * What was under the cursor may have moved to another group or left. The cursor
 * then goes to its closest neighbor, not to whatever took its place in the list.
 */
function stayClose(before: State, after: State): State {
  const { view, lists, query } = after;
  const { key } = lists[view];
  if (before.view !== view || before.query !== query || key === "" || before.lists[view].key !== key) return after;
  const left = new Set(rowsOf(after).flatMap((row) => (row.selectable ? [row.key] : [])));
  if (left.has(key)) return after;
  const old = rowsOf(before);
  const place = old.findIndex((row) => row.key === key);
  const neighbor = old.slice(place + 1).find((row) => left.has(row.key)) ?? old.slice(0, Math.max(0, place)).filter((row) => left.has(row.key)).at(-1);
  return neighbor ? { ...after, lists: { ...lists, [view]: { ...lists[view], key: neighbor.key } } } : after;
}

/** Puts cursors and scroll positions back inside what is there now. */
function settle(state: State): State {
  const rows = rowsOf(state);
  const panes = panesOf(state, state.size);
  const list = settleList(state.lists[state.view], rows, panes.list.height);
  const next = list === state.lists[state.view] ? state : { ...state, lists: { ...state.lists, [state.view]: list } };
  const lines = next.detailTop === 0 ? 0 : detailsOf(next, panes.details.width - 2, true).length;
  const detailTop = clamp(next.detailTop, lines - panes.details.height);
  return { ...next, detailTop, dialog: settleDialog(next, panes.body) };
}

function settleDialog(state: State, body: number): Dialog | null {
  const { dialog } = state;
  if (!dialog) return null;
  if ("cursor" in dialog) {
    const cursor = clamp(dialog.cursor, menuOf(state, dialog).items.length - 1);
    return cursor === dialog.cursor ? dialog : { ...dialog, cursor };
  }
  if ("top" in dialog) {
    const top = clamp(dialog.top, pageLines(state, dialog, pageWidth(state)).length - pageHeight(body));
    return top === dialog.top ? dialog : { ...dialog, top };
  }
  return dialog;
}

/** New packages and steps in the setup are things the machine was never asked about. */
function lookAgain(state: State): Result {
  const machine = sameMachine(state);
  if (machine?.status !== "ready" || !machine.found || covers(machine.found, state.profile)) return only(state);
  return withEffect({ ...state, machine: { ...machine, status: "looking" } }, { type: "look", profile: state.profile, distro: machine.distro, known: machine.found });
}

function lookAfterApply(state: State): Result {
  const machine = sameMachine(state);
  if (!machine) return only(state);
  return withEffect({ ...state, view: "machine", machine: { ...machine, status: "looking" } }, { type: "look", profile: state.profile, distro: machine.distro, known: null });
}

// ---- Results from outside

function onWritten(state: State, { what, path, profile }: Extract<Event, { type: "written" }>["request"]): Result {
  const texts = {
    setup: `Saved ${path}. Restore it with: ${PROGRAM} apply ${argument(path)}`,
    script: `Wrote ${path}. Preview it with: sh ${path} --dry-run`,
    readme: `Wrote ${path}`,
    bundle: `Wrote README.md, setup.json and the script to ${path}`,
  };
  const next: State = { ...state, dialog: null, message: { kind: "done", text: texts[what] } };
  if (what !== "setup") return only(next);
  const saved = { ...next, saved: profile, path };
  return state.quitAfterSave ? withEffect(saved, { type: "exit", code: EXIT.ok }) : only(saved);
}

function describeRun({ exitCode, results }: ScriptRun, dryRun: boolean): [text: string, kind: "done" | "info" | "error"] {
  const count = (status: string) => results.filter((entry) => entry.status === status).length;
  if (exitCode === EXIT.cancelled) return ["Cancelled. The machine is as it was, or as far as the script got", "info"];
  if (dryRun) return exitCode === EXIT.ok ? ["Dry run finished. Nothing was changed", "done"] : ["The dry run found a problem. Nothing was changed", "error"];
  const failed = count("failed");
  if (failed > 0) return [`${plural(failed, "item")} failed, ${count("installed")} installed. Apply again to retry only those`, "error"];
  if (exitCode !== EXIT.ok) return [`The script stopped early, with exit code ${exitCode}`, "error"];
  return [`Done: ${count("installed")} installed, ${count("present")} already there`, "done"];
}

// ---- Keys

function onKey(state: State, key: string, text: string): Result {
  if (key === "ctrl+c") return state.dialog?.kind === "quit" ? withEffect(state, { type: "exit", code: EXIT.cancelled }) : askQuit({ ...state, dialog: null });
  const { dialog } = state;
  if (isTooSmall(state.size)) return onSmallScreen(state, key);
  if (dialog) {
    if (key === "ctrl+z" || key === "ctrl+l") return press(APP_KEYS, state, key) ?? only(state);
    if ("cursor" in dialog) return onMenuKey(state, dialog, key);
    if ("top" in dialog) return onPageKey(state, dialog, key);
    return onFieldKey(state, dialog, key, text);
  }
  if (state.search) return onSearchKey(state, key, text);
  const { list, details } = panesOf(state, state.size);
  const step = stepOf(key, list.height);
  if (step !== null) return move(state, step);
  if (key === "J" || key === "K") {
    // The last line only counts the ones below it, so going further would skip what it hides.
    const lines = Math.max(1, Math.min(3, details.height - 1));
    return only({ ...state, detailTop: Math.max(0, state.detailTop + (key === "J" ? lines : -lines)) });
  }
  return press(VIEW_KEYS[state.view], state, key) ?? press(SETUP_KEYS, state, key) ?? press(APP_KEYS, state, key) ?? only(state);
}

/** Nothing of the setup is on screen, so no key may change it. */
function onSmallScreen(state: State, key: string): Result {
  if (key === "ctrl+z" || key === "ctrl+l") return press(APP_KEYS, state, key) ?? only(state);
  if (state.dialog?.kind === "quit") return key === "escape" || key === "q" ? only({ ...state, dialog: null }) : only(state);
  return key === "q" ? askQuit({ ...state, dialog: null }) : only(state);
}

const press = (bindings: readonly Binding[], state: State, key: string): Result | undefined => bindings.find((binding) => binding.keys.includes(key))?.run(state);

/** How far a key moves the cursor, or null when it does something else. */
function stepOf(key: string, page: number): number | null {
  const half = Math.max(1, Math.floor(page / 2));
  const whole = Math.max(1, page - 2);
  const steps: Record<string, number> = {
    down: 1,
    j: 1,
    "ctrl+n": 1,
    up: -1,
    k: -1,
    "ctrl+p": -1,
    pagedown: whole,
    "ctrl+f": whole,
    pageup: -whole,
    "ctrl+b": -whole,
    "ctrl+d": half,
    "ctrl+u": -half,
    home: -Infinity,
    g: -Infinity,
    end: Infinity,
    G: Infinity,
  };
  return steps[key] ?? null;
}

function move(state: State, step: number): Result {
  if (state.view === "catalog" && state.pane === "categories") return moveCategory(state, step);
  const list = moveList(state.lists[state.view], rowsOf(state), step);
  return only({ ...state, lists: { ...state.lists, [state.view]: list }, detailTop: 0 });
}

function onSearchKey(state: State, key: string, text: string): Result {
  const { search } = state;
  if (!search) return only(state);
  if (key === "escape") return only({ ...state, search: null, query: "" });
  if (key === "enter" || key === "tab") return only({ ...state, search: null });
  if (key === "down" || key === "ctrl+n") return move(state, 1);
  if (key === "up" || key === "ctrl+p") return move(state, -1);
  if (key === "pagedown" || key === "pageup") return move(state, stepOf(key, panesOf(state, state.size).list.height) ?? 0);
  if (key === "backspace" && search.value === "") return only({ ...state, search: null });
  const input = editInput(search, key, text);
  return input ? only(searchFor(state, input)) : only(state);
}

/** The best match is always the first row, so every new letter starts there. */
function searchFor(state: State, input: NonNullable<State["search"]>): State {
  if (input.value === state.query) return { ...state, search: input };
  const catalog = input.value.trim() === "" ? state.lists.catalog : { key: "", index: 0, top: 0 };
  return { ...state, search: input, query: input.value, lists: { ...state.lists, catalog }, detailTop: 0 };
}

function onMenuKey(state: State, dialog: MenuDialog, key: string): Result {
  const { items, many } = menuOf(state, dialog);
  if (key === "escape" || key === "q" || (key === "p" && dialog.kind === "stacks") || (key === "o" && dialog.kind === "order")) {
    return only({ ...state, dialog: null, quitAfterSave: false });
  }
  if (many && (key === "u" || key === "U" || key === "ctrl+r")) return press(SETUP_KEYS, state, key) ?? only(state);
  if (dialog.kind === "order" && (key === "J" || key === "shift+down")) return moveSource(state, dialog.cursor, 1);
  if (dialog.kind === "order" && (key === "K" || key === "shift+up")) return moveSource(state, dialog.cursor, -1);
  if (key === "enter" || key === "space" || (many && key === "x")) return items[dialog.cursor]?.run(state) ?? only(state);
  const last = items.length - 1;
  const step = key === "tab" ? 1 : key === "shift+tab" ? -1 : stepOf(key, items.length);
  if (step === null) return only(state);
  // Short lists wrap around; jumps to an end stay there.
  const cursor = Math.abs(step) === 1 ? (dialog.cursor + step + items.length) % items.length : clamp(dialog.cursor + step, last);
  return only({ ...state, dialog: { ...dialog, cursor } });
}

function onPageKey(state: State, dialog: PagerDialog, key: string): Result {
  if (key === "escape" || key === "q" || key === "enter" || key === "?" || key === "c") return only({ ...state, dialog: null });
  const height = pageHeight(panesOf(state, state.size).body);
  const step = stepOf(key === "space" ? "pagedown" : key, height);
  if (step === null) return only(state);
  const last = pageLines(state, dialog, pageWidth(state)).length;
  return only({ ...state, dialog: { ...dialog, top: clamp(dialog.top + step, last) } });
}

type FieldDialog = Extract<Dialog, { kind: "name" | "path" | "form" }>;

function onFieldKey(state: State, dialog: FieldDialog, key: string, text: string): Result {
  if (key === "escape") return only({ ...state, dialog: null, quitAfterSave: false });
  if (key === "enter") return submit(state, dialog);
  if (dialog.kind === "form") return only({ ...state, dialog: { ...dialog, form: editForm(dialog.form, key, text) } });
  const input = editInput(dialog.input, key, text);
  return input ? only({ ...state, dialog: { ...dialog, input, error: null } }) : only(state);
}

function submit(state: State, dialog: FieldDialog): Result {
  switch (dialog.kind) {
    case "form": {
      const result = readForm(dialog.form);
      if ("form" in result) return only({ ...state, dialog: { ...dialog, form: result.form } });
      return saveStep({ ...state, dialog: null }, result.step, dialog.form.replaces);
    }
    case "name": {
      const name = dialog.input.value.trim();
      const checked = validateProfile({ ...state.profile, name });
      const problem = checked.ok ? undefined : checked.errors.find((issue) => issue.path === "name");
      if (problem) return only({ ...state, dialog: { ...dialog, error: problem.message } });
      return edit({ ...state, dialog: null }, name === state.profile.name ? state.profile : { ...state.profile, name }, `Renamed to ${name}`);
    }
    case "path": {
      const path = dialog.input.value.trim();
      if (path === "") return only({ ...state, dialog: { ...dialog, error: "Enter a name" } });
      return write(state, { what: dialog.what, path, profile: state.profile });
    }
  }
}

function onPaste(state: State, text: string): Result {
  const { dialog, search } = state;
  if (dialog?.kind === "form") return only({ ...state, dialog: { ...dialog, form: pasteIntoForm(dialog.form, text) } });
  if (dialog?.kind === "name" || dialog?.kind === "path") return only({ ...state, dialog: { ...dialog, input: insertText(dialog.input, text), error: null } });
  if (search) return only(searchFor(state, insertText(search, text)));
  // Pasted text is never a list of keys to press.
  return dialog ? only(state) : say(state, "Nothing to paste into. Press / to search");
}

