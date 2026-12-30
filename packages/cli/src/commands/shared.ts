import { analyze, cleanText, completePath, createPlan, DEFAULT_WEB_URL, LIMITS, serializeProfile, type DistroId, type Plan, type Profile } from "@bootstack/core";
import process from "node:process";
import type { Option } from "../args";
import { writeOutput } from "../files";
import { screenOf, suggest } from "../layout";
import { CliError, EXIT, note, warn } from "../output";
import { argument, PROGRAM } from "../program";
import { basesOf, loadSetup, parseDistroFlag, warnIssues, type LoadedSetup } from "../setup";
import { currentDistro } from "../system";

export const distroOption = (help = "Resolve for this distro instead of the one in the setup"): Option => ({ short: "d", value: "distro", help });
export const JSON_OPTION: Option = { help: "Print machine-readable JSON" };
export const FORCE_OPTION: Option = { short: "f", help: "Replace the output file if it exists" };
export const outputOption = (help = "Write to this file instead of stdout"): Option => ({ short: "o", value: "file", help });
export const NAME_OPTION: Option = { value: "name", help: "Name for the setup" };
export const WEB_URL_OPTION: Option = { value: "url", help: `BootStack site to link to (default: ${DEFAULT_WEB_URL})` };

export async function openPlan(input: string, distro: DistroId | undefined): Promise<{ setup: LoadedSetup; plan: Plan }> {
  const setup = await loadSetup(input, distro);
  warnIssues(setup.warnings);
  return { setup, plan: createPlan(setup.profile, distro) };
}

export const planJson = (profile: Profile, plan: Plan) => ({ ...plan, insights: analyze(profile, plan) });

/** This machine's distro, for commands that only look something up. */
export const usualDistro = (flag: string | undefined): DistroId => parseDistroFlag(flag) ?? currentDistro()?.target ?? "ubuntu";

/** An input as it can be typed again. What came from stdin is gone, and links are too long to repeat. */
export const again = (input: string): string => (input === "-" || input.length > 60 ? "<setup>" : argument(input));

export const webUrl = (flag: string | undefined): string => {
  const url = flag ?? process.env.BOOTSTACK_WEB_URL ?? DEFAULT_WEB_URL;
  if (!URL.canParse(url)) throw new CliError(`"${url}" is not a valid URL`, EXIT.usage);
  return url;
};

export function renamed(profile: Profile, name: string | undefined): Profile {
  if (name === undefined) return profile;
  const text = name.trim();
  if (text === "" || text.length > LIMITS.name || cleanText(text) !== text) throw new CliError(`The name must be a single line with 1 to ${LIMITS.name} characters`, EXIT.usage);
  return { ...profile, name: text };
}

/** For commands that write what they read: what the setup builds on becomes a copy. */
export function noteComplete({ label, bases }: Pick<LoadedSetup, "label" | "bases">): void {
  if (bases.length === 0) return;
  note(`${label} builds on ${bases.map(({ file }) => file).join(", ")}. The result is complete, so later changes to ${bases.length === 1 ? "that file" : "those files"} do not reach it.`);
}

/** Writes a complete setup. In the place of one that builds on others, that takes their word and is said out loud. */
export function writeSetup(path: string, profile: Profile, force: boolean): void {
  const bases = basesOf(path).join(", ");
  if (bases !== "" && !force) {
    throw new CliError(`${path} builds on ${bases}, and the new one would not`, EXIT.failed, [
      `Choose another name, such as ${argument(completePath(path))}`,
      "Pass --force to replace it anyway",
    ]);
  }
  writeOutput(path, serializeProfile(profile), { force });
  if (bases !== "") warn(`${path} does not build on ${bases} any more. It is complete now`);
}

/** A setup goes to stdout, or to the file somebody asked for with a hint about what to do with it. */
export function deliverSetup(profile: Profile, output: string | undefined, force: boolean, next: { text: string; command: string }): void {
  if (output === undefined) {
    process.stdout.write(serializeProfile(profile));
    return;
  }
  writeSetup(output, profile, force);
  note(`Wrote ${output}.`);
  suggest(screenOf(process.stderr), next.text, `${PROGRAM} ${next.command} ${argument(output)}`);
}
