import { analyze, comparePlan, countItems, createPlan, DISTROS, sourceName, type DiffItem, type Insight, type Plan, type PlanDiff } from "@bootstack/core";
import process from "node:process";
import type { Command } from "../args";
import { isUnchecked, pendingItems, pendingSteps, presentItems, printProgress } from "../diff-view";
import { grid, screenOf, shortList, title } from "../layout";
import { collectMachine } from "../machine";
import { CliError, EXIT, note, plural, printJson, warn } from "../output";
import { conflictLines, openConflicts, suggestFixes, unavailableRows } from "../plan-view";
import { runPlan, type ReportEntry } from "../run-script";
import { loadSetup, parseDistroFlag, warnIssues } from "../setup";
import { requireCurrentDistro } from "../system";
import { again, distroOption, JSON_OPTION } from "./shared";

/** What is about to happen, before the script says it step by step. */
function printSummary(plan: Plan, diff: PlanDiff, conflicts: readonly Insight[], setup: string): void {
  const screen = screenOf(process.stderr);
  const steps = pendingSteps(diff).length;
  const present = presentItems(diff).map(({ item }) => item);
  const facts = [
    ...(plan.items.length > 0 ? [`${countItems(pendingItems(diff).map(({ item }) => item))} to install`, ...(present.length > 0 ? [`${countItems(present)} already there`] : [])] : []),
    ...(plan.steps.length > 0 ? [`${plural(steps, "step")} to do`] : []),
  ];
  title(screen, `${plan.profileName} on ${DISTROS[plan.distro].name}`, facts.join(", "));
  printProgress(screen, plan, diff);
  for (const text of conflictLines(conflicts)) warn(text);
  suggestFixes(screen, conflicts, again(setup));
  const elsewhere = diff.items.filter(({ item, status }) => status === "elsewhere" && item.resolution);
  const isVariant = ({ item, source }: DiffItem) => source === item.resolution?.source;
  const copies = elsewhere.filter((entry) => !isVariant(entry)).map(({ item, source }) => `${item.name} (${source ? sourceName(source, plan.distro) : "another source"})`);
  if (copies.length > 0) warn(`Installed from another source, so this adds a second copy: ${shortList(copies, 4)}`);
  const variants = elsewhere.filter(isVariant).map(({ item, packages }) => `${item.name} (${packages?.join(" ") ?? ""})`);
  if (variants.length > 0) warn(`Installed as another package, so this adds the usual one too: ${shortList(variants, 4)}`);
  const missing = unavailableRows(plan);
  if (missing.length > 0) {
    warn(`${missing.length} not available on ${DISTROS[plan.distro].name}:`);
    grid(screen, missing.map((cells) => ({ cells })), { styles: [undefined, "dim"] });
  }
}

/** The report the script would write if it found everything in place. */
function presentReport(plan: Plan, diff: PlanDiff): ReportEntry[] {
  const { manager } = DISTROS[plan.distro];
  return [
    ...diff.items.flatMap(({ item: { resolution } }) =>
      (resolution?.packages ?? []).map((name) => ({ status: "present", source: resolution?.source === "native" ? manager : (resolution?.source ?? ""), package: name })),
    ),
    ...diff.steps.filter(({ status }) => status === "present").map(({ step }) => ({ status: "present", source: "setup", package: step.title })),
  ];
}

/** The plan as `--packages-only` runs it. */
const withoutSteps = (plan: Plan): Plan => ({ ...plan, steps: [], stages: plan.stages.filter((stage) => stage.id !== "setup") });

export const apply: Command = {
  name: "apply",
  aliases: ["install"],
  group: "This machine",
  usage: "<setup> [options]",
  summary: "Install a setup on this machine",
  options: {
    distro: distroOption("Treat this machine as this distro instead of detecting it"),
    "dry-run": { short: "n", help: "Show every command without changing the system" },
    yes: { short: "y", help: "Do not ask for confirmation" },
    force: { short: "f", help: "Continue even if the distro or network check fails, or nothing is left to do" },
    verbose: { short: "v", help: "Show everything the package managers print" },
    "packages-only": { help: "Leave out what comes after the packages" },
    "skip-refresh": { help: "Do not refresh package lists first" },
    log: { value: "file", help: "Write the log to this file (default: ~/.local/state/bootstack)" },
    "no-log": { help: "Do not write a log, and let commands ask questions" },
    json: { ...JSON_OPTION, help: "Print the final report as JSON (needs --yes or --dry-run)" },
  },
  examples: ["bootstack apply my-setup.json --dry-run", "bootstack apply my-setup.json", "bootstack apply base+gaming --yes --packages-only"],
  positionals: { min: 1, max: 1, kind: "setup" },
  async run({ positionals: [input = ""], value, flag }) {
    if (flag("json") && !flag("yes") && !flag("dry-run")) {
      throw new CliError("--json cannot ask for confirmation. Add --yes or --dry-run", EXIT.usage);
    }
    const log = value("log");
    if (log !== undefined && flag("no-log")) throw new CliError("--log and --no-log exclude each other", EXIT.usage);
    const target = parseDistroFlag(value("distro")) ?? requireCurrentDistro().id;
    const { profile, warnings } = await loadSetup(input, target);
    warnIssues(warnings);
    if (profile.distro !== target) {
      note(`This setup was made for ${DISTROS[profile.distro].name}. Resolving it again for ${DISTROS[target].name}.`);
    }
    const full = createPlan(profile, target);
    const plan = flag("packages-only") ? withoutSteps(full) : full;
    const machine = await collectMachine(plan);
    for (const warning of machine.warnings) warn(warning);
    const diff = comparePlan(plan, machine);
    const conflicts = openConflicts(analyze(plan === full ? profile : { ...profile, steps: [] }, plan), diff);
    printSummary(plan, diff, conflicts, input);

    const report = (exitCode: number, results: readonly ReportEntry[]) => {
      if (!flag("json")) return;
      const unavailable = plan.items.filter((item) => item.status === "unavailable");
      printJson({
        distro: target,
        dryRun: flag("dry-run"),
        exitCode,
        results,
        unavailable: unavailable.map((item) => ({ id: item.id, name: item.name, reason: item.reason.text })),
      });
    };

    const leftOut = plan !== full && plan.items.length === 0;
    const complete = diff.counts.present + diff.counts.stepsPresent > 0;
    if ((complete || leftOut) && pendingItems(diff).length === 0 && pendingSteps(diff).length === 0 && !flag("force")) {
      note(`\nNothing to do: ${leftOut ? "this setup has no packages, only steps" : "everything is already here"}. Run it anyway with --force.`);
      report(EXIT.ok, presentReport(plan, diff));
      return EXIT.ok;
    }
    if (pendingItems(diff).length === 0 && pendingSteps(diff).length > 0 && pendingSteps(diff).every(isUnchecked)) {
      note("\nOnly your own commands are left. They run every time, unless their own check says otherwise.");
    }

    const args = ["dry-run", "yes", "force", "verbose", "packages-only", "skip-refresh", "no-log"].filter(flag).map((name) => `--${name}`);
    if (log !== undefined) args.push("--log", log);
    // The script gets the full plan: it knows itself what --packages-only leaves out.
    const { exitCode, results } = await runPlan(full, args, { stdoutToStderr: flag("json") });
    report(exitCode, results);
    return exitCode;
  },
};
