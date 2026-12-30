import {
  AUR_HELPERS,
  completePath,
  countItems,
  createBundle,
  DISTROS,
  folderName,
  generateReadme,
  generateScript,
  getApp,
  getStack,
  previewStack,
  scriptFilename,
  serializeProfile,
  SETUP_FILENAME,
  packageText,
  sourceName,
  SOURCE_TYPES,
  sourcesFor,
  STACKS,
  STEP_TYPES,
  withoutCommands,
  type BundleFile,
  type DistroId,
  type Preferences,
  type Profile,
  type SourceType,
  type StepType,
} from "@bootstack/core";
import { pendingItems, pendingSteps, presentItems } from "../diff-view";
import { EXIT, plural } from "../output";
import { addOwn, chooseSource, edit, fix, moveToDistro, say, toggleStack } from "./edits";
import { FORM_TITLES, openForm } from "./form";
import { textInput } from "./input";
import { appCell, customChoices, type Cell } from "./rows";
import {
  automaticItem,
  coverageOf,
  diffOf,
  diffOfItem,
  isDirty,
  itemOf,
  lastCall,
  nameOfApp,
  only,
  openInsights,
  perObject,
  planOf,
  sameMachine,
  sourcesOn,
  withEffect,
  type MenuDialog,
  type Result,
  type State,
  type WriteKind,
  type WriteRequest,
} from "./state";

export interface MenuItem {
  label: string;
  /** Checkbox or source in front of the label. */
  cell?: Cell;
  /** One per package it stands for, either in the setup or not. */
  cells?: readonly Cell[];
  /** Where each of its packages would come from. */
  sources?: readonly (SourceType | null)[];
  note?: string;
  /** Shown below the list while the cursor is on it. */
  detail?: string;
  run: (state: State) => Result;
}

export interface Menu {
  title: string;
  intro: readonly string[];
  items: readonly MenuItem[];
  /** What Enter does, for the footer. */
  verb: string;
  /** Stays open, so several can be chosen. */
  many?: boolean;
}

/** Closes the menu and then does something. */
const then =
  (run: (state: State) => Result) =>
  (state: State): Result =>
    run({ ...state, dialog: null });

// ---- Files

const filesFor = ({ what, path, profile }: WriteRequest, webUrl: string): BundleFile[] => {
  switch (what) {
    case "setup":
      return [{ path, content: serializeProfile(profile), executable: false }];
    case "script":
      return [{ path, content: generateScript(planOf(profile)), executable: true }];
    case "readme":
      return [{ path, content: generateReadme(profile, webUrl), executable: false }];
    case "bundle":
      return createBundle(profile, webUrl).map((file) => ({ ...file, path: `${path.replace(/\/+$/, "")}/${file.path}` }));
  }
};

/** Without `replace`, only the file of this setup is written over, and only while nobody else changed it. */
export const write = (state: State, request: WriteRequest, replace = false): Result =>
  withEffect(state, { type: "write", request, files: filesFor(request, state.webUrl), replace });

export const setupPath = ({ path, apart }: State): string => path ?? apart?.path ?? SETUP_FILENAME;

function defaultPath(state: State, what: WriteKind): string {
  switch (what) {
    case "setup":
      return setupPath(state);
    case "script":
      return scriptFilename(planOf(state.profile));
    case "readme":
      return "README.md";
    case "bundle":
      return folderName(state.profile.name, "setup");
  }
}

export const askPath = (state: State, what: WriteKind, path = defaultPath(state, what)): Result => only({ ...state, dialog: { kind: "path", what, input: textInput(path), error: null } });

export const PATH_TITLES: Record<WriteKind, string> = {
  setup: "Save the setup",
  script: "Export the install script",
  readme: "Export the README",
  bundle: "Export a folder",
};

// ---- The order of sources

function setSources(state: State, sources: readonly SourceType[], label: string): Result {
  const { preferences } = state.profile;
  return edit(state, { ...state.profile, preferences: { ...preferences, sources: [...sources] } }, label);
}

const allSources = ({ sources }: Preferences): SourceType[] => [...sources, ...SOURCE_TYPES.filter((source) => !sources.includes(source))];

function switchSource(state: State, source: SourceType): Result {
  const { preferences, distro } = state.profile;
  const { sources } = preferences;
  if (sources.length === 1 && sources[0] === source) return say(state, "At least one source has to stay on", "error");
  const on = !sources.includes(source);
  const next = on ? [...sources, source] : sources.filter((other) => other !== source);
  // The source changes its place, and the same key again has to mean the same source.
  const cursor = allSources({ ...preferences, sources: next }).indexOf(source);
  return setSources({ ...state, dialog: { kind: "order", cursor } }, next, on ? `Turned on ${sourceName(source, distro)}, as the last choice` : `Turned off ${sourceName(source, distro)}`);
}

/** Moves the source under the cursor up or down, and the cursor with it. */
export function moveSource(state: State, cursor: number, step: 1 | -1): Result {
  const { preferences, distro } = state.profile;
  const { sources } = preferences;
  const source = sources[cursor];
  const other = sources[cursor + step];
  if (source === undefined || other === undefined) return only(state);
  const next = [...sources];
  [next[cursor], next[cursor + step]] = [other, source];
  const label = next[0] === sources[0] ? `Moved ${sourceName(source, distro)} ${step === 1 ? "down" : "up"}` : `${sourceName(next[0] ?? source, distro)} comes first now`;
  return setSources({ ...state, dialog: { kind: "order", cursor: cursor + step } }, next, label);
}

// ---- Menus

// Kept, because these two look at every app and are read several times per key.
const stacksMenu = perObject((profile: Profile): Menu => ({
  title: "Stacks",
  intro: ["Combine as many as you like. Apps they share are installed once."],
  verb: "add or remove",
  many: true,
  items: STACKS.map((stack) => {
    const inside = profile.stacks.includes(stack.id);
    const { added, shared } = previewStack(profile, stack.id);
    const cells = stack.apps.flatMap((id) => {
      const app = getApp(id);
      return app ? [appCell(app, profile)] : [];
    });
    const news = `+${added.length} new${shared.length > 0 ? `, ${shared.length} shared` : ""}`;
    return {
      label: stack.name,
      cell: { source: "setup", filled: inside },
      cells: [...cells].sort((a, b) => Number(b.filled) - Number(a.filled)),
      note: inside ? `${plural(shared.length, "app")}${added.length > 0 ? `, ${added.length} left out` : ""}` : news,
      detail: `${stack.description}. ${(added.length > 0 && !inside ? added : stack.apps).map(nameOfApp).join(", ")}`,
      run: (state) => toggleStack(state, stack.id),
    };
  }),
}));

const distroMenu = lastCall((profile: Profile, here: DistroId | undefined): Menu => ({
  title: "Distro",
  intro: ["Everything in the setup stays. The cells show where each distro gets it from."],
  verb: "switch",
  items: coverageOf(profile).map(({ distro, ready, total, missing }) => ({
    label: DISTROS[distro].name,
    cell: { source: "setup", filled: distro === profile.distro },
    sources: sourcesOn(profile, distro),
    note: total > 0 ? `${ready} of ${total}` : "",
    detail: `${here === distro ? "This machine. " : ""}${missing.length > 0 ? `Without ${missing.join(", ")}` : `Also for ${DISTROS[distro].derivativesLabel}`}`,
    run: then((state) => moveToDistro(state, distro)),
  })),
}));

function sourceMenu(state: State, id: string): Menu {
  const { profile } = state;
  const app = getApp(id);
  const pin = profile.apps.find((entry) => entry.id === id)?.source;
  const automatic = app ? automaticItem(id, profile) : undefined;
  const here = itemOf(profile, `app:${id}`) ?? automatic;
  const diff = here ? diffOfItem(state, here) : null;
  const installed = diff?.status === "present" ? here?.resolution?.source : diff?.source;
  const chosen = itemOf(profile, `app:${id}`) !== undefined;
  return {
    title: `Where ${nameOfApp(id)} comes from`,
    intro: [],
    verb: "use it",
    items: [
      {
        label: "Automatic",
        cell: { source: automatic?.resolution?.source ?? null, filled: chosen && pin === undefined },
        note: automatic?.resolution ? sourceName(automatic.resolution.source, profile.distro) : "nothing available",
        ...(automatic ? { detail: automatic.reason.text } : {}),
        run: then((current) => chooseSource(current, id, null)),
      },
      ...(app ? sourcesFor(app, profile.distro) : []).map((source) => ({
        label: sourceName(source.type, profile.distro),
        cell: { source: source.type, filled: chosen && pin === source.type },
        note: `${packageText(source)}${installed === source.type ? ", installed here" : ""}`,
        detail: source.caveat ?? "No known drawbacks",
        run: then((current) => chooseSource(current, id, source.type)),
      })),
    ],
  };
}

function fixesMenu(state: State, id: string): Menu {
  const insight = openInsights(state).find((entry) => entry.id === id);
  return {
    title: insight?.title ?? "Nothing to fix",
    intro: insight ? [insight.why] : [],
    verb: "do this",
    items: (insight?.fixes ?? []).map((choice) => ({ label: choice.label, run: then((current) => fix(current, choice)) })),
  };
}

function customMenu({ profile }: State, name: string): Menu {
  return {
    title: `Add ${name}`,
    intro: ["It is not in the catalog, so nobody checked the name. Where does it come from?"],
    verb: "add",
    items: customChoices(name, profile).map(({ label, custom }) => ({ label, run: then((state) => addOwn({ ...state, query: "", search: null }, custom)) })),
  };
}

const STEP_HELP: Record<StepType, string> = {
  group: "Use Docker, libvirt or serial ports without sudo",
  service: "Turn on a service now and at every boot",
  shell: "Open zsh, fish or another shell by default",
  dotfiles: "Clone your repository and put the files in place",
  command: "Anything else. Kept in files only, never in share links",
};

const stepMenu = (): Menu => ({
  title: "Add a step",
  intro: ["Steps run after the packages, in this order."],
  verb: "fill it in",
  items: STEP_TYPES.map((type) => ({
    label: FORM_TITLES[type],
    note: STEP_HELP[type],
    run: (state) => only({ ...state, dialog: { kind: "form", form: openForm(type) } }),
  })),
});

function exportMenu(state: State): Menu {
  const plan = planOf(state.profile);
  const entry = (label: string, note: string, what: WriteKind): MenuItem => ({ label, note, run: (current) => askPath(current, what) });
  return {
    title: "Export",
    intro: [],
    verb: "choose a name",
    items: [
      entry("Setup", "the file BootStack opens, as JSON", "setup"),
      entry("Install script", `for ${DISTROS[plan.distro].name}, runs without BootStack`, "script"),
      entry("README", "what is inside and how to restore it", "readme"),
      entry("Folder", "all three, ready for a Git repository", "bundle"),
    ],
  };
}

function applyMenu(state: State): Menu {
  const plan = planOf(state.profile);
  const found = sameMachine(state)?.found;
  const diff = found ? diffOf(state.profile, found) : null;
  const items = diff ? pendingItems(diff).map(({ item }) => item) : plan.items.filter((item) => item.resolution);
  const steps = diff ? pendingSteps(diff).length : plan.steps.filter((step) => step.status === "ready").length;
  const there = diff ? presentItems(diff).map(({ item }) => item) : [];
  const intro = [
    `${countItems(items)} to install${there.length > 0 ? `, ${countItems(there)} already there` : ""}${steps > 0 ? `, then ${plural(steps, "step")}` : ""}.`,
    ...(DISTROS[plan.distro].manager === "pacman" ? ["Arch does not support partial upgrades, so the whole system is upgraded first."] : []),
    ...(plan.counts.unavailable > 0 ? [`${countItems(plan.items.filter((item) => !item.resolution))} not available here, and left out.`] : []),
    "The script shows its plan and asks once more before it changes anything.",
  ];
  const run = (dryRun: boolean) => then((current) => withEffect(current, { type: "apply", plan: planOf(current.profile), dryRun }));
  return {
    title: "Apply to this machine",
    intro,
    verb: "start",
    items: [
      { label: "Dry run", note: "show every command, change nothing", run: run(true) },
      { label: "Install", note: "run it for real", run: run(false) },
    ],
  };
}

const quitMenu = (): Menu => ({
  title: "Quit with unsaved changes?",
  intro: [],
  verb: "choose",
  items: [
    { label: "Save and quit", run: then((state) => (state.path === null ? askPath({ ...state, quitAfterSave: true }, "setup") : write({ ...state, quitAfterSave: true }, { what: "setup", path: state.path, profile: state.profile }))) },
    { label: "Quit without saving", run: (state) => withEffect(state, { type: "exit", code: EXIT.ok }) },
    { label: "Stay", run: then(only) },
  ],
});

function replaceMenu(state: State, { request, existing, bases }: Extract<MenuDialog, { kind: "replace" }>): Menu {
  const one = existing.length === 1;
  // The file of this setup only comes up here when it is not how the app left it.
  const changed = request.what === "setup" && request.path === state.path;
  return {
    title: changed ? `${request.path} changed on disk since you opened it` : one ? `${existing[0] ?? request.path} already exists` : `${existing.length} of these files already exist`,
    intro: [
      ...(changed ? ["Replacing it loses what was changed there."] : one ? [] : [existing.join(", ")]),
      ...(bases.length > 0 ? [`The setup there builds on ${bases.join(", ")}. This one has everything in it, so later changes to those would not reach it.`] : []),
    ],
    verb: "choose",
    items: [
      { label: "Choose another name", run: (state) => askPath(state, request.what, request.what === "setup" && bases.length > 0 ? completePath(request.path) : request.path) },
      { label: one ? "Replace it" : "Replace them", run: then((state) => write(state, request, true)) },
    ],
  };
}

function orderMenu({ profile }: State): Menu {
  const { preferences } = profile;
  const plan = planOf(profile);
  const helper = (AUR_HELPERS.indexOf(preferences.aurHelper) + 1) % AUR_HELPERS.length;
  return {
    title: "Order of sources",
    intro: ["The first one that has an app wins, unless it has a known drawback there."],
    verb: "turn on or off",
    many: true,
    items: [
      ...allSources(preferences).map((source) => ({
        label: sourceName(source, profile.distro),
        cell: { source, filled: preferences.sources.includes(source) },
        note: preferences.sources.includes(source) ? (plan.counts[source] > 0 ? countItems(plan.items.filter((item) => item.resolution?.source === source)) : "") : "off",
        run: (state: State) => switchSource(state, source),
      })),
      ...(DISTROS[profile.distro].manager === "pacman"
        ? [
            {
              label: "AUR helper",
              note: preferences.aurHelper === "auto" ? "the one you have, or yay" : preferences.aurHelper,
              detail: "Builds the packages from the AUR. Installed first when it is missing",
              run: (state: State) => {
                const aurHelper = AUR_HELPERS[helper] ?? "auto";
                return edit(state, { ...state.profile, preferences: { ...state.profile.preferences, aurHelper } }, `AUR helper: ${aurHelper}`);
              },
            },
          ]
        : []),
    ],
  };
}

export function menuOf(state: State, dialog: MenuDialog): Menu {
  switch (dialog.kind) {
    case "stacks":
      return stacksMenu(state.profile);
    case "distro":
      return distroMenu(state.profile, state.machine?.distro);
    case "source":
      return sourceMenu(state, dialog.app);
    case "fixes":
      return fixesMenu(state, dialog.insight);
    case "custom":
      return customMenu(state, dialog.name);
    case "step-type":
      return stepMenu();
    case "export":
      return exportMenu(state);
    case "apply":
      return applyMenu(state);
    case "quit":
      return quitMenu();
    case "replace":
      return replaceMenu(state, dialog);
    case "order":
      return orderMenu(state);
  }
}

/** Opens a menu with the cursor on what is chosen now. */
export function openMenu(state: State, dialog: MenuDialog): Result {
  const { items, many } = menuOf(state, dialog);
  const current = many ? -1 : items.findIndex((item) => item.cell?.filled);
  return only({ ...state, dialog: { ...dialog, cursor: current === -1 ? dialog.cursor : current } });
}

export function askQuit(state: State): Result {
  // Ctrl+C in the middle of "Save and quit" takes that back.
  return isDirty(state) ? openMenu({ ...state, quitAfterSave: false }, { kind: "quit", cursor: 0 }) : withEffect(state, { type: "exit", code: EXIT.ok });
}

/** What a share link leaves out. */
export const leftOutOfLink = (state: State): string | null => withoutCommands(state.profile).removed;
export const stackNames = (ids: readonly string[]): string => ids.map((id) => getStack(id)?.name ?? id).join(", ");
