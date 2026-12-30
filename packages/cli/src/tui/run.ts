import { buildScan } from "@bootstack/core";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { CliError, EXIT } from "../output";
import { writeOutput } from "../files";
import { collectMachine, collectSteps } from "../machine";
import { basesOf } from "../setup";
import { collectScan } from "../system";
import { askedAbout, wholePlan, type Effect, type Event, type Found } from "./state";

/** What happens outside of the state: files and questions to this machine. */

const messageOf = (error: unknown): string => {
  if (error instanceof CliError) return [error.message, ...error.details].join(". ");
  return error instanceof Error ? error.message : String(error);
};

/** Asks the package managers, without root and without changing anything. */
export async function look({ profile, distro, known }: Extract<Effect, { type: "look" }>): Promise<Event> {
  try {
    const { input, warnings, failed } = known ? { input: null, warnings: known.warnings, failed: false } : await collectScan(distro);
    // Without a list the machine would look empty, and everything in the setup missing.
    if (failed) throw new CliError("Could not find out what is installed", EXIT.failed, warnings);
    const scan = known?.scan ?? buildScan(input ?? { distro });
    const plan = wholePlan(profile, distro, scan);
    const [machine, steps] = await Promise.all([collectMachine(plan), collectSteps(distro, new Set(scan.matched.map((entry) => entry.id)))]);
    // Both ask flatpak and snap, so they may say the same.
    const found: Found = { machine, scan, steps, warnings: [...new Set([...warnings, ...machine.warnings])], asked: askedAbout(plan) };
    return { type: "found", found };
  } catch (error) {
    return { type: "not-found", error: messageOf(error) };
  }
}

const expandHome = (path: string): string => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

const contentOf = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

/**
 * Writes files, and asks before it replaces one. Only the file of the setup needs
 * no question, as long as it still is what the app read or wrote there itself.
 */
export function fileWriter(opened: string | null): (effect: Extract<Effect, { type: "write" }>) => Event {
  const targetOf = (path: string) => resolve(expandHome(path));
  let own = opened === null ? null : { target: targetOf(opened), content: contentOf(targetOf(opened)) };
  return ({ request, files, replace }) => {
    const targets = files.map((file) => ({ ...file, target: targetOf(file.path) }));
    const isOwn = (target: string) => request.what === "setup" && own?.target === target && own.content === contentOf(target);
    const existing = targets.filter(({ target }) => existsSync(target) && !isOwn(target)).map((file) => file.path);
    if (existing.length > 0 && !replace) return { type: "exists", request, existing, bases: existing.flatMap((path) => basesOf(targetOf(path))) };
    try {
      for (const file of targets) {
        writeOutput(file.target, file.content, { force: true, executable: file.executable });
        if (request.what === "setup") own = file;
      }
      return { type: "written", request };
    } catch (error) {
      return { type: "not-written", request, error: messageOf(error) };
    }
  };
}
