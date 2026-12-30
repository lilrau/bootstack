import { CATEGORIES, EXTRA_REPOS, getApp, sourceName } from "./catalog";
import { coverage } from "./coverage";
import { DISTROS, type DistroId } from "./distros";
import { countItems, createPlan, type Resolution } from "./resolver";
import { compactProfile, serializeProfile, type Profile } from "./schema";
import { generateScript, nextSteps, scriptFilename } from "./script/generate";
import { buildShareUrl, withoutCommands, DEFAULT_WEB_URL } from "./share";
import { getStack } from "./stacks";

/** Markdown gives these a meaning, and names come from the user. Addresses stay whole. */
const escape = (text: string) =>
  text
    .replace(/\p{Cc}+/gu, " ")
    .split(/(https?:\/\/[^\s<>|`]*[^\s<>|`'").,;:!?*_])/)
    .map((part, index) => (index % 2 === 1 ? `<${part}>` : part.replace(/[\\`*_[\]<>|#~$]|&(?=#?\w+;)/g, "\\$&")))
    .join("");
/** The same at the start of a line, where a dash or a number would begin a list. */
const escapeLine = (text: string) => escape(text).replace(/^(\d*)([-+=.)])/, "$1\\$2");
/** The fence has to be longer than any run of backticks inside. */
function code(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return longest > 0 ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}
/** RPM Fusion and EPEL are no part of the distro, and enabling them is a decision. */
const originOf = ({ source, extraRepo }: Resolution, distro: DistroId) => (extraRepo ? EXTRA_REPOS[extraRepo].name : sourceName(source, distro));
const row = (...cells: string[]) => `| ${cells.join(" | ")} |`;

export const SETUP_FILENAME = "setup.json";
/** The oldest Node.js the CLI runs on, as in its package.json. */
export const NODE_VERSION = "18.19";

/**
 * A README for people who keep their setup in a repository: what is in it, how
 * to restore it and what would change on another distro.
 */
export function generateReadme(profile: Profile, webUrl: string = DEFAULT_WEB_URL): string {
  const plan = createPlan(profile);
  const distro = DISTROS[plan.distro];
  const ready = plan.items.filter((item) => item.resolution);
  const unavailable = plan.items.filter((item) => !item.resolution);
  const script = scriptFilename(plan);
  const { removed } = withoutCommands(profile);
  const lines: string[] = [`# ${escape(profile.name)}`, ""];
  // A setup that is one stack and nothing else is what the stack says it is.
  const only = profile.stacks.length === 1 && profile.apps.length + profile.custom.length === 0 ? getStack(profile.stacks[0] ?? "") : undefined;
  const description = profile.description ?? only?.description;
  if (description) lines.push(escapeLine(description), "");
  const facts = [`${countItems(ready)} for ${distro.name}`];
  if (profile.stacks.length > 0) facts.push(`built on ${profile.stacks.map((id) => getStack(id)?.name ?? id).join(" + ")}`);
  if (plan.steps.length > 0) facts.push(`${plan.steps.length} ${plan.steps.length === 1 ? "step" : "steps"} after installing`);
  lines.push(`${facts.join(", ")}.`, "");

  lines.push(
    "## Restore it",
    "",
    "```sh",
    `sh ${script} --dry-run   # see every command first`,
    `sh ${script}`,
    "```",
    "",
    `On another distro, let the BootStack CLI pick the right packages. It needs Node.js ${NODE_VERSION} or newer:`,
    "",
    "```sh",
    `curl -fsSLO ${new URL("/cli/bootstack.mjs", webUrl).toString()}`,
    `node bootstack.mjs diff ${SETUP_FILENAME}    # what this machine is missing`,
    `node bootstack.mjs apply ${SETUP_FILENAME}`,
    "```",
    "",
    `Or [open it in the browser](${buildShareUrl(profile, webUrl)}) to change it.${removed ? ` Links never run code, so this one leaves out ${removed}. The file has everything.` : ""}`,
  );
  if (ready.length > 0) lines.push("", "## What is inside");
  const table = (title: string, items: typeof ready) => {
    if (items.length === 0) return;
    lines.push("", `### ${title}`, "", row("App", "From", "Package"), row("---", "---", "---"));
    for (const item of items) {
      const app = item.kind === "app" ? getApp(item.id) : undefined;
      lines.push(
        row(
          app ? `[${escape(item.name)}](${app.homepage})` : escape(item.name),
          item.resolution ? originOf(item.resolution, plan.distro) : "",
          item.resolution?.source === "script" ? (item.resolution.installer?.url ?? "") : code(item.resolution?.packages.join(" ") ?? ""),
        ),
      );
    }
  };
  for (const category of CATEGORIES) table(category.name, ready.filter((item) => item.kind === "app" && getApp(item.id)?.category === category.id));
  table("Other packages", ready.filter((item) => item.kind === "custom"));

  if (plan.steps.length > 0) {
    lines.push("", "## After the packages", "");
    for (const step of plan.steps) {
      const { step: what } = step;
      const text = what.type === "command" ? `${escapeLine(what.name ?? "Run")}${what.root ? " (as root)" : ""}: ${code(what.run)}` : escapeLine(step.title);
      lines.push(`- ${text}${step.status === "unavailable" ? ` (not on ${distro.shortName})` : ""}`);
    }
  }
  const notes = nextSteps(plan);
  if (notes.length > 0) lines.push("", "## By hand", "", ...notes.map((note) => `- **${escape(note.name)}**: ${escape(note.text)}`));
  if (unavailable.length > 0) {
    lines.push("", `## Not available on ${distro.name}`, "", ...unavailable.map((item) => `- ${escape(item.name)}: ${escape(item.reason.text)}`));
  }

  const elsewhere = plan.items.length > 0 ? coverage(profile) : [];
  if (elsewhere.length > 0) lines.push("", "## Other distros", "", row("Distro", "Available", "Left out"), row("---", "---", "---"));
  for (const entry of elsewhere) {
    const shown = entry.missing.slice(0, 5).map(escape).join(", ");
    const more = entry.missing.length > 5 ? ` and ${entry.missing.length - 5} more` : "";
    lines.push(row(DISTROS[entry.distro].name, `${entry.ready} of ${entry.total}`, shown + more));
  }
  lines.push("", `Made with [BootStack](${webUrl}).`, "");
  return lines.join("\n");
}

export interface BundleFile {
  path: string;
  content: string;
  executable: boolean;
}

/** Everything needed to keep a setup in a Git repository. */
export function createBundle(profile: Profile, webUrl?: string): BundleFile[] {
  const plan = createPlan(profile);
  return [
    { path: "README.md", content: generateReadme(profile, webUrl), executable: false },
    { path: SETUP_FILENAME, content: serializeProfile(profile), executable: false },
    { path: scriptFilename(plan), content: generateScript(plan), executable: true },
  ];
}

/** Whether two setups are the same apart from how they are written. */
export const sameSetup = (a: Profile, b: Profile): boolean => JSON.stringify(compactProfile(a)) === JSON.stringify(compactProfile(b));
