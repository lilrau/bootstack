import { DISTRO_IDS, type DistroId } from "./distros";
import { createProfile, LIMITS, stepKey, type AppSelection, type CustomPackage, type Profile, type Step } from "./schema";
import type { SourceType } from "./catalog";
import { getStack } from "./stacks";

/**
 * Pure edits of a setup, shared by the web app, the terminal app and the CLI.
 * Each returns the same object when there is nothing to change.
 */

export interface EffectiveApp extends AppSelection {
  /** Stacks that bring this app. Empty when it was only added by hand. */
  stacks: string[];
}

/** Every app a setup installs, once each: those from its stacks first, then the ones added by hand. */
export function effectiveApps(profile: Pick<Profile, "stacks" | "exclude" | "apps">): EffectiveApp[] {
  const chosen = new Map(profile.apps.map((app) => [app.id, app]));
  const excluded = new Set(profile.exclude);
  const result = new Map<string, EffectiveApp>();
  for (const stackId of profile.stacks) {
    for (const id of getStack(stackId)?.apps ?? []) {
      if (excluded.has(id) && !chosen.has(id)) continue;
      const known = result.get(id);
      if (known) known.stacks.push(stackId);
      else result.set(id, { ...(chosen.get(id) ?? { id }), stacks: [stackId] });
    }
  }
  for (const app of profile.apps) if (!result.has(app.id)) result.set(app.id, { ...app, stacks: [] });
  return [...result.values()];
}

export function isEmptySetup(profile: Profile): boolean {
  return effectiveApps(profile).length === 0 && profile.custom.length === 0 && profile.steps.length === 0;
}

const inStacks = (profile: Pick<Profile, "stacks">, id: string) => profile.stacks.some((stack) => getStack(stack)?.apps.includes(id));
const without = <T>(items: readonly T[], item: T) => items.filter((other) => other !== item);

export function hasApp(profile: Profile, id: string): boolean {
  return profile.apps.some((app) => app.id === id) || (inStacks(profile, id) && !profile.exclude.includes(id));
}

export function addApp(profile: Profile, id: string): Profile {
  if (hasApp(profile, id)) return profile;
  if (inStacks(profile, id)) return { ...profile, exclude: without(profile.exclude, id) };
  return { ...profile, apps: [...profile.apps, { id }] };
}

export function removeApp(profile: Profile, id: string): Profile {
  if (!hasApp(profile, id)) return profile;
  return {
    ...profile,
    apps: profile.apps.filter((app) => app.id !== id),
    exclude: inStacks(profile, id) && !profile.exclude.includes(id) ? [...profile.exclude, id] : profile.exclude,
  };
}

export const toggleApp = (profile: Profile, id: string): Profile => (hasApp(profile, id) ? removeApp(profile, id) : addApp(profile, id));

/** Pins an app to a source, adding the app if needed. `null` goes back to the automatic choice. */
export function setAppSource(profile: Profile, id: string, source: SourceType | null): Profile {
  const current = profile.apps.find((app) => app.id === id);
  if (source === null) {
    if (!current?.source) return addApp(profile, id);
    // An app that a stack already brings needs no entry of its own without a pin.
    if (inStacks(profile, id)) return { ...profile, apps: profile.apps.filter((app) => app.id !== id), exclude: without(profile.exclude, id) };
    return { ...profile, apps: profile.apps.map((app) => (app.id === id ? { id } : app)) };
  }
  if (current?.source === source) return profile;
  const pinned = { id, source };
  return {
    ...profile,
    exclude: without(profile.exclude, id),
    apps: current ? profile.apps.map((app) => (app.id === id ? pinned : app)) : [...profile.apps, pinned],
  };
}

export interface StackPreview {
  /** Apps the stack would add. */
  added: string[];
  /** Apps that are in the setup already. */
  shared: string[];
  /** Apps that were left out of the setup. A stack does not bring them back. */
  leftOut: string[];
}

export function previewStack(profile: Profile, stackId: string): StackPreview {
  const apps = getStack(stackId)?.apps ?? [];
  const shared = apps.filter((id) => hasApp(profile, id));
  const leftOut = apps.filter((id) => !shared.includes(id) && profile.exclude.includes(id));
  return { added: apps.filter((id) => !shared.includes(id) && !leftOut.includes(id)), shared, leftOut };
}

const DEFAULT_NAME = createProfile().name;
/** The name a setup gets from its stacks, until somebody gives it one: "Base + Gaming and 4 more". */
export function stacksName(stacks: readonly string[]): string {
  if (stacks.length === 0) return DEFAULT_NAME;
  const names = stacks.map((id) => getStack(id)?.name ?? id);
  let shown = names.length;
  const name = () => names.slice(0, shown).join(" + ") + (shown < names.length ? ` and ${names.length - shown} more` : "");
  while (shown > 1 && name().length > LIMITS.name) shown -= 1;
  return name();
}

function withStacks(profile: Profile, stacks: string[]): Profile {
  const automatic = profile.name === stacksName(profile.stacks) && (profile.stacks.length > 0 || isEmptySetup(profile));
  return { ...profile, name: automatic ? stacksName(stacks) : profile.name, stacks };
}

export function addStack(profile: Profile, stackId: string): Profile {
  if (!getStack(stackId) || profile.stacks.includes(stackId)) return profile;
  return withStacks(profile, [...profile.stacks, stackId]);
}

/** Takes a stack out with the apps only it brought. Apps added or pinned by hand stay. */
export function removeStack(profile: Profile, stackId: string): Profile {
  if (!profile.stacks.includes(stackId)) return profile;
  const next = withStacks(profile, without(profile.stacks, stackId));
  return { ...next, exclude: next.exclude.filter((id) => inStacks(next, id)) };
}

export const customKey = (custom: Pick<CustomPackage, "manager" | "name">): string => `custom:${custom.manager}:${custom.name}`;

/** Stops at the limit of the format: a longer setup could be saved, but not opened again. */
export function addCustoms(profile: Profile, items: readonly CustomPackage[]): Profile {
  const custom = new Map(profile.custom.map((item) => [customKey(item), item]));
  for (const item of items) if (custom.size < LIMITS.custom && !custom.has(customKey(item))) custom.set(customKey(item), item);
  return custom.size === profile.custom.length ? profile : { ...profile, custom: [...custom.values()] };
}
export const addCustom = (profile: Profile, item: CustomPackage): Profile => addCustoms(profile, [item]);

export function removeCustom(profile: Profile, item: Pick<CustomPackage, "manager" | "name">): Profile {
  const custom = profile.custom.filter((other) => customKey(other) !== customKey(item));
  return custom.length === profile.custom.length ? profile : { ...profile, custom };
}

/**
 * Adds a step, or replaces the one that does the same thing. `replaces` is the
 * key of the step being edited: it keeps its place, because steps of a type run
 * in the order they are written.
 */
export function putStep(profile: Profile, step: Step, replaces?: string): Profile {
  const key = stepKey(step);
  const find = (wanted: string | undefined) => profile.steps.findIndex((other) => stepKey(other) === wanted);
  const index = find(replaces) === -1 ? find(key) : find(replaces);
  if (index === -1) return profile.steps.length >= LIMITS.steps ? profile : { ...profile, steps: [...profile.steps, step] };
  if (JSON.stringify(profile.steps[index]) === JSON.stringify(step)) return profile;
  // Another step may already do what the edited one does now.
  const steps = profile.steps.map((other, position) => (position === index ? step : other));
  return { ...profile, steps: steps.filter((other, position) => position === index || stepKey(other) !== key) };
}

export function removeStep(profile: Profile, key: string): Profile {
  const steps = profile.steps.filter((step) => stepKey(step) !== key);
  return steps.length === profile.steps.length ? profile : { ...profile, steps };
}

/**
 * Combines setups. The first one gives the name, the distro and the
 * preferences; the others add to it, and never undo a choice made earlier. An
 * app without a source has made none, so it takes the one of another setup.
 */
export function mergeProfiles(first: Profile, ...others: readonly Profile[]): Profile {
  let result = first;
  for (const other of others) {
    const before = result;
    result = { ...result, stacks: [...new Set([...result.stacks, ...other.stacks])] };
    // Something left out stays out, unless the other setup has it.
    const wanted = new Set(effectiveApps(other).map((app) => app.id));
    const had = new Set(effectiveApps(before).map((app) => app.id));
    result = {
      ...result,
      exclude: [...new Set([...before.exclude, ...other.exclude])].filter((id) => !wanted.has(id) && !had.has(id) && inStacks(result, id)),
      apps: [
        ...result.apps.map((app) => (app.source ? app : (other.apps.find((theirs) => theirs.id === app.id) ?? app))),
        ...other.apps.filter((app) => !before.apps.some((mine) => mine.id === app.id)),
      ],
    };
    result = addCustoms(result, other.custom);
    for (const step of other.steps) if (!result.steps.some((mine) => stepKey(mine) === stepKey(step))) result = putStep(result, step);
    if (JSON.stringify(result) === JSON.stringify(before)) result = before;
  }
  return result;
}

/** Moves a setup to another distro. Pins stay: they apply again on the way back. */
export const retarget = (profile: Profile, distro: DistroId): Profile =>
  profile.distro === distro || !DISTRO_IDS.includes(distro) ? profile : { ...profile, distro };
