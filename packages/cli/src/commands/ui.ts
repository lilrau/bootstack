import { completePath, DEFAULT_WEB_URL, DISTROS, retarget, type DistroId } from "@bootstack/core";
import process from "node:process";
import type { Command } from "../args";
import { CliError, EXIT } from "../output";
import { PROGRAM } from "../program";
import { formatIssue, loadSetup, parseDistroFlag, type LoadedSetup } from "../setup";
import { currentDistro } from "../system";
import { runTui, type TuiOptions } from "../tui";
import { distroOption, WEB_URL_OPTION, webUrl } from "./shared";

/** The full-screen app reads keys and draws, so both ends have to be a terminal. */
export const hasTerminal = (): boolean => process.stdin.isTTY === true && process.stdout.isTTY === true && process.env.TERM !== "dumb";

/**
 * Where saving goes. The app edits complete setups, so a file that builds on
 * others stays as it is, or what they share would become a copy.
 */
function placeToSave({ path, bases }: LoadedSetup): Pick<TuiOptions, "path" | "apart"> {
  if (path === undefined) return {};
  if (bases.length === 0) return { path };
  return { apart: { path: completePath(path), why: `${path} builds on ${bases.map(({ file }) => file).join(", ")} and stays as it is. Saving makes a complete setup` } };
}

/** Opens the full-screen app, with a setup or empty, and ends the process with it. */
export async function openApp({ input, distro, url }: { input?: string; distro?: DistroId; url?: string } = {}): Promise<never> {
  const machine = currentDistro();
  const here = machine?.target ?? undefined;
  const setup = input === undefined ? null : await loadSetup(input, distro ?? here ?? "ubuntu");
  const target = distro ?? setup?.profile.distro ?? here ?? "ubuntu";
  const unsupported = !here && distro === undefined && !setup;
  const place = setup ? placeToSave(setup) : {};
  const code = await runTui({
    ...(setup ? { profile: retarget(setup.profile, target) } : {}),
    ...place,
    distro: target,
    machine: here ?? null,
    // Written to the terminal they would be behind the app until it closes.
    notices: [
      ...(place.apart ? [place.apart.why] : []),
      ...(setup?.warnings ?? []).map(formatIssue),
      ...(unsupported ? [`${machine?.prettyName ?? "This system"} is not supported, so this shows ${DISTROS[target].name}. Press d for another distro`] : []),
    ],
    webUrl: url ?? webUrl(undefined),
  });
  // Package managers that are still answering would keep the process alive with nothing on screen.
  process.exit(code);
}

export const ui: Command = {
  name: "ui",
  aliases: ["tui"],
  group: "Build",
  usage: "[setup] [options]",
  summary: "Build, compare and install in a full-screen app",
  options: { distro: distroOption("Distro to build for (default: the one in the setup, or this machine)"), "web-url": { ...WEB_URL_OPTION, help: `BootStack site for share links (default: ${DEFAULT_WEB_URL})` } },
  examples: ["bootstack", "bootstack ui my-setup.json", "bootstack ui base+gaming --distro fedora"],
  positionals: { min: 0, max: 1, kind: "setup" },
  async run({ positionals: [input], value }) {
    const distro = parseDistroFlag(value("distro"));
    if (!hasTerminal()) {
      throw new CliError("The full-screen app needs a terminal", EXIT.usage, [`Without one, use the commands plan, diff and apply. See: ${PROGRAM} --help`]);
    }
    return openApp({ ...(input === undefined ? {} : { input }), ...(distro ? { distro } : {}), url: webUrl(value("web-url")) });
  },
};
