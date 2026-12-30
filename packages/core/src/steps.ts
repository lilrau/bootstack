import { DISTROS, type DistroId } from "./distros";
import { stepKey, STEP_TYPES, type Step } from "./schema";
import { findService, serviceUnit } from "./services";

/** One thing the script does to the machine, as its dry run shows it. */
export type Action =
  | { type: "run"; command: string }
  /** Creates or replaces a root-owned file. */
  | { type: "write"; path: string; content: string };

export interface PlanStep {
  /** Same key as `stepKey`. */
  key: string;
  step: Step;
  title: string;
  status: "ready" | "unavailable";
  /** Why it cannot run on this distro. */
  reason?: string;
  /** Things worth knowing before running it. */
  notices: readonly string[];
}

const repositoryName = (repo: string) =>
  repo
    .replace(/^(?:https|ssh):\/\/(?:[^/@]*@)?/, "")
    .replace(/^[^@/]+@([^:]+):/, "$1/")
    .replace(/\.git$/, "");

function titleOf(step: Step): string {
  switch (step.type) {
    case "group":
      return `Add you to the ${step.name} group`;
    case "service":
      return `Start ${findService(step.name)?.name ?? step.name} now and at boot`;
    case "shell":
      return `Make ${step.shell} your login shell`;
    case "dotfiles": {
      const name = repositoryName(step.repo);
      const verb = { stow: "Link dotfiles from", chezmoi: "Apply dotfiles from", bare: "Check out dotfiles from", clone: "Clone" }[step.method];
      return `${verb} ${name}`;
    }
    case "command":
      return step.name ?? step.run;
  }
}

/** Groups whose members can take over the machine. */
const ROOT_GROUPS: ReadonlySet<string> = new Set(["docker", "wheel", "sudo", "root", "disk", "libvirt", "lxd", "incus-admin"]);

function noticesOf(step: Step): string[] {
  switch (step.type) {
    case "group":
      return ROOT_GROUPS.has(step.name) ? [`Members of ${step.name} can become root without a password`] : [];
    case "dotfiles":
      if (step.method === "clone") return [];
      return [step.method === "chezmoi" ? "chezmoi runs the scripts in this repository right away and replaces files that are in its way. Use one you trust" : "Dotfiles run code when you open a shell. Use a repository you trust"];
    case "command":
      return step.root ? ["Your own command, run as root"] : [];
    default:
      return [];
  }
}

export function resolveStep(step: Step, distroId: DistroId): PlanStep {
  const base = { key: stepKey(step), step, title: titleOf(step), notices: noticesOf(step) };
  const blocked = (reason: string): PlanStep => ({ ...base, status: "unavailable", reason });
  if (step.type === "service") {
    const known = findService(step.name);
    const user = step.user ?? known?.scope === "user";
    if (distroId === "alpine" && user) return blocked("Alpine has no services that belong to a user");
    if (known && !known.units[distroId]) return blocked(`${known.name} has no service in the ${DISTROS[distroId].name} packages`);
    if (distroId === "alpine" && /\.(?:socket|timer|path)$/.test(serviceUnit(step, distroId))) return blocked("Alpine uses OpenRC, which only has plain services");
  }
  return { ...base, status: "ready" };
}

const METHOD_NAMES: Record<Extract<Step, { type: "dotfiles" }>["method"], string> = { stow: "stow", chezmoi: "chezmoi", bare: "bare repository", clone: "plain clone" };

/** The choices of a step that its key leaves out, in words. */
function choicesOf(step: Step): [what: string, choice: string][] {
  switch (step.type) {
    case "group":
    case "service":
      return [];
    case "shell":
      return [["shell", step.shell]];
    case "dotfiles":
      return [
        ["repository", repositoryName(step.repo)],
        ["method", METHOD_NAMES[step.method]],
        ["branch", step.branch ?? "the default"],
        ["folders", step.packages?.join(", ") || "all"],
      ];
    case "command":
      return [
        ["name", step.name ?? "none"],
        ["skip when", step.unless ?? "never"],
      ];
  }
}

export interface StepChange {
  what: string;
  from: string;
  to: string;
}

/** What tells two versions of one step apart. Their titles are often the same. */
export function compareSteps(from: Step, to: Step): StepChange[] {
  const before = new Map(choicesOf(from));
  return choicesOf(to).flatMap(([what, choice]) => {
    const old = before.get(what) ?? "none";
    return old === choice ? [] : [{ what, from: old, to: choice }];
  });
}

/**
 * A pasted command as the single line a step holds: a backslash at the end of a
 * line only means that it goes on. Null when it is more than one command, which
 * joined together would become a different one.
 */
export function pastedCommand(text: string): string | null {
  const joined = text.trim().replace(/[ \t]*\\\r?\n\s*/g, " ");
  return /[\r\n]/.test(joined) ? null : joined;
}
export const ONE_COMMAND = "One command per step. Join them with && or put them in a script";

/** In the order they run: by type first, then as written. */
export function resolveSteps(steps: readonly Step[], distroId: DistroId): PlanStep[] {
  return [...steps]
    .sort((a, b) => STEP_TYPES.indexOf(a.type) - STEP_TYPES.indexOf(b.type))
    .map((step) => resolveStep(step, distroId));
}

