import { CATALOG, getApp, SOURCE_LABELS, sourcesFor, type AppDefinition, type SourceType } from "./catalog";
import { DISTRO_IDS, DISTROS, NATIVE_MANAGERS, type DistroId, type NativeManager } from "./distros";
import { readLink } from "./link";
import { OWN_FORMAT, parseOwnScript, parsePackageText, type ImportManager, type OwnScript, type PackageList } from "./import-parse";
import { createPlan, resolveApp, resolveCustom } from "./resolver";
import { isSystemPackage, matchCatalog, newPool, type CatalogMatch } from "./scan";
import { customPackageError, LIMITS, parseProfile, stepKey, type AppSelection, type CustomPackage, type ParseResult, type Profile, type Step } from "./schema";
import { addCustoms, customKey, effectiveApps, hasApp } from "./setup";
import { SHARE_PATH, shareTokenFrom } from "./share";
import { compareSteps, resolveStep } from "./steps";

export { parsePackageText, type ImportManager, type PackageList } from "./import-parse";

export interface ImportedApp {
  id: string;
  name: string;
  /** Package names it was recognized by. */
  packages: string[];
  /** Source on the old machine. */
  source: SourceType;
  selection: AppSelection;
  /** Already in the setup it is imported into. */
  present: boolean;
  /** What the target distro installs instead, or null when it has nothing. */
  becomes: { source: SourceType; packages: readonly string[] } | null;
}

export interface ImportedPackage {
  key: string;
  /** As the setup keeps it: a name from another distro is meant for the package manager of the target. */
  custom: CustomPackage;
  present: boolean;
  /** The package manager of another distro that the name comes from. Set when nobody checked that the target has it too. */
  from?: NativeManager;
  /** Catalog ID of the app that installs this package next to others. */
  partOf?: string;
  /** Only in lists that have dependencies too, so maybe nobody chose it. */
  dependency: boolean;
  /** Why the target distro cannot install it. */
  problem: string | null;
}

export interface ImportResult {
  lists: PackageList[];
  apps: ImportedApp[];
  packages: ImportedPackage[];
  /** Belongs to the operating system or to the old hardware, so it is left behind. */
  system: string[];
  /** Lines, or parts of them, that mean nothing to the parser. */
  unknown: string[];
  /** In the setup, but not in the pasted lists. */
  absent: { key: string; name: string }[];
}

const DISTROS_OF: Record<NativeManager, readonly DistroId[]> = {
  apt: ["debian", "ubuntu"],
  pacman: ["arch"],
  dnf: ["fedora", "rhel"],
  zypper: ["opensuse"],
  apk: ["alpine"],
};
const isNative = (manager: string): manager is NativeManager => (NATIVE_MANAGERS as readonly string[]).includes(manager);

/** pacman and the AUR share one package database. */
const familyOf = (manager: ImportManager) => (manager === "aur" ? "pacman" : manager);

/** Every package of the Arch repositories whose name ends like those of the AUR. */
const OFFICIAL_AFTER_ALL = new Set(["auth-tarball-from-git", "cargo-run-bin", "haskell-bin", "openpgp-card-tool-git", "python-setuptools-git", "texlive-bin"]);

/** The distros a list may come from, the most likely one first. */
function originsOf(manager: ImportManager, target: DistroId): readonly DistroId[] {
  const family = familyOf(manager);
  const candidates = isNative(family) ? DISTROS_OF[family] : DISTRO_IDS;
  return candidates.includes(target) ? [target, ...candidates.filter((distro) => distro !== target)] : candidates;
}

/** Whether the target distro installs the app in the same way, under the same name. */
function isSameSource(match: CatalogMatch, manager: ImportManager, target: DistroId): boolean {
  if (match.alias) return false;
  const family = familyOf(manager);
  if (isNative(family) && family !== DISTROS[target].manager) return false;
  const app = getApp(match.id);
  return app !== undefined && sourcesFor(app, target).some((source) => source.type === match.source && source.packages[0] === match.packages[0]);
}

const partIndexes = new Map<DistroId, ReadonlyMap<string, AppDefinition>>();
/** Packages that an app installs next to its main one, like `unzip`, with their app. */
function partsOn(distro: DistroId): ReadonlyMap<string, AppDefinition> {
  const known = partIndexes.get(distro);
  if (known) return known;
  const index = new Map(CATALOG.flatMap((app) => sourcesFor(app, distro).flatMap((source) => source.packages.slice(1).map((name) => [name, app] as const))));
  partIndexes.set(distro, index);
  return index;
}

/**
 * Apps whose parts are no use alone: whoever has npm has Node.js. Others, like
 * libvirt or Docker Compose, also work without the app that brings them here.
 */
const INSEPARABLE: ReadonlySet<string> = new Set(["build-tools", "nodejs", "python"]);

/** Whether the target has a package of this name for the same app, in the repositories that are always on. */
const hasPart = (app: AppDefinition, name: string, target: DistroId): boolean =>
  sourcesFor(app, target).some((source) => source.type === "native" && !source.extraRepo && source.packages.includes(name));

interface Leftover {
  manager: ImportManager;
  name: string;
  classic: boolean;
  origins: readonly DistroId[];
  /** Comes from a setup, by way of the script made from it. */
  written: boolean;
  dependency: boolean;
}

/** Recognizes what was pasted and says what becomes of it in the current setup. */
export function importPackages(lists: readonly PackageList[], unknown: readonly string[], profile: Profile): ImportResult {
  const target = profile.distro;
  const own = DISTROS[target].manager;
  const isForeign = (manager: ImportManager): manager is NativeManager => isNative(manager) && manager !== own;
  const found = new Map<string, { match: CatalogMatch; manager: ImportManager }>();
  const unmatched: Leftover[] = [];

  for (const { manager, format, packages, includesDependencies } of lists) {
    const names = new Set(packages.filter((entry) => !entry.app).map((entry) => entry.name));
    const pool = (belongs: boolean) => newPool(belongs ? [...names] : []);
    const pools = {
      // pacman lists AUR packages next to its own, so a name may be either.
      native: pool(isNative(manager) || manager === "aur"),
      aur: pool(familyOf(manager) === "pacman"),
      flatpak: pool(manager === "flatpak"),
      snap: pool(manager === "snap"),
    };
    const origins = originsOf(manager, target);
    const claimed = new Set<string>();
    for (const match of matchCatalog(pools, origins)) {
      // Nothing in the catalog could restore it, so the package itself is the better record.
      if (match.alias && familyOf(manager) === own && !resolveApp({ id: match.id }, target, profile.preferences).resolution) continue;
      const listed = match.packages.filter((name) => names.has(name));
      for (const name of listed) claimed.add(name);
      if (!found.has(match.id)) found.set(match.id, { match: { ...match, packages: listed }, manager });
    }
    for (const { name, classic, app: id, installer = false } of packages) {
      const app = id === undefined ? undefined : getApp(id);
      if (app) {
        // Somebody wrote the name of the app, which says nothing about where it came from.
        if (!found.has(app.id)) found.set(app.id, { match: { id: app.id, name: app.name, source: installer ? "script" : "native", packages: [name], alias: !installer }, manager });
      } else if (!claimed.has(name)) unmatched.push({ manager, name, classic, origins, written: format === OWN_FORMAT, dependency: includesDependencies });
    }
  }

  const appWith = (name: string, distros: readonly DistroId[]) => distros.map((distro) => partsOn(distro).get(name)).find(Boolean);
  const leftovers = unmatched.filter(({ manager, name, origins }) => {
    const app = isForeign(manager) ? appWith(name, origins) : undefined;
    if (!app) return true;
    const known = found.get(app.id);
    if (known && isNative(known.manager)) {
      if (!known.match.packages.includes(name)) known.match.packages.push(name);
      return false;
    }
    if (known || !INSEPARABLE.has(app.id) || !resolveApp({ id: app.id }, target, profile.preferences).resolution) return true;
    found.set(app.id, { match: { id: app.id, name: app.name, source: "native", packages: [name], alias: true }, manager });
    return false;
  });

  const apps = [...found.values()].map(({ match, manager }): ImportedApp => {
    const automatic = resolveApp({ id: match.id }, target, profile.preferences);
    // Coming from Flathub was a choice worth keeping. Coming from apt means nothing on Arch.
    const pin = automatic.resolution?.source !== match.source && automatic.available.includes(match.source) && isSameSource(match, manager, target);
    const selection: AppSelection = pin ? { id: match.id, source: match.source } : { id: match.id };
    const { resolution } = pin ? resolveApp(selection, target, profile.preferences) : automatic;
    return {
      id: match.id,
      name: match.name,
      packages: match.packages,
      source: match.source,
      selection,
      present: hasApp(profile, match.id),
      becomes: resolution ? { source: resolution.source, packages: resolution.packages } : null,
    };
  });

  // `pacman -Qe` has them too, without saying that the repositories do not.
  const foreign = new Set(lists.filter((list) => list.manager === "aur").flatMap((list) => list.packages.map((entry) => entry.name)));
  const plan = createPlan(profile);
  const brought = new Set(plan.items.flatMap(({ kind, resolution }) => (kind === "app" && (resolution?.source === "native" || resolution?.source === "vendor") ? resolution.packages : [])));
  const packages = new Map<string, ImportedPackage>();
  const system = new Set<string>();
  const unreadable = new Set(unknown);
  for (const { manager, name, classic, origins, written, dependency } of leftovers) {
    // Whoever wrote a kernel into a setup wants it back.
    if (!written && origins.some((distro) => isSystemPackage(distro, name)) && manager !== "flatpak" && manager !== "snap") {
      system.add(name);
      continue;
    }
    // Neither do the repositories carry names like these, with a few exceptions.
    const real = manager === "pacman" && !written && (foreign.has(name) || (/-(?:bin|git)$/.test(name) && !OFFICIAL_AFTER_ALL.has(name))) ? "aur" : manager;
    if (customPackageError(real, name) !== null) {
      unreadable.add(name);
      continue;
    }
    const custom: CustomPackage = isNative(real) ? { manager: own, name } : real === "snap" && classic ? { manager: real, name, classic } : { manager: real, name };
    const app = isNative(real) ? appWith(name, isForeign(real) ? origins : [target]) : undefined;
    const unchecked = isForeign(real) && !(app && hasPart(app, name, target));
    const key = customKey(custom);
    const known = packages.get(key);
    const { reason, resolution } = resolveCustom(custom, target);
    const entry: ImportedPackage = {
      key,
      custom,
      present: profile.custom.some((mine) => mine.name === name && (customKey(mine) === key || (mine.manager === "native" && isNative(real)))) || (isNative(real) && brought.has(name)),
      ...(unchecked ? { from: real } : {}),
      ...(app ? { partOf: app.id } : {}),
      dependency,
      problem: resolution ? null : reason.text,
    };
    // Another list may know more about the same package: that this distro has it, or that somebody chose it.
    const better = !known || classic || (known.from !== undefined && !unchecked);
    packages.set(key, { ...(better ? entry : known), dependency: dependency && (known?.dependency ?? true) });
  }

  const recognized = new Set([...found.keys()].map((id) => `app:${id}`));
  const names = new Set(lists.flatMap((list) => list.packages.map((entry) => entry.name)));
  const absent = plan.items
    .filter((item) => (item.kind === "app" ? !recognized.has(item.key) : !names.has(item.name)))
    .map((item) => ({ key: item.key, name: item.name }));

  return { lists: [...lists], apps, packages: [...packages.values()], system: [...system].sort(), unknown: [...unreadable], absent };
}

export interface ImportChoice {
  apps: readonly string[];
  /** Keys from `ImportResult.packages`. */
  packages: readonly string[];
  /** `replace` drops the current apps and packages first. Name, distro, preferences and steps stay. */
  mode: "merge" | "replace";
}

export interface ImportDefaults {
  /** Also take names from another distro that nobody checked on this one. */
  sameNames?: boolean;
}

/** Everything new that the target distro is known to have, except for what may only be a dependency. */
export function defaultImportChoice(result: ImportResult, { sameNames = false }: ImportDefaults = {}): ImportChoice {
  return {
    apps: result.apps.filter((app) => app.becomes).map((app) => app.id),
    packages: result.packages.filter((entry) => !entry.problem && !entry.dependency && (!entry.from || entry.present || sameNames)).map((entry) => entry.key),
    mode: "merge",
  };
}

/**
 * Takes the packages for other distros out of a setup, as lists that can be
 * imported again. A plan refuses them, because a setup may be for several distros.
 */
export function takeForeign(profile: Profile): { rest: Profile; lists: PackageList[] } {
  const isForeign = ({ manager }: CustomPackage) => isNative(manager) && manager !== DISTROS[profile.distro].manager;
  const foreign = profile.custom.filter(isForeign);
  const lists = NATIVE_MANAGERS.flatMap((manager): PackageList[] => {
    const packages = foreign.filter((item) => item.manager === manager).map(({ name }) => ({ name, classic: false }));
    return packages.length > 0 ? [{ manager, format: "setup", packages, includesDependencies: false }] : [];
  });
  return { rest: foreign.length > 0 ? { ...profile, custom: profile.custom.filter((item) => !isForeign(item)) } : profile, lists };
}

/** What to know about names from another distro before adding them. */
export function describeSameNames(managers: readonly NativeManager[], target: DistroId): string {
  const origins = NATIVE_MANAGERS.filter((manager) => managers.includes(manager)).flatMap((manager) => DISTROS_OF[manager].map((id) => DISTROS[id].shortName));
  const names = [origins.slice(0, -1).join(", "), ...origins.slice(-1)].filter(Boolean).join(" or ");
  const { shortName, manager } = DISTROS[target];
  return `Names from ${names}, which may differ on ${shortName}. The script reports those that ${manager} cannot find`;
}

const chosenPackages = (result: ImportResult, { packages, mode }: ImportChoice): CustomPackage[] => {
  const chosen = new Set(packages);
  return result.packages.filter((entry) => chosen.has(entry.key) && (mode === "replace" || !entry.present)).map((entry) => entry.custom);
};

export function applyImport(profile: Profile, result: ImportResult, choice: ImportChoice): Profile {
  const replace = choice.mode === "replace";
  const base: Profile = replace ? { ...profile, stacks: [], exclude: [], apps: [], custom: [] } : profile;
  const apps = new Set(choice.apps);
  const wanted = result.apps.filter((app) => apps.has(app.id) && !hasApp(base, app.id));
  const items = chosenPackages(result, choice);
  if (wanted.length === 0) return addCustoms(base, items);
  const ids = new Set(wanted.map((app) => app.id));
  // Leaving an app out of a stack and importing it again only undoes the first.
  const next: Profile = { ...base, exclude: base.exclude.filter((id) => !ids.has(id)) };
  const added = wanted.filter((app) => app.selection.source || !hasApp(next, app.id)).map((app) => app.selection);
  return addCustoms({ ...next, apps: [...next.apps, ...added].slice(0, LIMITS.apps) }, items);
}

/** What did not fit into a setup: `addCustoms` stops at the limit of the format. */
export function overLimit(next: Profile, wanted: readonly CustomPackage[]): CustomPackage[] {
  const kept = new Set(next.custom.map(customKey));
  return next.custom.length < LIMITS.custom ? [] : wanted.filter((item) => !kept.has(customKey(item)));
}
/** The same for an import. `next` is what `applyImport` made of it. */
export const importOverLimit = (next: Profile, result: ImportResult, choice: ImportChoice): CustomPackage[] => overLimit(next, chosenPackages(result, choice));

export const describeOverLimit = (count: number): string => `A setup holds ${LIMITS.custom} packages, so ${count} ${count === 1 ? "was" : "were"} left out`;

/** `script` is set when BootStack wrote the text: which distro it was for, and the steps that are not read back. */
type FromScript = { script?: Pick<OwnScript, "distro" | "steps"> };
export type ImportText =
  | { kind: "setup"; result: ParseResult }
  | ({ kind: "packages"; lists: PackageList[]; unknown: string[] } & FromScript)
  | ({ kind: "nothing" } & FromScript);

/** A link inside a message, a README or the header of a generated script. */
function findLink(text: string, target: DistroId): ParseResult | null {
  if (/^\S+$/.test(text)) return readLink(text, target);
  let damaged: ParseResult | null = null;
  for (const { 0: address, index } of text.matchAll(/(?:https?:\/\/[^\s#]{1,300})?#\S+/g)) {
    const shared = shareTokenFrom(address) !== null;
    if (!shared && !(address.startsWith("http") && address.includes(`${SHARE_PATH}#`))) continue;
    // What follows may be the rest of a link that was broken into lines.
    const linked = readLink(shared ? text.slice(index) : address, target);
    if (linked?.ok) return linked;
    damaged ??= linked;
  }
  return damaged;
}

/** Tells a BootStack file or link from the output of a package manager or an install script. */
export function readImport(text: string, target: DistroId): ImportText {
  const trimmed = text.trim();
  if (trimmed === "") return { kind: "nothing" };
  const linked = findLink(trimmed, target);
  if (linked?.ok) return { kind: "setup", result: linked };
  const file = trimmed.replace(/^```\w*\n([\s\S]*)\n```$/, "$1").trim();
  // A script may start with a brace too, but never with a key or an empty object.
  if (/^\{\s*(?:["}]|$)/.test(file)) return { kind: "setup", result: parseProfile(file) };
  const own = parseOwnScript(text);
  if (own && (own.lists.length > 0 || own.steps.length > 0)) {
    const script = { distro: own.distro, steps: own.steps };
    return own.lists.length > 0 ? { kind: "packages", lists: own.lists, unknown: own.unknown, script } : { kind: "nothing", script };
  }
  const { lists, unknown } = parsePackageText(text, target);
  // Words around half a link are no package list, and neither is the link.
  if (linked && lists.every((list) => list.format === "package names")) return { kind: "setup", result: linked };
  if (lists.length > 0) return { kind: "packages", lists, unknown };
  return { kind: "nothing" };
}

// ---- Two setups

export interface ProfileChange {
  key: string;
  name: string;
  change: "added" | "removed" | "changed";
  detail: string;
}

const describeSelection = (app: AppSelection | undefined) => (app?.source ? SOURCE_LABELS[app.source] : "automatic source");

/** What changes when going from one setup to another. */
export function diffProfiles(from: Profile, to: Profile): ProfileChange[] {
  const changes: ProfileChange[] = [];
  const compare = <T>(before: ReadonlyMap<string, T>, after: ReadonlyMap<string, T>, describe: (value: T) => { name: string; detail: string }, same: (a: T, b: T) => string | null) => {
    for (const [key, value] of after) {
      const old = before.get(key);
      if (old === undefined) changes.push({ key, change: "added", ...describe(value) });
      else {
        const detail = same(old, value);
        if (detail !== null) changes.push({ key, change: "changed", name: describe(value).name, detail });
      }
    }
    for (const [key, value] of before) if (!after.has(key)) changes.push({ key, change: "removed", ...describe(value) });
  };
  if (from.distro !== to.distro) {
    changes.push({ key: "distro", name: "Distro", change: "changed", detail: `${DISTROS[from.distro].name} to ${DISTROS[to.distro].name}` });
  }
  const appMap = (profile: Profile) => new Map(effectiveApps(profile).map((app) => [`app:${app.id}`, app]));
  compare(
    appMap(from),
    appMap(to),
    (app) => ({ name: getApp(app.id)?.name ?? app.id, detail: app.source ? SOURCE_LABELS[app.source] : "" }),
    (a, b) => (a.source === b.source ? null : `${describeSelection(a)} to ${describeSelection(b)}`),
  );
  const customMap = (profile: Profile) => new Map(profile.custom.map((item) => [customKey(item), item]));
  const confinement = (item: CustomPackage) => (item.classic ? "classic" : "strict");
  compare(
    customMap(from),
    customMap(to),
    (item) => ({ name: item.name, detail: item.manager }),
    (a, b) => (confinement(a) === confinement(b) ? null : `${confinement(a)} to ${confinement(b)} confinement`),
  );
  const stepMap = (profile: Profile) => new Map(profile.steps.map((step): [string, Step] => [stepKey(step), step]));
  compare(
    stepMap(from),
    stepMap(to),
    (step) => ({ name: resolveStep(step, to.distro).title, detail: "" }),
    (a, b) =>
      compareSteps(a, b)
        .map((entry) => `${entry.what}: ${entry.from} to ${entry.to}`)
        .join("; ") || null,
  );
  if (from.preferences.sources.join() !== to.preferences.sources.join()) {
    changes.push({ key: "preferences", name: "Source order", change: "changed", detail: to.preferences.sources.map((source) => SOURCE_LABELS[source]).join(", ") });
  }
  if (from.preferences.aurHelper !== to.preferences.aurHelper) {
    const helper = ({ preferences: { aurHelper } }: Profile) => (aurHelper === "auto" ? "automatic" : aurHelper);
    changes.push({ key: "aur-helper", name: "AUR helper", change: "changed", detail: `${helper(from)} to ${helper(to)}` });
  }
  return changes;
}
