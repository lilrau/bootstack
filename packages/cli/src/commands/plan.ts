import { countItems, DISTROS, generateScript } from "@bootstack/core";
import process from "node:process";
import type { Command } from "../args";
import { writeOutput } from "../files";
import { screenOf, suggest } from "../layout";
import { EXIT, note, plural, print, printJson, warn } from "../output";
import { argument } from "../program";
import { printPlan } from "../plan-view";
import { parseDistroFlag } from "../setup";
import { again, distroOption, FORCE_OPTION, JSON_OPTION, openPlan, outputOption, planJson } from "./shared";

export const plan: Command = {
  name: "plan",
  group: "Build",
  usage: "<setup> [options]",
  summary: "Show what a setup installs, from where and why",
  options: {
    distro: distroOption(),
    commands: { short: "c", help: "Also show the exact commands of every task" },
    json: JSON_OPTION,
  },
  examples: ["bootstack plan my-setup.json", "bootstack plan base+gaming --distro fedora", "bootstack plan my-setup.json --commands"],
  positionals: { min: 1, max: 1, kind: "setup" },
  async run({ positionals: [input = ""], value, flag }) {
    const { setup, plan: result } = await openPlan(input, parseDistroFlag(value("distro")));
    if (flag("json")) printJson(planJson(setup.profile, result));
    else printPlan(screenOf(), setup.profile, result, { commands: flag("commands"), again: again(input) });
    return EXIT.ok;
  },
};

export const generate: Command = {
  name: "generate",
  group: "Build",
  usage: "<setup> [options]",
  summary: "Write the install script of a setup",
  options: {
    distro: distroOption(),
    output: outputOption("Write to this file instead of stdout, and make it executable"),
    "dry-run": { short: "n", help: "Show the plan and what would be written, without writing" },
    force: FORCE_OPTION,
  },
  examples: ["bootstack generate my-setup.json -o setup.sh", "bootstack generate sysadmin --distro debian > setup.sh"],
  positionals: { min: 1, max: 1, kind: "setup" },
  async run({ positionals: [input = ""], value, flag }) {
    const { setup, plan: result } = await openPlan(input, parseDistroFlag(value("distro")));
    const script = generateScript(result);
    const output = value("output");
    if (flag("dry-run")) {
      printPlan(screenOf(), setup.profile, result, { again: again(input) });
      print(`\nWould write ${plural(script.split("\n").length - 1, "line")} to ${output ?? "stdout"}. Nothing was written.`);
      return EXIT.ok;
    }
    if (output === undefined) {
      process.stdout.write(script);
      return EXIT.ok;
    }
    writeOutput(output, script, { force: flag("force"), executable: true });
    note(`Wrote ${output} for ${DISTROS[result.distro].name}: ${countItems(result.items.filter((item) => item.resolution))} to install.`);
    if (result.counts.unavailable > 0) warn(`${countItems(result.items.filter((item) => !item.resolution))} not available, listed at the top of the script`);
    suggest(screenOf(process.stderr), "Preview it with", `sh ${argument(output)} --dry-run`);
    return EXIT.ok;
  },
};
