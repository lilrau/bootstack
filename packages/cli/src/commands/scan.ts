import { buildScan, describeOverLimit, overLimit, resolveApp, resolveSteps, sourcePlace, SOURCE_TYPES, type ScanResult } from "@bootstack/core";
import process from "node:process";
import type { Command } from "../args";
import { screenOf, shortList, suggest } from "../layout";
import { collectSteps } from "../machine";
import { CliError, EXIT, marks, note, plural, print, printJson, warn } from "../output";
import { argument, PROGRAM } from "../program";
import { parseDistroFlag } from "../setup";
import { collectScan, requireCurrentDistro } from "../system";
import { shareLink } from "./share";
import { deliverSetup, distroOption, FORCE_OPTION, JSON_OPTION, NAME_OPTION, outputOption, renamed, WEB_URL_OPTION } from "./shared";

const IGNORED_SHOWN = 12;

/** Apps that were recognized by another package than the setup installs: "gvim → vim". */
function describeVariants({ matched, profile }: ScanResult): string[] {
  return matched.flatMap(({ id, packages, alias }) => {
    const restored = alias ? resolveApp({ id }, profile.distro, profile.preferences).resolution?.packages : undefined;
    return restored ? [`${packages.join(" ")} ${marks().arrow} ${restored.join(" ")}`] : [];
  });
}

export const scan: Command = {
  name: "scan",
  aliases: ["snapshot", "export"],
  group: "This machine",
  usage: "[options]",
  summary: "Capture what is installed on this machine as a setup",
  options: {
    output: outputOption("Write the setup to this file instead of stdout"),
    name: NAME_OPTION,
    "with-steps": { help: "Also capture the login shell, enabled services and your groups" },
    "catalog-only": { help: "Leave out packages that are not in the BootStack catalog" },
    force: FORCE_OPTION,
    link: { help: "Print a share link instead of the setup" },
    "web-url": WEB_URL_OPTION,
    distro: distroOption("Treat this machine as this distro instead of detecting it"),
    json: { ...JSON_OPTION, help: "Print the full scan report, including ignored packages" },
  },
  examples: ["bootstack scan -o my-setup.json", "bootstack scan --with-steps -o my-setup.json", "bootstack scan --catalog-only --link"],
  positionals: { min: 0, max: 0 },
  async run({ value, flag }) {
    if (flag("json") && flag("link")) throw new CliError("--json and --link exclude each other", EXIT.usage);
    const target = parseDistroFlag(value("distro")) ?? requireCurrentDistro().id;
    const { input, warnings, failed } = await collectScan(target);
    // Half a setup looks like a whole one, and people format their machine after this.
    if (failed) throw new CliError("Could not find out what is installed, so there is no setup to save", EXIT.failed, warnings);
    for (const warning of warnings) warn(warning);
    const captured = buildScan(input, { createdAt: new Date().toISOString(), catalogOnly: flag("catalog-only") });
    const steps = flag("with-steps") ? await collectSteps(target, new Set(captured.matched.map((app) => app.id))) : [];
    const result = { ...captured, profile: { ...renamed(captured.profile, value("name")), steps } };

    const sources = SOURCE_TYPES.flatMap((source) => (result.counts[source] ? [`${result.counts[source]} from ${sourcePlace(source, target)}`] : []));
    note(`Found ${plural(result.matched.length, "catalog app")}${sources.length > 0 ? ` (${sources.join(", ")})` : ""}.`);
    const variants = describeVariants(result);
    if (variants.length > 0) {
      note(`Saved as the usual package of the app: ${shortList(variants, 12)}.`);
      note('To get exactly those back, put them under "custom" in the setup, in place of the app.');
    }
    const beyond = flag("catalog-only") ? 0 : overLimit(result.profile, result.custom).length;
    const others = plural(result.custom.length - beyond, "other package");
    note(flag("catalog-only") ? `Left out ${others}.` : `Kept ${others} by name.`);
    if (beyond > 0) warn(describeOverLimit(beyond));
    if (result.ignored.length > 0) {
      const all = flag("json") || result.ignored.length <= IGNORED_SHOWN + 1;
      note(`Ignored ${plural(result.ignored.length, "system package")}: ${shortList(result.ignored, IGNORED_SHOWN)}.${all ? "" : " See them all with --json."}`);
    }
    if (flag("with-steps")) {
      note(steps.length > 0 ? `Added ${plural(steps.length, "step")}: ${shortList(resolveSteps(steps, target).map((step) => step.title), 8)}.` : "Found no steps to add: the login shell and the services are the usual ones.");
    }

    const output = value("output");
    if (output !== undefined || !(flag("link") || flag("json"))) {
      deliverSetup(result.profile, output, flag("force"), { text: "See the plan, and what is worth a look, with", command: "plan" });
      if (output !== undefined) suggest(screenOf(process.stderr), "On the next machine, run", `${PROGRAM} apply ${argument(output)}`);
    }
    if (flag("link")) print(shareLink(result.profile, value("web-url")));
    if (flag("json")) printJson(result);
    return EXIT.ok;
  },
};
