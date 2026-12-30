import { getApp, SOURCE_PLACES, sourcesFor, type SourceType } from "./catalog";
import type { Plan, PlanItem } from "./resolver";
import type { ScanResult } from "./scan";
import type { PlanStep } from "./steps";

/**
 * What is installed on a machine, as far as a plan needs to know. Collecting it
 * is the CLI's job; comparing is plain data work.
 */
export interface MachineState {
  /** Those of `packagesToCheck` that the native package manager has. */
  native: ReadonlySet<string>;
  flatpak: ReadonlySet<string>;
  snap: ReadonlySet<string>;
  /** Catalog IDs whose official installer left its files behind. */
  script: ReadonlySet<string>;
  /** Keys of the steps that are already done. Steps that are not listed count as pending. */
  steps: ReadonlySet<string>;
}

export type DiffStatus =
  /** Installed the way the setup wants it. The script skips it. */
  | "present"
  /** Not on this machine yet. */
  | "missing"
  /** Installed from another source, or as another package. The script would install its own next to it. */
  | "elsewhere"
  /** Nothing can install it on this distro. */
  | "unavailable";

export interface DiffItem {
  item: PlanItem;
  status: DiffStatus;
  /** For `elsewhere`: where the installed copy comes from. */
  source?: SourceType;
  /** For `elsewhere`: the packages that provide it today. */
  packages?: string[];
  /** For `missing`: parts that are already there. */
  partial?: string[];
}

export interface PlanDiff {
  items: DiffItem[];
  steps: { step: PlanStep; status: "present" | "missing" | "unavailable" }[];
  counts: Record<DiffStatus, number> & { stepsPresent: number; stepsMissing: number };
}

/** Every native package name whose presence matters to a plan, also from sources it does not use. */
export function packagesToCheck(plan: Plan): string[] {
  const names = new Set<string>();
  for (const { kind, id, resolution } of plan.items) {
    const app = kind === "app" ? getApp(id) : undefined;
    const sources = app ? sourcesFor(app, plan.distro).map(({ type, packages }) => ({ source: type, packages })) : resolution ? [resolution] : [];
    for (const { source, packages } of sources) {
      if (source === "native" || source === "vendor" || source === "aur") for (const name of packages) names.add(name);
    }
    for (const name of app?.aliases ?? []) names.add(name);
  }
  return [...names];
}

/** Which of the pools of a machine a source installs into. */
function poolOf(source: SourceType, machine: MachineState): ReadonlySet<string> {
  switch (source) {
    case "flatpak":
      return machine.flatpak;
    case "snap":
      return machine.snap;
    case "script":
      return machine.script;
    default:
      return machine.native;
  }
}

function compareItem(item: PlanItem, plan: Plan, machine: MachineState): DiffItem {
  const { resolution } = item;
  const app = item.kind === "app" ? getApp(item.id) : undefined;
  if (resolution) {
    const names = resolution.source === "script" ? [item.id] : resolution.packages;
    const there = names.filter((name) => poolOf(resolution.source, machine).has(name));
    if (there.length === names.length) return { item, status: "present" };
    // The main package is there and only companions are missing: the same app, not another copy.
    if (names[0] !== undefined && there.includes(names[0])) return { item, status: "missing", partial: there };
  }
  if (app) {
    for (const source of sourcesFor(app, plan.distro)) {
      if (source.type === resolution?.source) continue;
      const main = source.packages[0];
      if (main !== undefined && poolOf(source.type, machine).has(main)) {
        return { item, status: "elsewhere", source: source.type, packages: [...source.packages] };
      }
    }
    const alias = app.aliases?.filter((name) => machine.native.has(name)) ?? [];
    if (alias.length > 0) return { item, status: "elsewhere", source: "native", packages: alias };
  }
  return { item, status: resolution ? "missing" : "unavailable" };
}

/** Compares a plan with the machine it would run on. */
export function comparePlan(plan: Plan, machine: MachineState): PlanDiff {
  const items = plan.items.map((item) => compareItem(item, plan, machine));
  const steps = plan.steps.map((step) => ({
    step,
    status: step.status === "unavailable" ? ("unavailable" as const) : machine.steps.has(step.key) ? ("present" as const) : ("missing" as const),
  }));
  const count = (status: DiffStatus) => items.filter((entry) => entry.status === status).length;
  return {
    items,
    steps,
    counts: {
      present: count("present"),
      missing: count("missing"),
      elsewhere: count("elsewhere"),
      unavailable: count("unavailable"),
      stepsPresent: steps.filter((entry) => entry.status === "present").length,
      stepsMissing: steps.filter((entry) => entry.status === "missing").length,
    },
  };
}

/** What a scan found that a plan does not mention: installed by hand and never written down. */
export function notInPlan(plan: Plan, scan: Pick<ScanResult, "matched" | "custom">): Pick<ScanResult, "matched" | "custom"> {
  const apps = new Set(plan.items.flatMap((item) => (item.kind === "app" ? [item.id] : [])));
  const packages = new Set(plan.items.flatMap((item) => item.resolution?.packages ?? [item.id]));
  return {
    matched: scan.matched.filter((entry) => !apps.has(entry.id)),
    custom: scan.custom.filter((entry) => !packages.has(entry.name)),
  };
}

/** One sentence on what applying the plan does to this item. */
export function describeDiff({ item, status, source, packages, partial }: DiffItem): string {
  switch (status) {
    case "present":
      return "Already installed, will be skipped";
    case "missing":
      return partial ? `Completes the installation: ${partial.join(", ")} ${partial.length === 1 ? "is" : "are"} already there` : "Will be installed";
    case "elsewhere":
      // The same source has it under another name: a variant, or the package a metapackage stands for.
      if (item.resolution && source === item.resolution.source) return `Installed as ${packages?.join(" ") ?? ""}. Applying also installs ${item.resolution.packages.join(" ")}`;
      return item.resolution
        ? `Installed from ${source ? SOURCE_PLACES[source] : "another source"} (${packages?.join(" ") ?? ""}). Applying adds a second copy from ${SOURCE_PLACES[item.resolution.source]}`
        : `Already installed as ${packages?.join(" ") ?? ""}, although the catalog cannot install it here`;
    case "unavailable":
      return item.reason.text;
  }
}
