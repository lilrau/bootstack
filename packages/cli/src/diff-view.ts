import { countItems, describeDiff, DISTROS, NATIVE_MANAGERS, packageText, sourceName, type CustomPackage, type DiffItem, type Plan, type PlanDiff, type PlanStep, type ScanResult, type SourceType, type DistroId } from "@bootstack/core";
import { cellBar, grid, heading, legend, paragraph, shortList, sourceMark, suggest, tallyPlan, title, type Row, type Screen } from "./layout";
import { marks, plural } from "./output";
import { PROGRAM } from "./program";

// ---- What is left to do

/** Items that applying the plan would install, including second copies. */
export const pendingItems = (diff: PlanDiff): DiffItem[] => diff.items.filter(({ item, status }) => item.resolution !== null && status !== "present");

/** Only running a command could tell whether it is needed, so nobody can say if it was done. */
export const isUnchecked = (step: PlanStep): boolean => step.step.type === "command" && step.status === "ready";

export const presentItems = (diff: PlanDiff): DiffItem[] => diff.items.filter(({ status }) => status === "present");

export const pendingSteps = (diff: PlanDiff): PlanStep[] => diff.steps.filter(({ status }) => status === "missing").map(({ step }) => step);

/** Whether something that can be checked differs from the setup. */
export const differs = (diff: PlanDiff): boolean => pendingItems(diff).length > 0 || pendingSteps(diff).some((step) => !isUnchecked(step));

const presentKeys = (diff: PlanDiff): ReadonlySet<string> =>
  new Set([...presentItems(diff).map(({ item }) => item.key), ...diff.steps.filter(({ status }) => status === "present").map(({ step }) => step.key)]);

/** "0 of 3 apps and 3 of 3 packages there". Each kind is counted against its own total. */
function describePresent({ items }: PlanDiff): string[] {
  const parts = (["app", "custom"] as const).flatMap((kind) => {
    const all = items.filter(({ item }) => item.kind === kind);
    const present = all.filter(({ status }) => status === "present").length;
    return all.length > 0 ? [`${present} of ${countItems(all.map(({ item }) => item))}`] : [];
  });
  return parts.length > 0 ? [`${parts.join(" and ")} there`] : [];
}

/** Filled cells are there, hollow ones are not. */
export function printProgress(screen: Screen, plan: Plan, diff: PlanDiff): void {
  const present = presentKeys(diff);
  const tallies = tallyPlan(plan, (key) => present.has(key));
  cellBar(screen, tallies);
  legend(screen, tallies, { distro: plan.distro, progress: true });
}

// ---- Extras

export type Extras = Pick<ScanResult, "matched" | "custom">;

const sourceOf = (manager: CustomPackage["manager"]): SourceType =>
  manager === "native" || (NATIVE_MANAGERS as readonly string[]).includes(manager) ? "native" : (manager as SourceType);

/** Names of what only this machine has, by source. Apps of the catalog come first. */
function extrasBySource({ matched, custom }: Extras): Map<SourceType, string[]> {
  const result = new Map<SourceType, string[]>();
  const add = (source: SourceType, name: string) => result.set(source, [...(result.get(source) ?? []), name]);
  for (const app of matched) add(app.source, app.name);
  for (const item of custom) add(sourceOf(item.manager), item.name);
  return result;
}

const EXTRAS_SHOWN = 12;

function printExtras(screen: Screen, extras: Extras, distro: DistroId, all: boolean): void {
  const count = extras.matched.length + extras.custom.length;
  if (count === 0) return;
  heading(screen, "On this machine, not in this setup", `(${count})`);
  const groups = [...extrasBySource(extras)];
  grid(
    screen,
    groups.map(([source, names]) => ({ mark: sourceMark(screen, source), cells: [sourceName(source, distro), shortList(names, all ? Infinity : EXTRAS_SHOWN)] })),
    { styles: [undefined, "dim"] },
  );
  if (!all && groups.some(([, names]) => names.length > EXTRAS_SHOWN + 1)) paragraph(screen, "See them all with --all", { indent: 4, style: "dim" });
}

// ---- With this machine

export interface MachineDiffOptions {
  plan: Plan;
  diff: PlanDiff;
  extras: Extras;
  /** Name of the system, such as "Debian GNU/Linux 13". */
  system: string;
  all: boolean;
  again: string;
}

export function printMachineDiff(screen: Screen, { plan, diff, extras, system, all, again }: MachineDiffOptions): void {
  const { counts } = diff;
  const steps = plan.steps.filter((step) => step.status === "ready").length;
  title(
    screen,
    `${plan.profileName} and this machine`,
    [system, ...describePresent(diff), ...(steps > 0 ? [`${counts.stepsPresent} of ${plural(steps, "step")} done`] : [])].join(", "),
  );
  printProgress(screen, plan, diff);

  const missing = diff.items.filter(({ status }) => status === "missing");
  if (missing.length > 0) {
    heading(screen, "To install", `(${missing.length})`);
    const rows = missing.map(({ item, partial }): Row => {
      const source = item.resolution?.source ?? "native";
      const names = item.resolution ? packageText(item.resolution, { fullAddress: true }) : "";
      return { mark: sourceMark(screen, source, false), cells: [item.name, sourceName(source, plan.distro), partial ? `${names}\n${partial.join(" ")} is already there` : names] };
    });
    grid(screen, rows, { styles: [undefined, undefined, "dim"] });
  }

  const elsewhere = diff.items.filter(({ status }) => status === "elsewhere");
  if (elsewhere.length > 0) {
    heading(screen, "Installed in another way", `(${elsewhere.length})`);
    grid(screen, elsewhere.map((entry) => ({ mark: sourceMark(screen, entry.source ?? "native"), cells: [entry.item.name, describeDiff(entry)] })), { styles: [undefined, "dim"] });
  }

  const unavailable = [
    ...diff.items.filter(({ status }) => status === "unavailable").map(({ item }) => [item.name, item.reason.text]),
    ...plan.steps.filter(({ status }) => status === "unavailable").map((step) => [step.title, step.reason ?? ""]),
  ];
  if (unavailable.length > 0) {
    heading(screen, `Not available on ${DISTROS[plan.distro].name}`, `(${unavailable.length})`);
    grid(screen, unavailable.map((cells) => ({ mark: screen.paint("dim", marks().hollow), cells })), { styles: [undefined, "dim"] });
  }

  const ready = diff.steps.filter(({ status }) => status !== "unavailable");
  if (ready.length > 0) {
    heading(screen, "Steps", `(${counts.stepsPresent} of ${ready.length} done)`);
    const rows = ready.map(({ step, status }): Row => ({
      mark: sourceMark(screen, "setup", status === "present"),
      cells: [status === "present" ? "done" : isUnchecked(step) ? "unknown" : "to do", isUnchecked(step) ? `${step.title}\nOnly running it can tell` : step.title],
    }));
    grid(screen, rows, { styles: ["dim"] });
  }

  printExtras(screen, extras, plan.distro, all);
  screen.line();
  const left = pendingItems(diff).length + pendingSteps(diff).length;
  if (left > 0) suggest(screen, "Next", `${PROGRAM} apply ${again} --dry-run`);
  else screen.line(counts.unavailable > 0 ? "Everything this distro offers of the setup is here." : "Everything in this setup is here.");
}
