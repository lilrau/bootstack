import {
  analyze,
  CATALOG,
  comparePlan,
  coverage,
  createPlan,
  effectiveApps,
  getApp,
  packagesToCheck,
  resolveApp,
  resolveCustom,
  sameSetup,
  SOURCE_TYPES,
  type BundleFile,
  type Coverage,
  type DiffItem,
  type DistroId,
  type Insight,
  type MachineState,
  type Plan,
  type PlanDiff,
  type PlanItem,
  type Preferences,
  type Profile,
  type ScanResult,
  type SourceType,
  type Step,
} from "@bootstack/core";
import type { ScriptRun } from "../run-script";
import type { StepForm } from "./form";
import type { TextInput } from "./input";
import type { Input } from "./keys";
import { LIST_START, type ListState } from "./list";

export const VIEWS = ["catalog", "plan", "machine"] as const;
export type View = (typeof VIEWS)[number];

export interface Edit {
  profile: Profile;
  /** What the edit that replaced this profile did, like "Added Docker from Arch". */
  label: string;
}

export interface Message {
  kind: "done" | "info" | "error";
  text: string;
}

/** What was found on this machine. */
export interface Found {
  machine: MachineState;
  scan: ScanResult;
  /** Login shell, services and groups that somebody chose here. */
  steps: readonly Step[];
  /** Queries that failed. */
  warnings: readonly string[];
  /** Package names and steps the machine was asked about. */
  asked: ReadonlySet<string>;
}

export interface Machine {
  distro: DistroId;
  status: "looking" | "ready" | "failed";
  found: Found | null;
  error: string | null;
}

export type WriteKind = "setup" | "script" | "readme" | "bundle";
export interface WriteRequest {
  what: WriteKind;
  /** A folder for a bundle, a file for everything else. */
  path: string;
  profile: Profile;
}

/** Everything that opens on top of a view. */
export type Dialog =
  | { kind: "stacks" | "distro" | "step-type" | "export" | "apply" | "quit" | "order"; cursor: number }
  | { kind: "source"; app: string; cursor: number }
  | { kind: "fixes"; insight: string; cursor: number }
  | { kind: "custom"; name: string; cursor: number }
  | { kind: "replace"; request: WriteRequest; existing: readonly string[]; bases: readonly string[]; cursor: number }
  | { kind: "name"; input: TextInput; error: string | null }
  | { kind: "path"; what: WriteKind; input: TextInput; error: string | null }
  | { kind: "form"; form: StepForm }
  | { kind: "help" | "commands" | "link"; top: number };
export type MenuDialog = Extract<Dialog, { cursor: number }>;
export type PagerDialog = Extract<Dialog, { top: number }>;

/** For a setup whose own file cannot be written over: where it goes instead, and why. */
export interface SaveApart {
  path: string;
  why: string;
}

export interface State {
  profile: Profile;
  /** As it is on disk, or as it was opened. */
  saved: Profile;
  path: string | null;
  apart: SaveApart | null;
  past: readonly Edit[];
  future: readonly Edit[];
  size: { columns: number; rows: number };
  view: View;
  lists: Record<View, ListState>;
  /** Which pane of the catalog the arrow keys move in. */
  pane: "categories" | "apps";
  query: string;
  /** The search field while it takes keys. */
  search: TextInput | null;
  /** Shows only these rows of the catalog, plus whatever is in the setup. */
  only: ReadonlySet<string> | null;
  /** What came up while opening the setup, like a command that was left out. */
  notices: readonly string[];
  dismissed: ReadonlySet<string>;
  /** First visible line of the details. */
  detailTop: number;
  /** The one this runs on, whatever the setup is for. Null when BootStack does not support it. */
  machine: Machine | null;
  dialog: Dialog | null;
  message: Message | null;
  webUrl: string;
  quitAfterSave: boolean;
}

export type Event =
  | Input
  | { type: "resize"; columns: number; rows: number }
  | { type: "found"; found: Found }
  | { type: "not-found"; error: string }
  | { type: "written"; request: WriteRequest }
  /** Nothing was written, because these files exist. `bases` is what a setup among them builds on. */
  | { type: "exists"; request: WriteRequest; existing: readonly string[]; bases?: readonly string[] }
  | { type: "not-written"; request: WriteRequest; error: string }
  | { type: "applied"; dryRun: boolean; run: ScriptRun }
  | { type: "not-applied"; error: string };

export type Effect =
  | { type: "exit"; code: number }
  | { type: "suspend" }
  | { type: "redraw" }
  | { type: "look"; profile: Profile; distro: DistroId; known: Found | null }
  | { type: "write"; request: WriteRequest; files: readonly BundleFile[]; replace: boolean }
  | { type: "copy"; text: string }
  | { type: "apply"; plan: Plan; dryRun: boolean };

export interface Result {
  state: State;
  effects: readonly Effect[];
}
export const only = (state: State): Result => ({ state, effects: [] });
export const withEffect = (state: State, ...effects: Effect[]): Result => ({ state, effects });

export interface Start {
  profile: Profile;
  path: string | null;
  apart?: SaveApart;
  machine: DistroId | null;
  notices?: readonly string[];
  webUrl: string;
  size: State["size"];
}

/** The plan keeps them all. This is what nobody can miss, and it goes away with the first key. */
function openingMessage([first, ...others]: readonly string[]): Message | null {
  if (first === undefined) return null;
  return { kind: "info", text: others.length === 0 ? first : `${others.length + 1} things to know about this setup. Press 2 to read them` };
}

export function initialState({ profile, path, apart, machine, notices = [], webUrl, size }: Start): State {
  return {
    profile,
    saved: profile,
    path,
    apart: apart ?? null,
    past: [],
    future: [],
    size,
    view: "catalog",
    lists: { catalog: LIST_START, plan: LIST_START, machine: LIST_START },
    pane: "apps",
    query: "",
    search: null,
    only: null,
    notices,
    dismissed: new Set(),
    detailTop: 0,
    machine: machine ? { distro: machine, status: "looking", found: null, error: null } : null,
    dialog: null,
    message: openingMessage(notices),
    webUrl,
    quitAfterSave: false,
  };
}

// ---- Derived data. Profiles never change in place, so results are kept per profile.

export function perObject<Key extends object, Value>(make: (key: Key) => Value): (key: Key) => Value {
  const known = new WeakMap<Key, { value: Value }>();
  return (key) => {
    const entry = known.get(key) ?? { value: make(key) };
    known.set(key, entry);
    return entry.value;
  };
}

/** Remembers the last call, for lists that are read many times between two keys. */
export function lastCall<Args extends readonly unknown[], Value>(make: (...args: Args) => Value): (...args: Args) => Value {
  let last: { args: Args; value: Value } | null = null;
  return (...args) => {
    if (last?.args.every((arg, index) => Object.is(arg, args[index]))) return last.value;
    last = { args, value: make(...args) };
    return last.value;
  };
}

export const planOf: (profile: Profile) => Plan = perObject((profile) => createPlan(profile));
export const coverageOf: (profile: Profile) => Coverage[] = perObject(coverage);
const insightsOf: (profile: Profile) => Insight[] = perObject((profile) => analyze(profile, planOf(profile)));
const itemsOf: (profile: Profile) => ReadonlyMap<string, PlanItem> = perObject((profile) => new Map(planOf(profile).items.map((item) => [item.key, item])));

export const itemOf = (profile: Profile, key: string): PlanItem | undefined => itemsOf(profile).get(key);
export const openInsights = (state: Pick<State, "profile" | "dismissed">): Insight[] => insightsOf(state.profile).filter((insight) => !state.dismissed.has(insight.id));

const automaticItems = perObject((_preferences: Preferences) => new Map<string, PlanItem>());
/** What the resolver picks for an app that is not pinned to a source. */
export function automaticItem(id: string, { distro, preferences }: Pick<Profile, "distro" | "preferences">): PlanItem {
  const known = automaticItems(preferences);
  const key = `${distro}:${id}`;
  const item = known.get(key) ?? resolveApp({ id }, distro, preferences);
  known.set(key, item);
  return item;
}

/** Where every package would come from on another distro, null for what it does not have. */
export function sourcesOn(profile: Profile, distro: DistroId): (SourceType | null)[] {
  const items = [
    ...effectiveApps(profile).map((app) => (app.source ? resolveApp(app, distro, profile.preferences) : automaticItem(app.id, { ...profile, distro }))),
    ...profile.custom.map((custom) => resolveCustom(custom, distro)),
  ];
  const rank = (source: SourceType | null) => (source ? SOURCE_TYPES.indexOf(source) : SOURCE_TYPES.length);
  return items.map((item) => item.resolution?.source ?? null).sort((a, b) => rank(a) - rank(b));
}

export const isDirty = (state: State): boolean => state.profile !== state.saved && !sameSetup(state.profile, state.saved);

export const nameOfApp = (id: string): string => getApp(id)?.name ?? id;

// ---- This machine

/** The machine, when it is the one the setup is for. */
export const sameMachine = (state: State): Machine | null => (state.machine?.distro === state.profile.distro ? state.machine : null);

const stepName = (key: string) => `step ${key}`;
export const askedAbout = (plan: Plan): ReadonlySet<string> => new Set([...packagesToCheck(plan), ...plan.steps.map((step) => stepName(step.key))]);

/** Whether what is known about the machine is enough to judge this setup. */
export const covers = (found: Found, profile: Profile): boolean => [...askedAbout(planOf(profile))].every((name) => found.asked.has(name));

/** A plan with the whole catalog in it, so one look at the machine answers for every later edit. */
export function wholePlan(profile: Profile, distro: DistroId, scan: ScanResult): Plan {
  const pinned = new Map(profile.apps.map((app) => [app.id, app]));
  return createPlan(
    { ...profile, stacks: [], exclude: [], apps: CATALOG.map((app) => pinned.get(app.id) ?? { id: app.id }), custom: [...profile.custom, ...scan.custom] },
    distro,
  );
}

const diffs = lastCall((profile: Profile, machine: MachineState): PlanDiff => comparePlan(planOf(profile), machine));
export const diffOf = (profile: Profile, found: Found): PlanDiff => diffs(profile, found.machine);

/** How one item stands on this machine, also when it is not in the setup. */
export function diffOfItem(state: State, item: PlanItem): DiffItem | null {
  const found = sameMachine(state)?.found;
  if (!found) return null;
  return comparePlan({ ...planOf(state.profile), items: [item], steps: [] }, found.machine).items[0] ?? null;
}
