import { countItems, createPlan, DISTROS, profileJsonSchema, type Plan, type SetupBase } from "@bootstack/core";
import process from "node:process";
import type { Command } from "../args";
import { writeOutput } from "../files";
import { grid, heading, screenOf, type Row } from "../layout";
import { EXIT, plural, printJson } from "../output";
import { unavailableRows } from "../plan-view";
import { formatIssue, parseDistroFlag, readSetup } from "../setup";
import { distroOption, JSON_OPTION, outputOption } from "./shared";

/** "12 apps, using 2 stacks, 3 steps" */
export function describeContents(plan: Plan, stacks: number): string {
  return [
    `${countItems(plan.items)}${stacks > 0 ? `, using ${plural(stacks, "stack")}` : ""}`,
    ...(plan.steps.length > 0 ? [plural(plan.steps.length, "step")] : []),
  ].join(", ");
}

/** Every setup it builds on, below the one that names it. */
const baseRows = (bases: readonly SetupBase[], depth = 0): Row[] =>
  bases.flatMap(({ file, name, bases: deeper }) => [{ cells: ["  ".repeat(depth) + file, name] }, ...baseRows(deeper, depth + 1)]);

export const validate: Command = {
  name: "validate",
  group: "Build",
  usage: "<setup> [options]",
  summary: "Check a setup against the format and a distro",
  options: {
    distro: distroOption("Check it for this distro instead of the one in the setup"),
    strict: { help: "Fail if anything is unknown or not available on the distro" },
    json: JSON_OPTION,
  },
  examples: ["bootstack validate my-setup.json", "bootstack validate my-setup.json --distro alpine --strict"],
  positionals: { min: 1, max: 1, kind: "setup" },
  async run({ positionals: [input = ""], value, flag }) {
    const distro = parseDistroFlag(value("distro"));
    const { result, label, bases } = await readSetup(input, distro);
    const screen = screenOf();
    if (!result.ok) {
      if (flag("json")) printJson({ valid: false, errors: result.errors });
      else {
        screen.line(screen.paint("red", `${label}: not a valid setup`));
        for (const issue of result.errors) screen.line(`  ${formatIssue(issue)}`);
      }
      return EXIT.invalidSetup;
    }
    const { profile, warnings } = result;
    const plan = createPlan(profile, distro);
    const items = plan.items.filter((item) => item.status === "unavailable");
    const steps = plan.steps.filter((step) => step.status === "unavailable");
    const replaced = plan.items.filter((item) => item.reason.code === "override-unavailable");
    if (flag("json")) {
      printJson({
        valid: true,
        distro: plan.distro,
        bases,
        counts: { stacks: profile.stacks.length, packages: plan.items.length, steps: plan.steps.length },
        warnings,
        unavailable: items.map((item) => ({ id: item.id, reason: item.reason.text })),
        unavailableSteps: steps.map((step) => ({ key: step.key, reason: step.reason })),
        replacedSources: replaced.map((item) => ({ id: item.id, reason: item.reason.text })),
      });
    } else {
      screen.line(`${screen.paint("green", `${label}: valid setup`)}, format version ${profile.version}`);
      screen.line(`  ${describeContents(plan, profile.stacks.length)}`);
      screen.line(`  ${plan.counts.ready} of ${plan.items.length} can be installed on ${DISTROS[plan.distro].name}`);
      if (bases.length > 0) {
        heading(screen, "Builds on");
        grid(screen, baseRows(bases), { max: 60, styles: [undefined, "dim"] });
      }
      const issues = warnings.map(({ file, path, message }) => [[file, path].filter(Boolean).join(": "), message]);
      for (const rows of [issues, unavailableRows(plan), replaced.map((item) => [item.name, item.reason.text])]) {
        if (rows.length === 0) continue;
        screen.line();
        grid(screen, rows.map((cells) => ({ cells })), { ...(rows === issues ? { max: 60 } : {}), styles: [undefined, "dim"] });
      }
    }
    return flag("strict") && items.length + steps.length + warnings.length > 0 ? EXIT.failed : EXIT.ok;
  },
};

export const schema: Command = {
  name: "schema",
  group: "Other",
  usage: "[options]",
  summary: "Print the JSON Schema of the setup format",
  options: { output: outputOption("Write to this file, replacing it") },
  examples: ["bootstack schema > setup.schema.json"],
  positionals: { min: 0, max: 0 },
  async run({ value }) {
    const text = `${JSON.stringify(profileJsonSchema(), null, 2)}\n`;
    const output = value("output");
    if (output === undefined) process.stdout.write(text);
    else writeOutput(output, text, { force: true });
    return EXIT.ok;
  },
};
