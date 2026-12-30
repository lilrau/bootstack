import { analyze, countItems, DISTROS, packageText, type Action, type Fix, type Insight, type Plan, type PlanDiff, type PlanItem, type PlanStage, type Profile, type StageTask } from "@bootstack/core";
import { cellBar, columnsOfNames, grid, heading, legend, paragraph, sourceMark, suggest, tallyPlan, title, type Row, type Screen } from "./layout";
import { marks, plural, visibleWidth, wrap, type Style } from "./output";
import { PROGRAM } from "./program";
import { commandExists } from "./system";

/** Items and steps that this distro cannot have, with the reason. */
export function unavailableRows(plan: Plan): string[][] {
  return [
    ...plan.items.filter((item) => !item.resolution).map((item) => [item.name, item.reason.text]),
    ...plan.steps.filter((step) => step.status === "unavailable").map((step) => [step.title, step.reason ?? ""]),
  ];
}

export function planFacts(plan: Plan): string {
  const steps = plan.steps.filter((step) => step.status === "ready").length;
  const missing = unavailableRows(plan).length;
  return [
    DISTROS[plan.distro].name,
    countItems(plan.items.filter((item) => item.resolution)),
    ...(steps > 0 ? [plural(steps, "step")] : []),
    ...(missing > 0 ? [`${missing} not available`] : []),
  ].join(", ");
}

// ---- Commands

/** Splits a command at the spaces outside of quotes. */
const wordsOf = (command: string) => command.match(/(?:'[^']*'|\\.|[^\s'\\])+/g) ?? [command];

/** Continues long commands with a backslash, so what is on screen can still be pasted. Pipes get one line per command. */
function commandLines(screen: Screen, command: string, indent: number): string[] {
  const width = screen.width - indent - 2;
  if (!screen.live || visibleWidth(command) <= width) return [command];
  const lines: string[] = [];
  let line = "";
  for (const word of wordsOf(command)) {
    if (line !== "" && visibleWidth(line) + visibleWidth(word) + 3 > width) {
      lines.push(`${line} \\`);
      line = `  ${word}`;
    } else line = line === "" ? word : `${line} ${word}`;
  }
  return [...lines, line];
}

function printAction(screen: Screen, action: Action, indent: number): void {
  const space = " ".repeat(indent);
  if (action.type === "write") {
    screen.line(`${space}${screen.paint("dim", "write")} ${action.path}`);
    for (const line of action.content.split("\n")) {
      // The bar marks the real lines of the file. What a narrow terminal breaks goes without one.
      const [first = "", ...more] = screen.live ? wrap(line, screen.width - indent - 4) : [line];
      screen.line(`${space}  ${screen.paint("dim", marks().bar)} ${first}`);
      for (const part of more) screen.line(`${space}    ${part}`);
    }
    return;
  }
  const [first = "", ...more] = commandLines(screen, action.command, indent);
  screen.line(`${space}${screen.paint("dim", "$")} ${first}`);
  for (const line of more) screen.line(`${space}  ${line}`);
}

// ---- Stages

const REASONED: ReadonlySet<PlanItem["reason"]["code"]> = new Set(["override", "override-unavailable", "fallback", "avoids-caveat"]);
const INDENT = 3;

/** The apps of a stage. Those that share a reason stand together under it. */
function printPackages(screen: Screen, items: readonly PlanItem[]): void {
  const groups = new Map<string, PlanItem[]>();
  for (const item of [...items].sort((a, b) => Number(REASONED.has(a.reason.code)) - Number(REASONED.has(b.reason.code)))) {
    if (item.kind === "custom") continue;
    const reason = REASONED.has(item.reason.code) ? item.reason.text : "";
    groups.set(reason, [...(groups.get(reason) ?? []), item]);
  }
  const width = Math.max(0, ...[...groups.values()].flat().map((item) => visibleWidth(item.name)));
  for (const [reason, members] of groups) {
    if (reason) paragraph(screen, reason, { indent: INDENT + 2, style: "dim" });
    const rows = members.map((item): Row => ({ mark: sourceMark(screen, item.resolution?.source ?? "native"), cells: [item.name, item.resolution ? packageText(item.resolution, { fullAddress: true }) : ""] }));
    grid(screen, rows, { indent: INDENT, min: width, styles: [undefined, "dim"] });
  }
  const own = items.filter((item) => item.kind === "custom");
  if (own.length === 0) return;
  paragraph(screen, "Packages you named yourself", { indent: INDENT + 2, style: "dim" });
  columnsOfNames(screen, own.map((item) => item.name), { indent: INDENT, mark: sourceMark(screen, own[0]?.resolution?.source ?? "native") });
}

function printTask(screen: Screen, task: Pick<StageTask, "title" | "condition">, mark = ""): void {
  const rest = task.condition ? `  ${screen.paint("dim", task.condition)}` : "";
  const indent = INDENT + (mark ? 0 : 2);
  const fits = visibleWidth(task.title) + visibleWidth(rest) + INDENT + 2 <= screen.width;
  if (fits) screen.line(`${" ".repeat(indent)}${mark ? `${mark} ` : ""}${task.title}${rest}`);
  else {
    grid(screen, [{ ...(mark ? { mark } : {}), cells: [task.title] }], { indent });
    if (task.condition) paragraph(screen, task.condition, { indent: INDENT + 2, style: "dim" });
  }
}

function printStage(screen: Screen, plan: Plan, stage: PlanStage, number: number, commands: boolean): void {
  screen.line();
  screen.line(`${screen.paint("bold", `${number}  ${stage.title}`)}`);
  const actions = (task: StageTask) => {
    if (commands) for (const action of task.actions) printAction(screen, action, INDENT + 4);
  };
  if (stage.id === "setup") {
    for (const task of stage.tasks) {
      printTask(screen, task, sourceMark(screen, "setup"));
      const step = plan.steps.find((entry) => entry.key === task.id);
      // What a command is called says nothing about what it does.
      if (step?.step.type === "command" && step.step.name && !commands) paragraph(screen, `$ ${step.step.run}`, { indent: INDENT + 2, style: "dim" });
      for (const text of step?.notices ?? []) paragraph(screen, text, { indent: INDENT + 2, style: "yellow" });
      actions(task);
    }
    return;
  }
  // Tasks that bring packages are named after the stage; the others prepare for them.
  const brings = (task: StageTask) => task.id === stage.id || task.id.startsWith(`${stage.id}:`);
  for (const task of stage.tasks) {
    if (brings(task)) continue;
    printTask(screen, task);
    actions(task);
  }
  const packages = stage.tasks.filter(brings);
  if (packages.length === 0) return;
  const keys = new Set(packages.flatMap((task) => task.items));
  printPackages(screen, plan.items.filter((item) => keys.has(item.key)));
  if (!commands) return;
  for (const task of packages) {
    printTask(screen, task);
    actions(task);
  }
}

// ---- Around the stages

/** The same warning often belongs to several apps. */
function printNotices(screen: Screen, plan: Plan): void {
  const byText = new Map<string, string[]>();
  for (const item of plan.items) for (const text of item.notices) byText.set(text, [...(byText.get(text) ?? []), item.name]);
  if (byText.size === 0) return;
  heading(screen, "Good to know");
  grid(screen, [...byText].map(([text, names]) => ({ cells: [names.length > 2 ? `${names[0] ?? ""} and ${names.length - 1} more` : names.join(", "), text] })), { styles: [undefined, "dim"] });
}

const SEVERITY: Record<Insight["kind"], { style: Style; mark: (set: ReturnType<typeof marks>) => string }> = {
  conflict: { style: "red", mark: (set) => set.bad },
  improve: { style: "yellow", mark: () => "!" },
  finish: { style: "bold", mark: (set) => set.arrow.slice(-1) },
};

/** Two ways out are a choice. More than that are the first one, in parts. */
export const fixList = (fixes: readonly Fix[]): string =>
  fixes
    .slice(0, fixes.length > 2 ? 1 : 2)
    .map((fix) => fix.label)
    .join(" / ");

export function printInsights(screen: Screen, insights: readonly Insight[], again: string): void {
  if (insights.length === 0) return;
  heading(screen, "Worth a look");
  for (const { kind, title: text, why, fixes } of insights) {
    const { style, mark } = SEVERITY[kind];
    grid(screen, [{ mark: screen.paint(style, mark(marks())), cells: [text] }]);
    paragraph(screen, why, { indent: 4, style: "dim" });
    if (fixes.length > 0) paragraph(screen, `Fix: ${fixList(fixes)}`, { indent: 4 });
  }
  if (insights.every(({ fixes }) => fixes.length === 0)) return;
  screen.line();
  suggestFixes(screen, insights, again, 2);
}

/** Fixes are buttons in the full-screen app, so that is where they lead. */
export function suggestFixes(screen: Screen, insights: readonly Insight[], again: string, indent = 0): void {
  if (insights.some(({ fixes }) => fixes.length > 0)) suggest(screen, "Apply these fixes in the full-screen app", `${PROGRAM} ui ${again}`, { indent });
}

export interface PlanViewOptions {
  commands?: boolean;
  /** How to write this setup in a suggested command. */
  again?: string;
}

/** The whole plan: totals, one cell per package, and the stages in the order they run. */
export function printPlan(screen: Screen, profile: Profile, plan: Plan, { commands = false, again = "<setup>" }: PlanViewOptions = {}): void {
  title(screen, plan.profileName, planFacts(plan));
  if (plan.items.length === 0 && plan.steps.length === 0) {
    screen.line("\nThis setup is empty.");
    return;
  }
  const tallies = tallyPlan(plan);
  if (tallies.length > 0) {
    cellBar(screen, tallies);
    legend(screen, tallies, { distro: plan.distro });
    plan.stages.forEach((stage, index) => printStage(screen, plan, stage, index + 1, commands));
  }
  printNotices(screen, plan);
  const missing = unavailableRows(plan);
  if (missing.length > 0) {
    heading(screen, `Not available on ${DISTROS[plan.distro].name}`);
    grid(screen, missing.map((cells) => ({ mark: screen.paint("dim", marks().hollow), cells })), { styles: [undefined, "dim"] });
  }
  printInsights(screen, analyze(profile, plan), again);
}

const sentence = (text: string) => (/[.?!]$/.test(text) ? text : `${text}.`);

/** What still goes wrong on a machine in this state. A conflict between things that are already there is settled. */
export function openConflicts(insights: readonly Insight[], diff?: PlanDiff): Insight[] {
  const present = new Set([
    ...(diff?.items ?? []).flatMap(({ item, status }) => (status === "present" ? [item.key] : [])),
    ...(diff?.steps ?? []).flatMap(({ step, status }) => (status === "present" ? [step.key] : [])),
  ]);
  return insights.filter(({ kind, id, items }) => {
    if (kind !== "conflict") return false;
    const shell = /^shell-missing:(.+)/.exec(id)?.[1];
    if (diff && shell !== undefined && commandExists(shell)) return false;
    return items.length === 0 || !items.every((key) => present.has(key));
  });
}

/** Conflicts in one line each, for commands that go ahead anyway. */
export const conflictLines = (conflicts: readonly Insight[]): string[] =>
  conflicts
    .map(({ title: text, why, fixes }) => [sentence(text), sentence(why), ...(fixes.length > 0 ? [`Fix: ${fixList(fixes)}`] : [])].join(" "));
