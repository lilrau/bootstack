import { analyze, comparePlan, createPlan, DISTROS, type DistroId, type Insight } from "@bootstack/core";
import process from "node:process";
import type { Command } from "../args";
import { grid, screenOf, suggest } from "../layout";
import { collectMachine } from "../machine";
import { EXIT, marks, plural, printJson, type Style } from "../output";
import { conflictLines, openConflicts, suggestFixes, unavailableRows } from "../plan-view";
import { PROGRAM } from "../program";
import { formatIssue, readSetup } from "../setup";
import { capture, commandExists, currentDistro } from "../system";
import { again, JSON_OPTION } from "./shared";

interface Check {
  name: string;
  status: "ok" | "warn" | "fail";
  detail: string;
}

async function machineChecks(): Promise<{ checks: Check[]; distro: DistroId | null }> {
  const checks: Check[] = [];
  const add = (name: string, status: Check["status"], detail: string) => checks.push({ name, status, detail });
  const detected = currentDistro();
  const distro = detected?.target ?? null;
  if (!detected) add("Distro", "fail", "/etc/os-release is missing");
  else if (!distro) add("Distro", "fail", `${detected.prettyName} is not supported`);
  else {
    const target = DISTROS[distro];
    add(
      "Distro",
      detected.old ? "warn" : "ok",
      `${detected.prettyName}${detected.derivative ? `, uses ${target.name} packages` : ""}${
        detected.old ? `. Package names were verified on ${target.name} ${target.minVersion} and later` : ""
      }`,
    );
    const processor = (await capture("uname", ["-m"])).stdout.trim();
    if (processor !== "" && processor !== "x86_64") {
      add("Processor", "warn", `${processor}. Package names were verified on x86_64, and some apps are not built for others, most of all from Flathub and from vendors`);
    }
    const manager = target.manager === "apt" ? "apt-get" : target.manager;
    if (commandExists(manager)) add("Package manager", "ok", target.manager);
    else add("Package manager", "fail", `${manager} was not found`);
  }

  const root = process.getuid?.() === 0;
  const elevate = ["sudo", "doas"].find(commandExists);
  if (root) add("Root access", distro === "arch" ? "warn" : "ok", distro === "arch" ? "running as root, so AUR packages cannot be built" : "running as root");
  else if (elevate) add("Root access", "ok", elevate);
  else add("Root access", "fail", "install sudo or doas, or run as root");

  if (!commandExists("flatpak")) add("Flatpak", "warn", "not installed. Scripts install it when a setup needs it");
  else {
    const remotes = await capture("flatpak", ["remotes", "--columns=name"], 15_000);
    const hasFlathub = /^flathub\b/m.test(remotes.stdout);
    add("Flatpak", hasFlathub ? "ok" : "warn", hasFlathub ? "Flathub is configured" : "Flathub is missing. Scripts add it when needed");
  }
  if (distro === "arch") {
    const helper = ["yay", "paru"].find(commandExists);
    add("AUR helper", helper ? "ok" : "warn", helper ?? "none. Scripts build yay when a setup needs it");
  }
  if (distro) {
    const { snap } = DISTROS[distro];
    if (!snap.supported) add("Snap", "warn", `not available: ${snap.reason}`);
    else if (commandExists("snap")) add("Snap", "ok", "installed");
    else add("Snap", "warn", "not installed. Scripts install it when a setup needs it");
  }
  if (commandExists("curl")) add("curl", "ok", "installed");
  else add("curl", "warn", "not installed. Scripts install it when a setup needs it");
  return { checks, distro };
}

/** Whether a setup fits this machine, and what in it is going to fail. */
async function setupChecks(input: string, distro: DistroId | null): Promise<{ checks: Check[]; conflicts: Insight[] }> {
  const { result } = await readSetup(input, distro ?? undefined);
  if (!result.ok) return { checks: result.errors.map((issue): Check => ({ name: "Setup", status: "fail", detail: formatIssue(issue) })), conflicts: [] };
  const plan = createPlan(result.profile, distro ?? result.profile.distro);
  const steps = plan.steps.length > 0 ? `, and ${plan.steps.filter((step) => step.status === "ready").length} of ${plural(plan.steps.length, "step")} can run` : "";
  const machine = distro ? await collectMachine(plan) : undefined;
  const conflicts = openConflicts(analyze(result.profile, plan), machine && comparePlan(plan, machine));
  const checks: Check[] = [
    {
      name: "Setup",
      status: unavailableRows(plan).length > 0 ? "warn" : "ok",
      detail: `${plan.counts.ready} of ${plan.items.length} can be installed on ${DISTROS[plan.distro].name}${steps}`,
    },
    ...result.warnings.map((issue): Check => ({ name: "Setup", status: "warn", detail: formatIssue(issue) })),
    ...conflictLines(conflicts).map((detail): Check => ({ name: "Conflict", status: "warn", detail })),
    ...(machine?.warnings ?? []).map((detail): Check => ({ name: "Machine", status: "warn", detail })),
  ];
  return { checks, conflicts };
}

const LOOK: Record<Check["status"], { style: Style; word: string }> = {
  ok: { style: "green", word: "ok" },
  warn: { style: "yellow", word: "note" },
  fail: { style: "red", word: "FAIL" },
};

export const doctor: Command = {
  name: "doctor",
  group: "This machine",
  usage: "[setup] [options]",
  summary: "Check that this machine is ready, and optionally a setup too",
  options: { json: JSON_OPTION },
  examples: ["bootstack doctor", "bootstack doctor my-setup.json"],
  positionals: { min: 0, max: 1, kind: "setup" },
  async run({ positionals: [input], flag }) {
    const { checks, distro } = await machineChecks();
    const isFailure = (check: Check) => check.status === "fail";
    const ready = !checks.some(isFailure);
    const setup = input === undefined ? undefined : await setupChecks(input, distro);
    const setupValid = !setup?.checks.some(isFailure);
    checks.push(...(setup?.checks ?? []));
    if (flag("json")) printJson({ ready, ...(setup ? { setupValid } : {}), distro, checks });
    else {
      const screen = screenOf();
      const signs = { ok: marks().ok, warn: "!", fail: marks().bad };
      grid(
        screen,
        checks.map(({ name, status, detail }) => ({ mark: screen.paint(LOOK[status].style, signs[status]), cells: [LOOK[status].word, name, detail] })),
        { styles: ["dim"] },
      );
      screen.line();
      if (setup && input !== undefined) suggestFixes(screen, setup.conflicts, again(input));
      if (!ready) screen.line("This machine is not ready yet.");
      else if (!setupValid) screen.line("This setup is not valid.");
      else if (input === undefined) screen.line("Ready.");
      else suggest(screen, "Ready. See what is missing with", `${PROGRAM} diff ${again(input)}`);
    }
    if (!ready) return EXIT.notReady;
    return setupValid ? EXIT.ok : EXIT.invalidSetup;
  },
};
