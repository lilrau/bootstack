import {
  CATEGORIES,
  countItems,
  CUSTOM_MANAGERS,
  CATALOG,
  customKey,
  customPackageError,
  DISTROS,
  getStack,
  hasApp,
  notInPlan,
  resolveCustom,
  resolveStep,
  SOURCE_TYPES,
  searchCatalog,
  sourcesFor,
  stepKey,
  type AppDefinition,
  type CustomPackage,
  type DiffItem,
  type Insight,
  type PlanItem,
  type PlanStage,
  type PlanStep,
  type Profile,
  type SourceType,
  type StageTask,
} from "@bootstack/core";
import { plural } from "../output";
import type { ListRow } from "./list";
import { automaticItem, diffOf, itemOf, lastCall, openInsights, planOf, sameMachine, type Found, type State } from "./state";

/** What the lists of the three views are made of. */
export type Row = ListRow &
  (
    | { kind: "heading"; title: string; note: string; cells: readonly SourceType[] }
    /** Something to read where a list has nothing to choose. */
    | { kind: "text"; text: string; /** The whole story, for the details. */ why: string | null; /** Keys that lead somewhere from here. */ next: readonly (readonly [string, string])[] }
    | { kind: "app"; app: AppDefinition; item: PlanItem; chosen: boolean }
    | { kind: "own"; custom: CustomPackage; item: PlanItem }
    /** Offers the words of a search as a package. */
    | { kind: "offer"; name: string }
    | { kind: "insight"; insight: Insight }
    /** Something that came up while opening the setup. */
    | { kind: "notice"; text: string }
    | { kind: "task"; stage: PlanStage; task: StageTask }
    | { kind: "missing-item"; item: PlanItem }
    | { kind: "missing-step"; step: PlanStep }
    | { kind: "diff"; entry: DiffItem }
    | { kind: "step"; step: PlanStep; done: boolean }
    | { kind: "found-app"; id: string; name: string; source: SourceType; packages: readonly string[] }
    | { kind: "found-package"; custom: CustomPackage; source: SourceType }
    | { kind: "found-step"; step: PlanStep }
  );
export type RowOf<Kind extends Row["kind"]> = Extract<Row, { kind: Kind }>;

const heading = (key: string, title: string, note = "", cells: readonly SourceType[] = []): Row => ({
  kind: "heading",
  key: `heading:${key}`,
  selectable: false,
  heading: true,
  title,
  note,
  cells,
});
const remark = (key: string, text: string, next: readonly (readonly [string, string])[] = [], why: string | null = null): Row => ({ kind: "text", key: `text:${key}`, selectable: false, text, why, next });

const FROM_A_STACK = ["p", "start from a stack"] as const;
const FROM_THE_CATALOG = ["1", "choose apps in the catalog"] as const;

export const customSource = (custom: Pick<CustomPackage, "manager">): SourceType =>
  custom.manager === "flatpak" || custom.manager === "aur" || custom.manager === "snap" ? custom.manager : "native";

// ---- Catalog

const OWN_CATEGORY = "own";

function appRow(app: AppDefinition, profile: Profile): RowOf<"app"> & ListRow {
  const key = `app:${app.id}`;
  const chosen = itemOf(profile, key);
  return { kind: "app", key, selectable: true, app, item: chosen ?? automaticItem(app.id, profile), chosen: chosen !== undefined };
}

const ownRow = (custom: CustomPackage, profile: Profile): Row => {
  const key = customKey(custom);
  return { kind: "own", key, selectable: true, custom, item: itemOf(profile, key) ?? resolveCustom(custom, profile.distro) };
};

interface CustomChoice {
  label: string;
  custom: CustomPackage;
}

/** The ways this distro could install a package with this name. */
export function customChoices(name: string, profile: Profile): CustomChoice[] {
  const { manager } = DISTROS[profile.distro];
  const choices = CUSTOM_MANAGERS.flatMap((entry): CustomChoice[] => {
    // The distro's own manager is offered once, by its name, and tied to it: names differ elsewhere.
    if (entry === "native" || customPackageError(entry, name) !== null) return [];
    if (!resolveCustom({ manager: entry, name }, profile.distro).resolution) return [];
    switch (entry) {
      case manager:
        return [{ label: `${manager}, from the ${DISTROS[profile.distro].shortName} repositories`, custom: { manager: entry, name } }];
      case "flatpak":
        return [{ label: "Flathub", custom: { manager: entry, name } }];
      case "aur":
        return [{ label: "AUR", custom: { manager: entry, name } }];
      case "snap":
        return [
          { label: "Snap Store", custom: { manager: entry, name } },
          { label: "Snap Store, without the sandbox (classic)", custom: { manager: entry, name, classic: true } },
        ];
      default:
        return [];
    }
  });
  return choices.filter((choice) => !profile.custom.some((own) => customKey(own) === customKey(choice.custom)));
}

/** Whether the catalog has an app or a package with exactly this name. */
function isKnown(name: string, profile: Profile): boolean {
  const wanted = name.toLowerCase();
  return (
    profile.custom.some((custom) => custom.name === name) ||
    CATALOG.some(
      (app) => app.id === wanted || app.name.toLowerCase() === wanted || sourcesFor(app, profile.distro).some((source) => source.packages.some((entry) => entry.toLowerCase() === wanted)),
    )
  );
}

function searchRows(profile: Profile, query: string, only: ReadonlySet<string> | null): Row[] {
  const name = query.trim();
  const rows: Row[] = [
    ...profile.custom.filter((custom) => custom.name.toLowerCase().includes(name.toLowerCase())).map((custom) => ownRow(custom, profile)),
    ...searchCatalog(query).map((app): Row => appRow(app, profile)),
  ].filter((row) => isListed(row, only));
  if (!isKnown(name, profile) && customChoices(name, profile).length > 0) rows.push({ kind: "offer", key: "offer", selectable: true, name });
  return rows.length > 0 ? rows : [remark("none", `Nothing matches "${name}"`)];
}

const isListed = (row: Row, only: ReadonlySet<string> | null): boolean => only === null || only.has(row.key) || row.kind === "own" || (row.kind === "app" && row.chosen);

function browseRows(profile: Profile, only: ReadonlySet<string> | null): Row[] {
  const rows: Row[] = [];
  for (const category of CATEGORIES) {
    const apps = CATALOG.filter((app) => app.category === category.id).map((app) => appRow(app, profile));
    const listed = apps.filter((row) => isListed(row, only));
    if (listed.length === 0) continue;
    rows.push(heading(category.id, category.name, `${apps.filter((row) => row.chosen).length} of ${apps.length}`), ...listed);
  }
  if (profile.custom.length > 0) {
    rows.push(heading(OWN_CATEGORY, "Your own packages", String(profile.custom.length)), ...profile.custom.map((custom) => ownRow(custom, profile)));
  }
  return rows.length > 0 ? rows : [remark("empty", "Nothing in this setup yet", [["i", "show the whole catalog"], FROM_A_STACK])];
}

const catalogRows = lastCall((profile: Profile, query: string, only: ReadonlySet<string> | null): Row[] =>
  query.trim() === "" ? browseRows(profile, only) : searchRows(profile, query, only),
);

/** One package. Filled when it is in the setup. */
export interface Cell {
  /** "setup" for things that are not packages. Null when this distro has no source for it. */
  source: SourceType | "setup" | null;
  filled: boolean;
}

interface CategoryEntry {
  id: string;
  name: string;
  cells: readonly Cell[];
}

export function appCell(app: AppDefinition, profile: Profile): Cell {
  const { item, chosen } = appRow(app, profile);
  return { source: item.resolution?.source ?? null, filled: chosen };
}

/** The left pane of the catalog. */
export const categoriesOf = lastCall((profile: Profile): CategoryEntry[] => {
  const entries: CategoryEntry[] = CATEGORIES.map((category) => ({
    id: category.id,
    name: category.name,
    cells: CATALOG.filter((app) => app.category === category.id).map((app) => appCell(app, profile)),
  }));
  if (profile.custom.length === 0) return entries;
  return [...entries, { id: OWN_CATEGORY, name: "Your own packages", cells: profile.custom.map((custom) => ({ source: resolveCustom(custom, profile.distro).resolution?.source ?? null, filled: true })) }];
});

export const categoryOfRow = (row: Row | undefined): string | null => (row?.kind === "app" ? row.app.category : row?.kind === "own" ? OWN_CATEGORY : null);

// ---- Plan

const isSource = (id: string): id is SourceType => (SOURCE_TYPES as readonly string[]).includes(id);

/** Items of the plan that a task brings, unlike the ones it only prepares for. */
export const itemsOfTask = (row: { stage: PlanStage; task: StageTask }, profile: Profile): PlanItem[] =>
  isSource(row.stage.id) ? row.task.items.flatMap((key) => itemOf(profile, key) ?? []) : [];

const planRows = lastCall((profile: Profile, dismissed: ReadonlySet<string>, notices: readonly string[]): Row[] => {
  const plan = planOf(profile);
  const rows: Row[] = [];
  const worthALook = [
    ...notices.map((text, index): Row => ({ kind: "notice", key: `notice:${index}`, selectable: true, text })).filter((row) => !dismissed.has(row.key)),
    ...openInsights({ profile, dismissed }).map((insight): Row => ({ kind: "insight", key: `insight:${insight.id}`, selectable: true, insight })),
  ];
  if (worthALook.length > 0) rows.push(heading("insights", "Worth a look", String(worthALook.length)), ...worthALook);
  const missing: Row[] = [
    ...plan.items.filter((item) => !item.resolution).map((item): Row => ({ kind: "missing-item", key: `missing:${item.key}`, selectable: true, item })),
    ...plan.steps.filter((step) => step.status === "unavailable").map((step): Row => ({ kind: "missing-step", key: `missing:${step.key}`, selectable: true, step })),
  ];
  if (plan.counts.ready > 0 || plan.steps.some((step) => step.status === "ready")) {
    plan.stages.forEach((stage, index) => {
      const { id } = stage;
      const items = plan.items.filter((item) => item.resolution?.source === id);
      const cells = isSource(id) ? items.map(() => id) : [];
      const note = isSource(id) ? countItems(items) : id === "setup" ? plural(stage.tasks.length, "step") : "";
      rows.push(heading(`stage:${id}`, `${index + 1}  ${stage.title}`, note, cells));
      for (const task of stage.tasks) rows.push({ kind: "task", key: `task:${id}:${task.id}`, selectable: true, stage, task });
    });
  } else if (missing.length === 0) {
    rows.push(remark("empty", "This setup is empty", [FROM_A_STACK, FROM_THE_CATALOG, ["+", "add a step, like dotfiles or a service"]]));
  }
  if (missing.length > 0) rows.push(heading("missing", `Not available on ${DISTROS[plan.distro].name}`, String(missing.length)), ...missing);
  return rows;
});

// ---- Machine

const diffRow = (entry: DiffItem): Row => ({ kind: "diff", key: entry.item.key, selectable: true, entry });

// What gets added moves to another group. With a key of its own the cursor does not follow it there.
const machineRows = lastCall((profile: Profile, found: Found): Row[] => {
  const plan = planOf(profile);
  const diff = diffOf(profile, found);
  const rows: Row[] = [];
  const group = (id: string, title: string, members: readonly Row[], note = String(members.length)) => {
    if (members.length > 0) rows.push(heading(id, title, note), ...members);
  };
  const items = (status: DiffItem["status"]) => diff.items.filter((entry) => entry.status === status).map(diffRow);

  group("missing", "To install", items("missing"));
  group("elsewhere", "Installed in another way", items("elsewhere"));
  group("unavailable", `Not available on ${DISTROS[plan.distro].name}`, [
    ...items("unavailable"),
    ...diff.steps.filter((entry) => entry.status === "unavailable").map(({ step }): Row => ({ kind: "missing-step", key: step.key, selectable: true, step })),
  ]);
  const steps = diff.steps.filter((entry) => entry.status !== "unavailable");
  group(
    "steps",
    "Steps",
    steps.map(({ step, status }): Row => ({ kind: "step", key: step.key, selectable: true, step, done: status === "present" })),
    `${diff.counts.stepsPresent} of ${steps.length} done`,
  );
  group("present", "Already there", items("present"));

  const extra = notInPlan(plan, found.scan);
  const mine = new Set(profile.steps.map(stepKey));
  group("found-apps", "On this machine, not in this setup", [
    ...extra.matched.map((entry): Row => ({ kind: "found-app", key: `found:${entry.id}`, selectable: true, ...entry })),
    ...found.steps
      .filter((step) => !mine.has(stepKey(step)))
      .map((step): Row => ({ kind: "found-step", key: `found:${stepKey(step)}`, selectable: true, step: resolveStep(step, profile.distro) })),
  ]);
  group(
    "found-packages",
    "Other packages on this machine, not in this setup",
    extra.custom.map((custom): Row => ({ kind: "found-package", key: `found:${customKey(custom)}`, selectable: true, custom, source: customSource(custom) })),
  );
  return rows.length > 0 ? rows : [remark("empty", "Nothing to compare", [FROM_A_STACK, FROM_THE_CATALOG], "This setup is empty, and nothing on this machine is worth adding")];
});

// ---- The list on screen

export function rowsOf(state: State): Row[] {
  switch (state.view) {
    case "catalog":
      return catalogRows(state.profile, state.query, state.only);
    case "plan":
      return planRows(state.profile, state.dismissed, state.notices);
    case "machine": {
      const machine = sameMachine(state);
      if (!machine) return [remark("other", `This setup is for ${DISTROS[state.profile.distro].name}`, state.machine ? [["d", `switch to ${DISTROS[state.machine.distro].name}, to compare it with this machine`]] : [])];
      if (machine.found) return machineRows(state.profile, machine.found);
      return [machine.status === "failed" ? remark("failed", "Could not look at this machine", [["r", "try again"]], machine.error) : remark("wait", "Looking at what is installed")];
    }
  }
}

export const focusedRow = (state: State): Row | undefined => {
  const row = rowsOf(state)[state.lists[state.view].index];
  return row?.selectable ? row : undefined;
};

/** The catalog app under the cursor, whatever view it is in. */
export function focusedApp(row: Row | undefined): string | null {
  switch (row?.kind) {
    case "app":
      return row.app.id;
    case "diff":
      return row.entry.item.kind === "app" ? row.entry.item.id : null;
    case "missing-item":
      return row.item.kind === "app" ? row.item.id : null;
    case "found-app":
      return row.id;
    default:
      return null;
  }
}

/** Key of the plan item or step under the cursor, to find what is known about it. */
export function focusedKey(row: Row | undefined): string | null {
  switch (row?.kind) {
    case "app":
    case "own":
    case "diff":
    case "step":
      return row.key;
    case "missing-item":
      return row.item.key;
    case "missing-step":
      return row.step.key;
    case "task":
      return row.stage.id === "setup" ? row.task.id : null;
    default:
      return null;
  }
}

/** Stacks of the setup that would bring an app, also when it was left out. */
export const stacksWith = (profile: Profile, id: string): string[] => profile.stacks.filter((stack) => getStack(stack)?.apps.includes(id));
export const isLeftOut = (profile: Profile, id: string): boolean => !hasApp(profile, id) && stacksWith(profile, id).length > 0;
