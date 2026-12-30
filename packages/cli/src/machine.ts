import {
  DEFAULT_DOTFILES_DIRECTORY,
  DISTROS,
  findService,
  packagesToCheck,
  SERVICES,
  serviceUnit,
  SHELLS,
  STEP_TYPES,
  stepKey,
  type DistroId,
  type MachineState,
  type Plan,
  type PlanStep,
  type Step,
} from "@bootstack/core";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { capture, commandExists, describeFailure, installedScripts, readSystemFile, SNAP_TIMEOUT } from "./system";

const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** Asks the same questions as `native_present` in the generated script, for many names at once. */
async function nativePackages(plan: Plan): Promise<Set<string>> {
  const names = packagesToCheck(plan);
  const { manager } = DISTROS[plan.distro];
  if (names.length === 0) return new Set();
  const answered = (await Promise.all(chunk(names, 200).map(async (some): Promise<string[]> => {
    switch (manager) {
      case "apt": {
        if (!commandExists("dpkg-query")) return [];
        const { stdout } = await capture("dpkg-query", ["-W", "-f", "${Package}\\t${db:Status-Status}\\n", ...some]);
        return lines(stdout).flatMap((line) => (line.endsWith("\tinstalled") ? [line.split("\t")[0] ?? ""] : []));
      }
      case "pacman": {
        // Prints the ones that are missing.
        if (!commandExists("pacman")) return [];
        const missing = new Set(lines((await capture("pacman", ["-T", ...some])).stdout));
        return some.filter((name) => !missing.has(name));
      }
      case "dnf":
      case "zypper": {
        if (!commandExists("rpm")) return [];
        const { stdout } = await capture("rpm", ["-q", "--whatprovides", ...some]);
        const missing = new Set(lines(stdout).flatMap((line) => /^no package provides (\S+)$/.exec(line)?.[1] ?? []));
        return stdout.trim() === "" ? [] : some.filter((name) => !missing.has(name));
      }
      case "apk": {
        if (!commandExists("apk")) return [];
        const found = new Set(lines((await capture("apk", ["info", "-e", ...some])).stdout));
        return some.filter((name) => found.has(name));
      }
    }
  }))).flat();
  return new Set(answered);
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

// ---- Accounts and services

/** Whose account the steps change: with sudo, the person behind it. */
function accountName(): string {
  if (process.env.SUDO_USER) return process.env.SUDO_USER;
  try {
    return userInfo().username;
  } catch {
    // Containers often run as a user that has no entry in /etc/passwd.
    return process.env.USER ?? "";
  }
}

const groupsOf = async (user: string): Promise<string[]> => (await capture("id", ["-nG", user])).stdout.trim().split(/\s+/);

function loginShell(user: string): string | undefined {
  const entry = (readSystemFile("/etc/passwd") ?? "").split("\n").find((line) => line.startsWith(`${user}:`));
  return entry?.split(":")[6]?.split("/").at(-1);
}

/** Whether a service starts at boot, whatever it does right now. */
async function startsAtBoot(unit: string, distro: DistroId, user: boolean): Promise<boolean> {
  if (distro === "alpine") {
    if (user || !commandExists("rc-update")) return false;
    const { stdout } = await capture("rc-update", ["show", "default"]);
    return lines(stdout).some((line) => line.split("|")[0]?.trim() === unit);
  }
  if (!commandExists("systemctl")) return false;
  const { stdout } = await capture("systemctl", [...(user ? ["--user"] : []), "is-enabled", unit]);
  // "static" and "indirect" also count as success, but nobody chose those.
  return stdout.trim() === "enabled";
}

/**
 * What a list of packages cannot tell about this machine: the login shell, the
 * services somebody turned on and the groups that came with them. `apps` are
 * the catalog apps found on it.
 */
export async function collectSteps(distro: DistroId, apps: ReadonlySet<string>): Promise<Step[]> {
  const user = accountName();
  const steps: Step[] = [];
  const current = loginShell(user);
  const shell = SHELLS.find((name) => name === current);
  // bash is where most distros start, so nobody chose it.
  if (shell && shell !== "bash") steps.push({ type: "shell", shell });
  const groups = new Set(await groupsOf(user));
  const found = await Promise.all(
    SERVICES.map(async (service): Promise<Step[]> => {
      const unit = service.units[distro];
      if (!unit) return [];
      const enabled = await startsAtBoot(unit, distro, service.scope === "user");
      const join = service.group !== undefined && groups.has(service.group) && (enabled || apps.has(service.app));
      return [
        ...(join && service.group ? [{ type: "group" as const, name: service.group }] : []),
        ...(enabled && !service.automatic.includes(distro) ? [{ type: "service" as const, name: service.id, ...(service.scope === "user" ? { user: true } : {}) }] : []),
      ];
    }),
  );
  // Two services may share a group.
  const unique = [...new Map([...steps, ...found.flat()].map((step) => [stepKey(step), step])).values()];
  return unique.sort((a, b) => STEP_TYPES.indexOf(a.type) - STEP_TYPES.indexOf(b.type));
}

const expandHome = (path: string) => (path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);

/** Whether a step has nothing left to do, by the same signs the script looks for. */
async function stepDone({ step }: PlanStep, plan: Plan): Promise<boolean> {
  switch (step.type) {
    case "group":
      return (await groupsOf(accountName())).includes(step.name);
    case "service": {
      const unit = serviceUnit(step, plan.distro);
      if (plan.distro === "alpine") return startsAtBoot(unit, plan.distro, false);
      if (!commandExists("systemctl")) return false;
      const scope = (step.user ?? findService(step.name)?.scope === "user") ? ["--user"] : [];
      const [enabled, active] = await Promise.all([
        capture("systemctl", [...scope, "is-enabled", "--quiet", unit]),
        capture("systemctl", [...scope, "is-active", "--quiet", unit]),
      ]);
      return enabled.ok && active.ok;
    }
    case "shell":
      return commandExists(step.shell) && loginShell(accountName()) === step.shell;
    case "dotfiles": {
      if (!commandExists("git")) return false;
      let folder = expandHome(step.directory ?? DEFAULT_DOTFILES_DIRECTORY);
      if (step.method === "chezmoi") {
        if (!commandExists("chezmoi")) return false;
        folder = (await capture("chezmoi", ["source-path"])).stdout.trim();
      }
      return folder !== "" && (await capture("git", ["-C", folder, "config", "--get", "remote.origin.url"])).stdout.trim() === step.repo;
    }
    case "command":
      // Finding out would mean running something from the setup, and looking must stay harmless.
      return false;
  }
}

export interface CollectedMachine extends MachineState {
  /** Package systems that did not answer, so what they have looks missing. */
  warnings: string[];
}

/** Looks at this machine without changing it and without root. */
export async function collectMachine(plan: Plan): Promise<CollectedMachine> {
  const warnings: string[] = [];
  const list = async (command: string, args: readonly string[], read: (text: string) => string[], timeout?: number) => {
    if (!commandExists(command)) return new Set<string>();
    const result = await capture(command, args, timeout);
    if (!result.ok) warnings.push(describeFailure(command, command, result, timeout));
    return new Set(read(result.stdout));
  };
  const [native, flatpak, snap, done] = await Promise.all([
    nativePackages(plan),
    list("flatpak", ["list", "--columns=application"], lines),
    list("snap", ["list"], (text) => lines(text).slice(1).map((line) => line.split(/\s+/)[0] ?? ""), SNAP_TIMEOUT),
    Promise.all(plan.steps.map(async (step) => ({ key: step.key, done: step.status === "ready" && (await stepDone(step, plan)) }))),
  ]);
  return {
    native,
    flatpak,
    snap,
    script: new Set(installedScripts()),
    steps: new Set(done.filter((step) => step.done).map((step) => step.key)),
    warnings,
  };
}
