import {
  addApp,
  addCustom,
  addStack,
  applyFix,
  countItems,
  DISTROS,
  getStack,
  hasApp,
  mergeProfiles,
  previewStack,
  putStep,
  removeApp,
  removeCustom,
  removeStack,
  removeStep,
  resolveStep,
  retarget,
  setAppSource,
  sourcePlace,
  stepKey,
  toggleApp,
  type CustomPackage,
  type DistroId,
  type Fix,
  type Profile,
  type SourceType,
  type Step,
} from "@bootstack/core";
import { plural } from "../output";
import { focusedRow } from "./rows";
import { itemOf, nameOfApp, only, planOf, sameMachine, type Message, type Result, type State } from "./state";
import { lowerFirst } from "./words";

/** More than anyone goes back, and still small: profiles share most of their parts. */
const HISTORY = 500;

export const say = (state: State, text: string, kind: Message["kind"] = "info"): Result => only({ ...state, message: { kind, text } });

/** Applies an edit that can be undone. `label` says what it did, like "Added Docker". */
export function edit(state: State, profile: Profile, label: string): Result {
  if (profile === state.profile) return only(state);
  return only({
    ...state,
    profile,
    past: [...state.past, { profile: state.profile, label }].slice(-HISTORY),
    future: [],
    message: { kind: "done", text: `${label}, u to undo` },
  });
}

export function undo(state: State): Result {
  const last = state.past.at(-1);
  if (!last) return say(state, "Nothing to undo");
  return only({
    ...state,
    profile: last.profile,
    past: state.past.slice(0, -1),
    future: [...state.future, { profile: state.profile, label: last.label }],
    message: { kind: "done", text: `Undone: ${lowerFirst(last.label)}. U brings it back` },
  });
}

export function redo(state: State): Result {
  const next = state.future.at(-1);
  if (!next) return say(state, "Nothing to redo");
  return only({
    ...state,
    profile: next.profile,
    past: [...state.past, { profile: state.profile, label: next.label }],
    future: state.future.slice(0, -1),
    message: { kind: "done", text: `${next.label}, u to undo` },
  });
}

// ---- Apps and packages

function addedLabel(profile: Profile, key: string, name: string): string {
  const source = itemOf(profile, key)?.resolution?.source;
  return source ? `Added ${name} from ${sourcePlace(source, profile.distro)}` : `Added ${name}, although ${DISTROS[profile.distro].shortName} has no source for it`;
}

export function toggle(state: State, id: string): Result {
  const next = toggleApp(state.profile, id);
  return edit(state, next, hasApp(next, id) ? addedLabel(next, `app:${id}`, nameOfApp(id)) : `Removed ${nameOfApp(id)}`);
}

export function chooseSource(state: State, id: string, source: SourceType | null): Result {
  const next = setAppSource(state.profile, id, source);
  const name = nameOfApp(id);
  if (next === state.profile) return say(state, `${name} already comes from ${source ? sourcePlace(source, next.distro) : "the automatic source"}`);
  if (source === null && !hasApp(state.profile, id)) return edit(state, next, addedLabel(next, `app:${id}`, name));
  const automatic = itemOf(next, `app:${id}`)?.resolution?.source;
  return edit(state, next, source ? `${name} now comes from ${sourcePlace(source, next.distro)}` : `${name} is automatic again${automatic ? `, from ${sourcePlace(automatic, next.distro)}` : ""}`);
}

export const addOwn = (state: State, custom: CustomPackage): Result => edit(state, addCustom(state.profile, custom), `Added ${custom.name} with ${custom.manager}`);
const removeOwn = (state: State, custom: Pick<CustomPackage, "manager" | "name">): Result => edit(state, removeCustom(state.profile, custom), `Removed ${custom.name}`);

export function toggleStack(state: State, id: string): Result {
  const name = getStack(id)?.name ?? id;
  if (state.profile.stacks.includes(id)) {
    const next = removeStack(state.profile, id);
    const gone = planOf(state.profile).items.length - planOf(next).items.length;
    return edit(state, next, `Removed the ${name} stack${gone > 0 ? ` and ${plural(gone, "app")} only it had` : ""}`);
  }
  const { added, shared } = previewStack(state.profile, id);
  return edit(state, addStack(state.profile, id), `Added the ${name} stack: ${added.length} new${shared.length > 0 ? `, ${shared.length} you already had` : ""}`);
}

export function moveToDistro(state: State, distro: DistroId): Result {
  const next = retarget(state.profile, distro);
  const missing = planOf(next).items.filter((item) => !item.resolution);
  return edit(state, next, `Now for ${DISTROS[distro].name}${missing.length > 0 ? `, which does not have ${countItems(missing)} of yours` : ""}`);
}

// ---- Steps and fixes

export function saveStep(state: State, step: Step, replaces: string | null): Result {
  const { title } = resolveStep(step, state.profile.distro);
  const next = putStep(state.profile, step, replaces ?? undefined);
  if (next === state.profile) return say(state, "Nothing changed");
  return edit(state, next, replaces === null ? `Added a step: ${lowerFirst(title)}` : `Changed the step: ${lowerFirst(title)}`);
}

function dropStep(state: State, key: string): Result {
  const step = state.profile.steps.find((entry) => stepKey(entry) === key);
  return step ? edit(state, removeStep(state.profile, key), `Removed the step: ${lowerFirst(resolveStep(step, state.profile.distro).title)}`) : only(state);
}

export const fix = (state: State, choice: Fix): Result => edit(state, applyFix(state.profile, choice), `Fixed: ${lowerFirst(choice.label)}`);

// ---- What this machine has

/** Adds one thing found on this machine, the way it is installed today. */
export function addFound(state: State): Result {
  const row = focusedRow(state);
  switch (row?.kind) {
    case "found-app": {
      const pin = sameMachine(state)?.found?.scan.profile.apps.find((app) => app.id === row.id)?.source;
      const next = pin ? setAppSource(state.profile, row.id, pin) : addApp(state.profile, row.id);
      return edit(state, next, addedLabel(next, `app:${row.id}`, row.name));
    }
    case "found-package":
      return addOwn(state, row.custom);
    case "found-step":
      return saveStep(state, row.step.step, null);
    default:
      return only(state);
  }
}

/** Adds the whole group under the cursor: apps and steps, or the packages outside the catalog. */
export function addAllFound(state: State): Result {
  const found = sameMachine(state)?.found;
  if (!found) return say(state, "Still looking at this machine");
  const packages = focusedRow(state)?.kind === "found-package";
  const { profile } = found.scan;
  const next = mergeProfiles(state.profile, packages ? { ...profile, apps: [] } : { ...profile, custom: [], steps: [...found.steps] });
  const count = planOf(next).items.length - planOf(state.profile).items.length;
  const steps = next.steps.length - state.profile.steps.length;
  if (count === 0 && steps === 0) return say(state, "Everything found on this machine is in the setup");
  return edit(state, next, `Added ${plural(count, packages ? "package" : "app")}${steps > 0 ? ` and ${plural(steps, "step")}` : ""} from this machine`);
}

const hide = (state: State, id: string): Result => say({ ...state, dismissed: new Set([...state.dismissed, id]) }, "Hidden until you open the setup again");

/** Takes whatever is under the cursor out of the setup. */
export function removeFocused(state: State): Result {
  const row = focusedRow(state);
  switch (row?.kind) {
    case "insight":
      return hide(state, row.insight.id);
    case "notice":
      return hide(state, row.key);
    case "app":
      return row.chosen ? toggle(state, row.app.id) : only(state);
    case "own":
      return removeOwn(state, row.custom);
    case "missing-item":
      return removeItem(state, row.item.key);
    case "diff":
      return removeItem(state, row.entry.item.key);
    case "missing-step":
    case "step":
      return dropStep(state, row.step.key);
    case "task":
      if (row.stage.id === "setup") return dropStep(state, row.task.id);
      return say(state, "Packages come and go in the catalog. Press 1 to go there");
    default:
      return only(state);
  }
}

function removeItem(state: State, key: string): Result {
  const item = itemOf(state.profile, key);
  if (!item) return only(state);
  if (item.kind === "app") return edit(state, removeApp(state.profile, item.id), `Removed ${item.name}`);
  const custom = state.profile.custom.find((entry) => key === `custom:${entry.manager}:${entry.name}`);
  return custom ? removeOwn(state, custom) : only(state);
}
