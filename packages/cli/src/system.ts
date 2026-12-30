import { detectDistro, DISTROS, getApp, CATALOG, type DetectedDistro, type DistroId, type ScanInput } from "@bootstack/core";
import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { CliError, EXIT } from "./output";

/** Lets tests point system files at a fixture directory. */
function systemPath(path: string): string {
  return join(process.env.BOOTSTACK_ROOT ?? "/", path);
}

export function readSystemFile(path: string): string | null {
  try {
    return readFileSync(systemPath(path), "utf8");
  } catch {
    return null;
  }
}

export function commandExists(name: string): boolean {
  return (process.env.PATH ?? "").split(delimiter).some((directory) => {
    if (!directory) return false;
    try {
      accessSync(join(directory, name), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

export interface CommandResult {
  ok: boolean;
  /** Stopped because it took too long. */
  timedOut: boolean;
  stdout: string;
  stderr: string;
}

const TIMEOUT = 60_000;
/** snap waits a whole minute for a snapd that is not running. */
export const SNAP_TIMEOUT = 10_000;

export function capture(command: string, args: readonly string[], timeout = TIMEOUT): Promise<CommandResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, env: { ...process.env, LC_ALL: "C", LANG: "C" } },
      (error, stdout, stderr) => resolve({ ok: error === null, timedOut: error?.killed === true && error.code !== "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", stdout, stderr }),
    );
  });
}

/** The end of what a package manager complains about, which often takes two lines. */
const reasonOf = ({ stderr }: CommandResult): string => stderr.trim().split("\n").slice(-2).map((line) => line.trim()).join(" ");

/** What to tell somebody whose package manager gave no proper answer. */
export function describeFailure(label: string, command: string, result: CommandResult, timeout = TIMEOUT): string {
  if (result.timedOut) return `${label}: no answer after ${timeout / 1000} seconds, so its packages are not included`;
  const reason = reasonOf(result);
  if (result.ok) return `${label}: ${reason}`;
  return `${label}: ${command} failed${reason ? ` (${reason})` : ""}`;
}

export function currentDistro(): DetectedDistro | null {
  const content = readSystemFile("/etc/os-release") ?? readSystemFile("/usr/lib/os-release");
  return content === null ? null : detectDistro(content);
}

/** The supported distro this machine belongs to, or a clear refusal. */
export function requireCurrentDistro(): { id: DistroId; detected: DetectedDistro } {
  const detected = currentDistro();
  if (!detected) throw new CliError("Could not identify this system: /etc/os-release is missing", EXIT.notReady);
  if (!detected.target) {
    throw new CliError(`${detected.prettyName} is not supported`, EXIT.notReady, [
      `Supported: ${Object.values(DISTROS)
        .map((distro) => distro.name)
        .join(", ")} and their derivatives`,
      "If it is compatible with one of them, choose it with --distro",
    ]);
  }
  return { id: detected.target, detected };
}

export interface CollectedScan {
  input: ScanInput;
  /** Queries that failed, worth telling the user about. */
  warnings: string[];
  /** The package manager of the distro gave no list at all, so this says nothing about the machine. */
  failed: boolean;
}

/** Runs the read-only package queries for this machine. Nothing here needs root. */
export async function collectScan(distro: DistroId): Promise<CollectedScan> {
  const warnings: string[] = [];
  /** What a command prints, or null when it could not answer. Some fail and still print the whole list. */
  const query = async (label: string, command: string, args: string[], { fallback, timeout }: { fallback?: string[]; timeout?: number } = {}) => {
    if (!commandExists(command)) {
      warnings.push(`${label}: the ${command} command was not found`);
      return null;
    }
    let result = await capture(command, args, timeout);
    if (!result.ok && fallback) result = await capture(command, fallback, timeout);
    if (result.ok) return result.stdout;
    warnings.push(describeFailure(label, command, result, timeout));
    return result.stdout.trim() === "" ? null : result.stdout;
  };
  const optional = async (command: string, args: string[], timeout?: number) =>
    (commandExists(command) ? await query(command, command, args, timeout === undefined ? {} : { timeout }) : null) ?? "";

  const input: ScanInput = { distro };
  /** The packages somebody asked for, or null when nobody could tell. */
  const native = async (): Promise<string | null> => {
    switch (DISTROS[distro].manager) {
      case "apt": {
        const [chosen, base] = await Promise.all([
          query("APT", "apt-mark", ["showmanual"]),
          query("APT", "dpkg-query", ["-W", "-f", "${Package}\\t${Priority}\\t${Essential}\\n"]),
        ]);
        input.nativeBase = base ?? "";
        return chosen;
      }
      case "pacman": {
        if (!commandExists("pacman")) {
          warnings.push("Pacman: the pacman command was not found");
          return null;
        }
        const [repositories, foreign] = await Promise.all([capture("pacman", ["-Qqen"]), capture("pacman", ["-Qqem"])]);
        // pacman also exits with 1 when a list is empty, but then it says nothing.
        const wrong = [repositories, foreign].filter((result) => result.timedOut || result.stderr.trim() !== "");
        for (const text of new Set(wrong.map((result) => describeFailure("Pacman", "pacman", result)))) warnings.push(text);
        input.foreign = foreign.stdout;
        return wrong.includes(repositories) && repositories.stdout.trim() === "" ? null : repositories.stdout;
      }
      case "dnf": {
        const args = ["-q", "repoquery", "--userinstalled", "--qf", "%{name}\\n"];
        return query("DNF", "dnf", ["-C", ...args], { fallback: args });
      }
      case "zypper":
        // Reading what is installed needs no repository, and downloading their lists takes a minute.
        return query("Zypper", "zypper", ["--quiet", "--non-interactive", "--disable-repositories", "search", "--installed-only", "--type", "package"]);
      case "apk": {
        const world = readSystemFile("/etc/apk/world");
        if (world === null) warnings.push("APK: could not read /etc/apk/world");
        return world;
      }
    }
  };
  const [chosen, flatpak, snap] = await Promise.all([
    native(),
    optional("flatpak", ["list", "--app", "--columns=application"]),
    optional("snap", ["list"], SNAP_TIMEOUT),
  ]);
  return { input: { ...input, native: chosen ?? "", flatpak, snap, scripts: installedScripts() }, warnings, failed: chosen === null };
}

/** Catalog IDs whose official installer left its files on this machine. */
export const installedScripts = (): string[] => CATALOG.filter((app) => scriptInstalled(app.id)).map((app) => app.id);

function scriptInstalled(id: string): boolean {
  const creates = getApp(id)?.script?.creates;
  if (!creates) return false;
  return existsSync(creates.startsWith("~/") ? join(homedir(), creates.slice(2)) : systemPath(creates));
}
