import { buildScan, comparePlan, createPlan, diffProfiles, DISTROS, mergeProfiles, notInPlan, retarget, SOURCE_TYPES, type DistroId, type Plan, type Profile, type ProfileChange } from "@bootstack/core";
import type { Command, Context } from "../args";
import { differs, isUnchecked, pendingSteps, printMachineDiff } from "../diff-view";
import { grid, heading, kindLabel, legend, screenOf, sourceMark, suggest, title, type Row, type Screen, type Tally } from "../layout";
import { collectMachine } from "../machine";
import { EXIT, marks, note, padEnd, plural, printJson, truncate, visibleWidth, warn } from "../output";
import { PROGRAM } from "../program";
import { loadSetup, parseDistroFlag, warnIssues } from "../setup";
import { collectScan, currentDistro, requireCurrentDistro } from "../system";
import { again, distroOption, JSON_OPTION, openPlan } from "./shared";

async function withMachine(input: string, { flag, value }: Context): Promise<boolean> {
  const target = parseDistroFlag(value("distro")) ?? requireCurrentDistro().id;
  const { setup, plan } = await openPlan(input, target);
  const [machine, { input: scanned, warnings }] = await Promise.all([collectMachine(plan), collectScan(target)]);
  // Both ask flatpak and snap, so they may say the same.
  for (const warning of new Set([...machine.warnings, ...warnings])) warn(warning);
  const diff = comparePlan(plan, machine);
  const extras = notInPlan(plan, buildScan(scanned));
  if (flag("json")) {
    const unchecked = pendingSteps(diff).filter(isUnchecked).length;
    printJson({
      setup: plan.profileName,
      distro: target,
      counts: { ...diff.counts, stepsMissing: diff.counts.stepsMissing - unchecked, stepsUnchecked: unchecked },
      items: diff.items.map(({ item, status, source, packages, partial }) => ({
        id: item.id,
        kind: item.kind,
        name: item.name,
        status,
        source: item.resolution?.source ?? null,
        packages: item.resolution?.packages ?? [],
        ...(source ? { installed: { source, packages } } : {}),
        ...(partial ? { partial } : {}),
        ...(item.resolution ? {} : { reason: item.reason.text }),
      })),
      steps: diff.steps.map(({ step, status }) => ({
        key: step.key,
        title: step.title,
        status: status === "missing" && isUnchecked(step) ? "unchecked" : status,
        ...(step.reason ? { reason: step.reason } : {}),
      })),
      extras: { apps: extras.matched, packages: extras.custom },
    });
    return differs(diff);
  }
  if (setup.profile.distro !== target) note(`This setup was made for ${DISTROS[setup.profile.distro].name}. Comparing its ${DISTROS[target].name} version.\n`);
  const system = currentDistro()?.prettyName ?? DISTROS[target].name;
  printMachineDiff(screenOf(), { plan, diff, extras, system, all: flag("all"), again: again(input) });
  return differs(diff);
}

// ---- Two setups

interface Side {
  /** Name of the setup, or its file when both have the same name. */
  name: string;
  profile: Profile;
  plan: Plan;
}

type Kind = Tally["kind"];
/** `null` for what the distro cannot have. */
type Contents = ReadonlyMap<string, Kind | null>;

const contentsOf = (plan: Plan): Contents =>
  new Map<string, Kind | null>([
    ...plan.items.map((item): [string, Kind | null] => [item.key, item.resolution?.source ?? null]),
    ...plan.steps.map((step): [string, Kind | null] => [step.key, step.status === "ready" ? "setup" : null]),
  ]);

/** Both setups above each other, one column per package, each in the color of its own source. A hollow cell is what that side lacks. */
function printPair(screen: Screen, [first, second]: readonly [Side, Side]): void {
  const [a, b] = [contentsOf(first.plan), contentsOf(second.plan)];
  const everything = new Map([...a, ...b]);
  const columns = ([...SOURCE_TYPES, "setup", null] as const).flatMap((kind, index) => {
    const keys = [...everything].filter(([, value]) => value === kind).map(([key]) => key);
    // What both have comes first, so the differences stand together.
    const rank = (key: string) => (a.has(key) && b.has(key) ? 0 : a.has(key) ? 1 : 2);
    keys.sort((left, right) => rank(left) - rank(right));
    return keys.length > 0 ? [...(index > 0 ? [null] : []), ...keys.map((key) => ({ key, kind }))] : [];
  });
  const label = Math.min(20, Math.max(visibleWidth(first.name), visibleWidth(second.name)));
  const width = screen.width - label - 2;
  const draw = (side: Contents, column: { key: string; kind: Kind | null }) => {
    const kind = side.get(column.key) ?? (side.has(column.key) ? null : column.kind);
    return kind ? sourceMark(screen, kind, side.has(column.key)) : screen.paint("dim", side.has(column.key) ? marks().cell : marks().hollow);
  };
  for (let start = 0; start < columns.length; start += width) {
    if (start > 0) screen.line();
    for (const [name, side] of [[first.name, a], [second.name, b]] as const) {
      const cells = columns.slice(start, start + width).map((column) => (column ? draw(side, column) : " "));
      screen.line(`${padEnd(truncate(name, label), label)}  ${cells.join("")}`);
    }
  }
  legend(
    screen,
    ([...SOURCE_TYPES, "setup"] as const).flatMap((kind) => {
      const count = [...everything.keys()].filter((key) => a.get(key) === kind || b.get(key) === kind).length;
      return count > 0 ? [{ kind, filled: count, hollow: 0 }] : [];
    }),
    first.plan.distro === second.plan.distro ? { distro: first.plan.distro } : {},
  );
}

function printChanges(screen: Screen, sides: readonly [Side, Side], changes: readonly ProfileChange[], next: string | null): void {
  const [from, to] = sides;
  title(screen, `${from.name} and ${to.name}`, changes.length === 0 ? "no differences" : plural(changes.length, "difference"));
  printPair(screen, sides);
  const groups: [string, ProfileChange["change"], Side][] = [
    [`Only in ${from.name}`, "removed", from],
    [`Only in ${to.name}`, "added", to],
    ["Different", "changed", to],
  ];
  for (const [text, change, { plan }] of groups) {
    const entries = changes.filter((entry) => entry.change === change);
    if (entries.length === 0) continue;
    heading(screen, text, `(${entries.length})`);
    const contents = contentsOf(plan);
    const mark = ({ key }: ProfileChange) => {
      const kind = contents.get(key);
      return kind ? sourceMark(screen, kind) : contents.has(key) ? screen.paint("dim", marks().hollow) : " ";
    };
    if (change === "changed") {
      grid(screen, entries.map((entry) => ({ mark: mark(entry), cells: [entry.name, entry.detail] })), { styles: [undefined, "dim"] });
      continue;
    }
    const isStep = ({ key }: ProfileChange) => plan.steps.some((step) => step.key === key);
    const rows = entries.filter((entry) => !isStep(entry)).map((entry): Row => {
      const resolution = plan.items.find((item) => item.key === entry.key)?.resolution;
      return { mark: mark(entry), cells: [entry.name, resolution ? kindLabel(resolution.source, plan.distro) : "not available", resolution?.packages.join(" ") ?? ""] };
    });
    grid(screen, rows, { styles: [undefined, undefined, "dim"] });
    grid(screen, entries.filter(isStep).map((entry) => ({ mark: mark(entry), cells: [entry.name] })));
  }
  if (next === null) return;
  screen.line();
  suggest(screen, "To have both", next);
}

async function withSetup(first: string, second: string, { flag, value }: Context): Promise<boolean> {
  const distro = parseDistroFlag(value("distro"));
  const load = async (input: string, fallback: DistroId | undefined) => {
    const setup = await loadSetup(input, fallback);
    warnIssues(setup.warnings);
    return { label: setup.label, profile: distro ? retarget(setup.profile, distro) : setup.profile };
  };
  const from = await load(first, distro);
  // A stack has no distro of its own, so it takes the one of the setup it is compared with.
  const to = await load(second, distro ?? from.profile.distro);
  const changes = diffProfiles(from.profile, to.profile);
  if (flag("json")) {
    const describe = ({ profile }: typeof from) => ({ name: profile.name, distro: profile.distro });
    printJson({ from: describe(from), to: describe(to), changes });
    return changes.length > 0;
  }
  const sameName = from.profile.name === to.profile.name;
  const side = ({ label, profile }: typeof from): Side => ({ name: sameName ? label : profile.name, profile, plan: createPlan(profile) });
  // Merging keeps the choices of the first one, so there may be nothing it could add.
  const merged = mergeProfiles(from.profile, to.profile);
  const useful = [from, to].every(({ profile }) => diffProfiles(merged, profile).length > 0);
  printChanges(screenOf(), [side(from), side(to)], changes, useful ? `${PROGRAM} merge ${again(first)} ${again(second)} -o merged.json` : null);
  return changes.length > 0;
}

export const diff: Command = {
  name: "diff",
  aliases: ["status", "compare"],
  group: "This machine",
  usage: "<setup> [other setup] [options]",
  summary: "Compare a setup with this machine, or with another setup",
  options: {
    distro: distroOption("Treat this machine as this distro instead of detecting it"),
    all: { short: "a", help: "List everything that only this machine has" },
    "exit-code": { help: "Exit with 1 when something is missing or different" },
    json: JSON_OPTION,
  },
  examples: ["bootstack diff my-setup.json", "bootstack diff laptop.json desktop.json", "bootstack diff my-setup.json --exit-code"],
  positionals: { min: 1, max: 2, kind: "setup" },
  async run(context) {
    const [first = "", second] = context.positionals;
    const different = second === undefined ? await withMachine(first, context) : await withSetup(first, second, context);
    return different && context.flag("exit-code") ? EXIT.failed : EXIT.ok;
  },
};
