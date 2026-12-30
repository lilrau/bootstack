import { buildShareUrl, DISTROS, getApp, hasApp, stepKey, type Step } from "@bootstack/core";
import { commandsPosition } from "./commands";
import { addAllFound, addFound, fix, redo, removeFocused, say, toggle, undo } from "./edits";
import { openForm } from "./form";
import { textInput } from "./input";
import { jumpList, type ListState } from "./list";
import { askPath, askQuit, openMenu, stackNames } from "./menus";
import { categoriesOf, categoryOfRow, focusedApp, focusedKey, focusedRow, rowsOf, stacksWith } from "./rows";
import { only, openInsights, sameMachine, VIEWS, withEffect, type Result, type State, type View } from "./state";

/**
 * Every key of the app, once. The same table answers keys, fills the footer and
 * writes the help, so the three can never disagree.
 */
export interface Binding {
  keys: readonly string[];
  /** As written in the footer and the help. */
  shown: string;
  help: string;
  /** Short name for the footer, or null when it does nothing right now. */
  hint?: (state: State) => string | null;
  run: (state: State) => Result;
}

const always = (text: string) => () => text;

const UNSUPPORTED = "BootStack does not support this system, so it can only plan and export";

/** Why a setup cannot be compared or applied here, with the way out when there is one. */
const notForHere = ({ profile, machine }: State): string =>
  machine ? `This setup is for ${DISTROS[profile.distro].shortName}. To use it here, press d and choose ${DISTROS[machine.distro].shortName}` : UNSUPPORTED;

// ---- Moving between views and panes

function goTo(state: State, view: View): Result {
  if (view === "machine" && !state.machine) return say(state, UNSUPPORTED);
  return only({ ...state, view, detailTop: 0 });
}

function cycle(state: State, step: number): Result {
  const views = VIEWS.filter((view) => view !== "machine" || state.machine);
  return goTo(state, views[(views.indexOf(state.view) + step + views.length) % views.length] ?? "catalog");
}

const withList = (state: State, list: ListState): State => ({ ...state, lists: { ...state.lists, [state.view]: list }, detailTop: 0 });

/** Moves to the first app of another category. */
export function moveCategory(state: State, step: number): Result {
  if (state.query !== "") return only(state);
  const rows = rowsOf(state);
  const present = categoriesOf(state.profile).filter((entry) => rows.some((row) => categoryOfRow(row) === entry.id));
  const current = present.findIndex((entry) => entry.id === categoryOfRow(rows[state.lists.catalog.index]));
  const target = present[Math.max(0, Math.min(present.length - 1, current + step))];
  if (!target) return only(state);
  return only(withList(state, jumpList(state.lists.catalog, rows, rows.findIndex((row) => categoryOfRow(row) === target.id))));
}

const openSearch = (state: State): Result => only({ ...state, view: "catalog", pane: "apps", search: textInput(state.query) });

/** Leaves the search and the filter, one at a time. */
function clear(state: State): Result {
  if (state.query !== "") return only({ ...state, query: "", search: null });
  if (state.only !== null) return only({ ...state, only: null });
  return only({ ...state, pane: "apps" });
}

function showOnlySetup(state: State): Result {
  if (state.only !== null) return only({ ...state, only: null });
  const rows = rowsOf({ ...state, query: "" });
  // A snapshot, so an app that is switched off stays in reach.
  const inside = new Set(rows.filter((row) => row.kind === "own" || (row.kind === "app" && row.chosen)).map((row) => row.key));
  if (inside.size === 0) return say(state, "Nothing in this setup yet");
  return only({ ...state, only: inside, query: "", pane: "apps" });
}

// ---- What the row under the cursor offers

const insightAt = (state: State) => {
  const row = focusedRow(state);
  if (row?.kind === "insight") return row.insight;
  const key = focusedKey(row);
  const about = key === null ? [] : openInsights(state).filter((insight) => insight.items.includes(key));
  return about.find((insight) => insight.fixes.length > 0) ?? about[0];
};

function openFixes(state: State): Result {
  const insight = insightAt(state);
  if (!insight || insight.fixes.length === 0) return say(state, insight ? "Only good to know, there is nothing to change" : "Nothing to fix here");
  const [first, second] = insight.fixes;
  // With one way out there is nothing to choose, and undo is one key away.
  if (first && !second) return fix(state, first);
  return openMenu(state, { kind: "fixes", insight: insight.id, cursor: 0 });
}

const hasFix = (state: State) => (insightAt(state)?.fixes.length ? "fix" : null);

function openSource(state: State): Result {
  const app = focusedApp(focusedRow(state));
  if (app === null || !getApp(app)) return say(state, "Only apps from the catalog have a choice of sources");
  return openMenu(state, { kind: "source", app, cursor: 0 });
}
const hasSource = (state: State) => {
  const app = focusedApp(focusedRow(state));
  return app !== null && getApp(app) ? "source" : null;
};

function toggleFocused(state: State): Result {
  if (state.view === "catalog" && state.pane === "categories") return only({ ...state, pane: "apps" });
  const row = focusedRow(state);
  switch (row?.kind) {
    case "app": {
      const result = toggle(state, row.app.id);
      const stacks = stacksWith(state.profile, row.app.id);
      if (!row.chosen || stacks.length === 0) return result;
      return only({ ...result.state, message: { kind: "done", text: `Left ${row.app.name} out of ${stackNames(stacks)}, u to undo` } });
    }
    case "offer":
      return openMenu(state, { kind: "custom", name: row.name, cursor: 0 });
    case "found-app":
    case "found-package":
    case "found-step":
      return addFound(state);
    default:
      return removeFocused(state);
  }
}

const toggleHint = (state: State): string | null => {
  if (state.view === "catalog" && state.pane === "categories") return "open";
  const row = focusedRow(state);
  switch (row?.kind) {
    case "app":
      return hasApp(state.profile, row.app.id) ? "remove" : "add";
    case "offer":
    case "found-app":
    case "found-package":
    case "found-step":
      return "add";
    case undefined:
    case "heading":
    case "text":
      return null;
    default:
      return "remove";
  }
};

/** The step under the cursor, as written in the setup. */
const editable = (state: State): Step | undefined => {
  const key = focusedKey(focusedRow(state));
  return state.profile.steps.find((step) => stepKey(step) === key);
};

/** Enter in the plan opens what the row is about: a fix, the form of a step, or the commands. */
function openTask(state: State): Result {
  const row = focusedRow(state);
  if (row?.kind === "insight") return openFixes(state);
  const step = editable(state);
  if (step) return only({ ...state, dialog: { kind: "form", form: openForm(step.type, step) } });
  if (row?.kind === "missing-item") return openSource(state);
  return showCommands(state);
}
const openHint = (state: State): string | null => {
  const row = focusedRow(state);
  if (!row) return null;
  if (row.kind === "insight") return hasFix(state) && (row.insight.fixes.length > 1 ? "see the fixes" : "fix");
  if (row.kind === "missing-item") return "source";
  return editable(state) ? "edit" : null;
};

const removeHint = (state: State): string | null => {
  const kind = focusedRow(state)?.kind;
  if (kind === "insight" || kind === "notice") return "hide";
  return editable(state) || kind === "missing-item" ? "remove" : null;
};

const hasTasks = (state: State): boolean => rowsOf({ ...state, view: "plan" }).some((row) => row.kind === "task");

const showCommands = (state: State): Result => {
  if (!hasTasks(state)) return say(state, "This setup is empty, so there are no commands");
  const row = focusedRow(state);
  return only({ ...state, dialog: { kind: "commands", top: commandsPosition(state, row?.kind === "task" ? row.key : null) } });
};

// ---- Actions on the whole setup

function apply(state: State): Result {
  if (!sameMachine(state)) return say(state, notForHere(state));
  if (!hasTasks(state)) return say(state, "This setup is empty, so there is nothing to apply");
  return openMenu(state, { kind: "apply", cursor: 0 });
}

function share(state: State): Result {
  return { state: { ...state, dialog: { kind: "link", top: 0 } }, effects: [{ type: "copy", text: buildShareUrl(state.profile, state.webUrl) }] };
}

function look(state: State): Result {
  const machine = sameMachine(state);
  if (!machine) return say(state, notForHere(state));
  if (machine.status === "looking") return only(state);
  return withEffect({ ...state, machine: { ...machine, status: "looking" } }, { type: "look", profile: state.profile, distro: machine.distro, known: null });
}

export const CATALOG_KEYS: readonly Binding[] = [
  { keys: ["space", "x", "enter"], shown: "space", help: "Add or remove the app", hint: toggleHint, run: toggleFocused },
  { keys: ["s"], shown: "s", help: "Choose where the app comes from", hint: (state) => (state.pane === "apps" ? hasSource(state) : null), run: openSource },
  { keys: ["escape"], shown: "esc", help: "Clear the search or the filter", hint: (state) => (state.query !== "" || state.only !== null ? "clear" : null), run: clear },
  { keys: ["f"], shown: "f", help: "Fix what is wrong with the app", hint: hasFix, run: openFixes },
  { keys: ["left", "h"], shown: "h", help: "Go to the categories", run: (state) => only({ ...state, pane: "categories" }) },
  { keys: ["right", "l"], shown: "l", help: "Go to the apps", run: (state) => only({ ...state, pane: "apps" }) },
  { keys: ["["], shown: "[", help: "Previous category", run: (state) => moveCategory(state, -1) },
  { keys: ["]"], shown: "]", help: "Next category", run: (state) => moveCategory(state, 1) },
  { keys: ["i"], shown: "i", help: "Show only what is in the setup", hint: (state) => (state.query === "" && state.only === null ? "in setup" : null), run: showOnlySetup },
  { keys: ["-", "delete"], shown: "-", help: "Remove the app", run: removeFocused },
];

export const PLAN_KEYS: readonly Binding[] = [
  { keys: ["enter"], shown: "enter", help: "Edit, fix or see the commands", hint: openHint, run: openTask },
  { keys: ["c", "space"], shown: "c", help: "See every command", hint: (state) => (hasTasks(state) ? "all commands" : null), run: showCommands },
  { keys: ["+", "=", "insert"], shown: "+", help: "Add a step after the packages", hint: always("step"), run: (state) => openMenu(state, { kind: "step-type", cursor: 0 }) },
  { keys: ["-", "x", "delete"], shown: "-", help: "Remove, or hide a suggestion", hint: removeHint, run: removeFocused },
  { keys: ["f"], shown: "f", help: "Fix what the row is about", hint: (state) => (focusedRow(state)?.kind === "insight" ? null : hasFix(state)), run: openFixes },
  { keys: ["s"], shown: "s", help: "Choose another source", run: openSource },
];

export const MACHINE_KEYS: readonly Binding[] = [
  { keys: ["space", "x", "enter"], shown: "space", help: "Add to the setup, or remove", hint: toggleHint, run: toggleFocused },
  { keys: ["A"], shown: "A", help: "Add the whole group", hint: (state) => (focusedRow(state)?.kind.startsWith("found-") ? "add all" : null), run: addAllFound },
  { keys: ["s"], shown: "s", help: "Choose where the app comes from", hint: (state) => (focusedRow(state)?.kind === "found-app" ? null : hasSource(state)), run: openSource },
  { keys: ["f"], shown: "f", help: "Fix what is wrong with the app or step", hint: hasFix, run: openFixes },
  { keys: ["r"], shown: "r", help: "Look at the machine again", hint: (state) => (sameMachine(state) ? "refresh" : null), run: look },
  { keys: ["-", "delete"], shown: "-", help: "Remove from the setup", run: removeFocused },
];

export const SETUP_KEYS: readonly Binding[] = [
  { keys: ["/"], shown: "/", help: "Search the whole catalog", hint: always("search"), run: openSearch },
  { keys: ["p"], shown: "p", help: "Combine stacks", hint: always("stacks"), run: (state) => openMenu(state, { kind: "stacks", cursor: 0 }) },
  { keys: ["d"], shown: "d", help: "Switch to another distro", hint: always("distro"), run: (state) => openMenu(state, { kind: "distro", cursor: 0 }) },
  { keys: ["a"], shown: "a", help: "Apply here, or try a dry run", hint: (state) => (sameMachine(state) && hasTasks(state) ? "apply" : null), run: apply },
  { keys: ["w"], shown: "w", help: "Save", hint: always("save"), run: (state) => askPath(state, "setup") },
  { keys: ["e"], shown: "e", help: "Export the script or a README", hint: always("export"), run: (state) => openMenu(state, { kind: "export", cursor: 0 }) },
  { keys: ["y"], shown: "y", help: "Copy a share link", hint: always("link"), run: share },
  { keys: ["n"], shown: "n", help: "Rename the setup", hint: always("rename"), run: (state) => only({ ...state, dialog: { kind: "name", input: textInput(state.profile.name), error: null } }) },
  { keys: ["o"], shown: "o", help: "Order the sources, or drop some", hint: always("order"), run: (state) => openMenu(state, { kind: "order", cursor: 0 }) },
  { keys: ["u"], shown: "u", help: "Undo", run: undo },
  { keys: ["U", "ctrl+r"], shown: "U", help: "Redo", run: redo },
];

export const APP_KEYS: readonly Binding[] = [
  { keys: ["1"], shown: "1", help: "Catalog", run: (state) => goTo(state, "catalog") },
  { keys: ["2"], shown: "2", help: "Plan", run: (state) => goTo(state, "plan") },
  { keys: ["3"], shown: "3", help: "Machine", run: (state) => goTo(state, "machine") },
  { keys: ["tab"], shown: "tab", help: "Next view", run: (state) => cycle(state, 1) },
  { keys: ["shift+tab"], shown: "shift+tab", help: "Previous view", run: (state) => cycle(state, -1) },
  { keys: ["?", "f1"], shown: "?", help: "This page", hint: always("help"), run: (state) => only({ ...state, dialog: { kind: "help", top: 0 } }) },
  { keys: ["q"], shown: "q", help: "Quit", hint: always("quit"), run: askQuit },
  { keys: ["ctrl+z"], shown: "ctrl+z", help: "Back to the shell. fg returns", run: (state) => withEffect(state, { type: "suspend" }) },
  { keys: ["ctrl+l"], shown: "ctrl+l", help: "Draw the screen again", run: (state) => withEffect(state, { type: "redraw" }) },
];

export const VIEW_KEYS: Record<View, readonly Binding[]> = { catalog: CATALOG_KEYS, plan: PLAN_KEYS, machine: MACHINE_KEYS };
