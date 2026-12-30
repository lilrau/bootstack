import {
  EXTRA_REPOS,
  getApp,
  noteFor,
  sourceName,
  sourcesFor,
  VENDOR_REPOS,
  type AppSource,
  type ExtraRepoId,
  type ScriptInstaller,
  type SourceType,
} from "./catalog";
import { DISTROS, type Distro, type DistroId } from "./distros";
import type { AppSelection, AurHelper, CustomPackage, Preferences, Profile } from "./schema";
import { customKey, effectiveApps } from "./setup";
import { planStages, type PlanStage } from "./stages";
import { resolveSteps, type PlanStep } from "./steps";

export type ReasonCode =
  /** The user pinned this source. */
  | "override"
  /** The user pinned a source this distro does not offer, so the automatic choice applies. */
  | "override-unavailable"
  /** First source in the user's order. */
  | "preferred"
  /** Sources earlier in the order do not have it. */
  | "fallback"
  /** An earlier source has it, but with a known drawback. */
  | "avoids-caveat"
  | "custom";

export interface Resolution {
  source: SourceType;
  packages: readonly string[];
  extraRepo?: ExtraRepoId;
  vendorRepo?: string;
  classic?: boolean;
  installer?: ScriptInstaller;
}

export interface PlanItem {
  /** Stable key: `app:<id>` or `custom:<manager>:<name>`. */
  key: string;
  kind: "app" | "custom";
  id: string;
  name: string;
  status: "ready" | "unavailable";
  resolution: Resolution | null;
  reason: { code: ReasonCode | "unavailable" | "unknown-app"; text: string };
  /** Sources that could install the item on this distro, including disabled ones. */
  available: readonly SourceType[];
  /** Things worth knowing before running: third-party origin, sandbox limits... */
  notices: readonly string[];
  /** Manual step after installing. */
  note?: string;
  /** Stacks that bring the app, when it did not come from the setup itself. */
  stacks?: readonly string[];
}

/**
 * "12 apps", "2 packages" or "12 apps and 2 packages". An app may take several
 * packages, so nothing that counts apps may call them that.
 */
export function countItems(items: readonly Pick<PlanItem, "kind">[]): string {
  const apps = items.filter((item) => item.kind === "app").length;
  const packages = items.length - apps;
  const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? "" : "s"}`;
  return [...(apps > 0 || packages === 0 ? [count(apps, "app")] : []), ...(packages > 0 ? [count(packages, "package")] : [])].join(" and ");
}

export type PrerequisiteId = ExtraRepoId | "flathub" | "snapd" | "aur-helper" | `vendor:${string}`;

export interface Prerequisite {
  id: PrerequisiteId;
  title: string;
  detail: string;
  /** Item keys that need it. */
  requiredBy: string[];
}

export interface Plan {
  distro: DistroId;
  profileName: string;
  aurHelper: AurHelper;
  items: PlanItem[];
  prerequisites: Prerequisite[];
  /** What happens after the packages. */
  steps: PlanStep[];
  /** Everything above in the order the script does it. */
  stages: PlanStage[];
  counts: Record<SourceType, number> & { ready: number; unavailable: number };
}

function describeAbsence(type: SourceType, distro: Distro): string {
  switch (type) {
    case "native":
      return `no verified ${distro.shortName} package`;
    case "vendor":
      return "no vendor repository";
    case "flatpak":
      return "not on Flathub";
    case "aur":
      return distro.id === "arch" ? "not in the AUR" : "the AUR only serves Arch";
    case "snap":
      return distro.snap.supported ? "not in the Snap Store" : distro.snap.reason;
    case "script":
      return "no official install script";
  }
}

function toResolution(source: AppSource): Resolution {
  const base = { source: source.type, packages: source.packages };
  switch (source.type) {
    case "native":
      return source.extraRepo ? { ...base, extraRepo: source.extraRepo } : base;
    case "vendor":
      return { ...base, vendorRepo: source.repo };
    case "snap":
      return { ...base, classic: source.classic };
    case "script":
      return { ...base, installer: source.installer };
    default:
      return base;
  }
}

function noticesFor(resolution: Resolution, caveat?: string): string[] {
  const notices: string[] = [];
  if (caveat) notices.push(caveat);
  if (resolution.extraRepo) {
    const repo = EXTRA_REPOS[resolution.extraRepo];
    notices.push(`Enables ${repo.name}: ${repo.description}`);
  }
  if (resolution.vendorRepo) {
    const repo = VENDOR_REPOS.get(resolution.vendorRepo);
    if (repo) notices.push(`Adds the signed ${repo.name} repository to your system`);
  }
  if (resolution.source === "aur") notices.push("The AUR is maintained by users. Review the PKGBUILD before building");
  if (resolution.source === "script" && resolution.installer) {
    notices.push(`Downloads and runs ${resolution.installer.url}`);
  }
  if (resolution.source === "snap" && resolution.classic) {
    notices.push("Classic snap: runs without the usual sandbox");
  }
  return notices;
}

/**
 * Picks a source for one catalog app. Pure and deterministic: the same
 * selection, distro and preferences always give the same answer.
 *
 * 1. A pinned source wins whenever the distro offers it, even if disabled.
 * 2. Otherwise the first allowed source in the user's order wins, looking only
 *    at sources without a caveat; sources with one are a last resort.
 */
export function resolveApp(selection: AppSelection, distroId: DistroId, preferences: Preferences): PlanItem {
  const distro = DISTROS[distroId];
  const key = `app:${selection.id}`;
  const app = getApp(selection.id);
  if (!app) {
    return {
      key,
      kind: "app",
      id: selection.id,
      name: selection.id,
      status: "unavailable",
      resolution: null,
      reason: { code: "unknown-app", text: "This app is not in the catalog of this BootStack version" },
      available: [],
      notices: [],
    };
  }

  const sources = sourcesFor(app, distroId);
  const available = sources.map((source) => source.type);
  const find = (type: SourceType) => sources.find((source) => source.type === type);
  const ready = (source: AppSource, code: ReasonCode, text: string): PlanItem => {
    const resolution = toResolution(source);
    const note = noteFor(app, distroId, source.type);
    return {
      key,
      kind: "app",
      id: app.id,
      name: app.name,
      status: "ready",
      resolution,
      reason: { code, text },
      available,
      notices: noticesFor(resolution, source.caveat),
      ...(note ? { note } : {}),
    };
  };

  const pinned = selection.source ? find(selection.source) : undefined;
  if (pinned) return ready(pinned, "override", `You chose ${sourceName(pinned.type, distroId)} for this app`);
  const pinProblem = selection.source
    ? `You chose ${sourceName(selection.source, distroId)}, but ${describeAbsence(selection.source, distro)}. `
    : "";

  const candidates = preferences.sources.flatMap((type) => find(type) ?? []);
  const chosen = candidates.find((source) => !source.caveat) ?? candidates[0];
  if (!chosen) {
    const disabled = available.filter((type) => !preferences.sources.includes(type));
    const text =
      disabled.length > 0
        ? `Only available from ${disabled.map((type) => sourceName(type, distroId)).join(", ")}, which you turned off`
        : `No source in the catalog provides it for ${distro.name}`;
    return {
      key,
      kind: "app",
      id: app.id,
      name: app.name,
      status: "unavailable",
      resolution: null,
      reason: { code: "unavailable", text: pinProblem + text },
      available,
      notices: [],
    };
  }

  const label = sourceName(chosen.type, distroId);
  if (pinProblem) return ready(chosen, "override-unavailable", `${pinProblem}Using ${label} instead`);

  const earlier = preferences.sources.slice(0, preferences.sources.indexOf(chosen.type));
  const avoided = earlier.map(find).find((source) => source?.caveat);
  if (avoided?.caveat) {
    return ready(chosen, "avoids-caveat", `${label} instead of ${sourceName(avoided.type, distroId)}: ${avoided.caveat}`);
  }
  if (earlier.length > 0) {
    // On other distros nobody expects the AUR, so its absence explains nothing.
    const missing = earlier.filter((type) => type !== "aur" || distroId === "arch");
    const why = missing.map((type) => describeAbsence(type, distro)).join(", ");
    return ready(chosen, "fallback", why ? `${label}: ${why}` : `${label} is next in your order`);
  }
  return ready(chosen, "preferred", `${label} is first in your order`);
}

export function resolveCustom(custom: CustomPackage, distroId: DistroId): PlanItem {
  const distro = DISTROS[distroId];
  const base = {
    key: customKey(custom),
    kind: "custom" as const,
    id: custom.name,
    name: custom.name,
  };
  const ready = (resolution: Resolution, text: string): PlanItem => ({
    ...base,
    status: "ready",
    resolution,
    reason: { code: "custom", text },
    available: [resolution.source],
    notices: noticesFor(resolution),
  });
  const unavailable = (text: string): PlanItem => ({
    ...base,
    status: "unavailable",
    resolution: null,
    reason: { code: "unavailable", text },
    available: [],
    notices: [],
  });

  switch (custom.manager) {
    case "native":
      return ready({ source: "native", packages: [custom.name] }, `Your own package, installed with ${distro.manager}`);
    case "flatpak":
      return ready({ source: "flatpak", packages: [custom.name] }, "Your own package, from Flathub");
    case "aur":
      return distroId === "arch"
        ? ready({ source: "aur", packages: [custom.name] }, "Your own package, from the AUR")
        : unavailable(`An AUR package cannot be installed on ${distro.name}`);
    case "snap":
      return distro.snap.supported
        ? ready(
            { source: "snap", packages: [custom.name], classic: custom.classic ?? false },
            "Your own package, from the Snap Store",
          )
        : unavailable(`Snap is not available on ${distro.name}: ${distro.snap.reason}`);
    default:
      return custom.manager === distro.manager
        ? ready({ source: "native", packages: [custom.name] }, `Your own package, installed with ${distro.manager}`)
        : unavailable(`This is ${custom.manager.startsWith("a") ? "an" : "a"} ${custom.manager} package, and ${distro.name} uses ${distro.manager}`);
  }
}

function collectPrerequisites(items: readonly PlanItem[], steps: readonly PlanStep[], distro: Distro): Prerequisite[] {
  const found = new Map<PrerequisiteId, Prerequisite>();
  const need = (id: PrerequisiteId, title: string, detail: string, key: string) => {
    const entry = found.get(id);
    if (entry) entry.requiredBy.push(key);
    else found.set(id, { id, title, detail, requiredBy: [key] });
  };
  for (const { key, resolution } of items) {
    if (!resolution) continue;
    if (resolution.extraRepo) {
      const repo = EXTRA_REPOS[resolution.extraRepo];
      need(repo.id, `Enable ${repo.name}`, repo.description, key);
    }
    if (resolution.vendorRepo) {
      const repo = VENDOR_REPOS.get(resolution.vendorRepo);
      if (repo) need(`vendor:${repo.id}`, `Add the ${repo.name} repository`, repo.homepage, key);
    }
    if (resolution.source === "flatpak") {
      need("flathub", "Set up Flatpak and Flathub", "Installs flatpak if missing and adds the Flathub remote", key);
    }
    if (resolution.source === "snap" && distro.snap.supported) {
      if (distro.snap.via === "aur") {
        need("aur-helper", "Set up an AUR helper", "Uses yay or paru, or builds one if neither is installed", key);
      }
      if (distro.snap.via === "epel") need("epel", "Enable EPEL", EXTRA_REPOS.epel.description, key);
      need("snapd", "Set up snapd", "Installs snapd if missing and starts its socket", key);
    }
    if (resolution.source === "aur") {
      need("aur-helper", "Set up an AUR helper", "Uses yay or paru, or builds one if neither is installed", key);
    }
  }
  // The step installs stow itself, but not every distro has it in the repositories that are on.
  const stow = getApp("stow");
  for (const { key, step, status } of steps) {
    if (!stow || status !== "ready" || step.type !== "dotfiles" || step.method !== "stow") continue;
    const source = sourcesFor(stow, distro.id).find((entry) => entry.type === "native");
    if (source?.extraRepo) need(source.extraRepo, `Enable ${EXTRA_REPOS[source.extraRepo].name}`, EXTRA_REPOS[source.extraRepo].description, key);
  }
  return [...found.values()];
}

/** Turns a profile into an explicit plan. `distro` overrides the profile's own target. */
export function createPlan(profile: Profile, distroId: DistroId = profile.distro): Plan {
  const distro = DISTROS[distroId];
  const items = [
    ...effectiveApps(profile).map(({ stacks, ...app }) => {
      const item = resolveApp(app, distroId, profile.preferences);
      return stacks.length > 0 ? { ...item, stacks } : item;
    }),
    ...profile.custom.map((custom) => resolveCustom(custom, distroId)),
  ];
  const counts: Plan["counts"] = {
    native: 0,
    vendor: 0,
    flatpak: 0,
    aur: 0,
    snap: 0,
    script: 0,
    ready: 0,
    unavailable: 0,
  };
  for (const item of items) {
    if (item.resolution) {
      counts[item.resolution.source] += 1;
      counts.ready += 1;
    } else counts.unavailable += 1;
  }
  const steps = resolveSteps(profile.steps, distroId);
  const plan = {
    distro: distroId,
    profileName: profile.name,
    aurHelper: profile.preferences.aurHelper,
    items,
    prerequisites: collectPrerequisites(items, steps, distro),
    steps,
  };
  return { ...plan, stages: planStages(plan), counts };
}
