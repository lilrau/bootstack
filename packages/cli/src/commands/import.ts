import {
  applyImport,
  createPlan,
  createProfile,
  customKey,
  defaultImportChoice,
  describeOverLimit,
  describeSameNames,
  DISTRO_LIST,
  DISTROS,
  importOverLimit,
  importPackages,
  mergeProfiles,
  overLimit,
  readImport,
  readLink,
  resolveApp,
  retarget,
  sourceName,
  takeForeign,
  type DistroId,
  type ImportChoice,
  type ImportedApp,
  type ImportedPackage,
  type ImportManager,
  type ImportResult,
  type ImportText,
  type PackageList,
  type Profile,
} from "@bootstack/core";
import process from "node:process";
import type { Command } from "../args";
import { grid, heading, paragraph, screenOf, shortList, sourceMark, type Row, type Screen } from "../layout";
import { CliError, EXIT, marks, note, plural, printJson, truncate, warn } from "../output";
import { PROGRAM } from "../program";
import { completeText, formatIssue, isLink, loadSetup, parseDistroFlag, readText, warnIssues, type LoadedSetup } from "../setup";
import { currentDistro } from "../system";
import { describeMerge } from "./merge";
import { deliverSetup, distroOption, FORCE_OPTION, JSON_OPTION, NAME_OPTION, noteComplete, outputOption, renamed } from "./shared";

/** `dpkg -l` on a full desktop is far bigger than any setup. */
const LIST_LIMIT = 4 * 1024 * 1024;

/** Lists only what somebody asked for, where a manager can tell. */
const CHOSEN_ONLY: Partial<Record<ImportManager, string>> = {
  apt: "apt-mark showmanual",
  dnf: "dnf repoquery --userinstalled",
  apk: "cat /etc/apk/world",
};

/** The distro a list was made on, when its package manager gives it away. */
function originOf(lists: readonly PackageList[]): DistroId | undefined {
  if (lists.some(({ manager }) => manager === "aur")) return "arch";
  return lists.flatMap(({ manager }) => DISTRO_LIST.find((distro) => distro.manager === manager)?.id ?? [])[0];
}

const isTranslated = ({ becomes, source, packages }: ImportedApp) => becomes !== null && (becomes.source !== source || becomes.packages.join(" ") !== packages.join(" "));

const TRANSLATIONS_SHOWN = 12;
/** More than of other names, because somebody has to choose. */
const NAMES_TO_DECIDE_ON = 60;

function printLists(screen: Screen, lists: readonly PackageList[]): void {
  screen.line(screen.paint("bold", `Read ${plural(lists.length, "list")}`));
  grid(
    screen,
    lists.map(({ format, manager, packages }) => ({ cells: [format, manager, plural(packages.length, "package")] })),
    { styles: [undefined, "dim"] },
  );
}

/** Names from another distro that somebody chose there. Nobody checked them, so they only come along when asked for. */
const isUnchecked = ({ from, dependency, present }: ImportedPackage): boolean => from !== undefined && !dependency && !present;

const HOW_TO_ADD = "To add such packages under the same name, run this again with --same-names";

interface Outcome {
  choice: ImportChoice;
  next: Profile;
  catalogOnly: boolean;
}

/** Explains what was recognized and what happens to it. */
function explainImport(screen: Screen, result: ImportResult, profile: Profile, { choice, next, catalogOnly }: Outcome): void {
  const distro = DISTROS[profile.distro];
  printLists(screen, result.lists);

  heading(screen, plural(result.apps.length, "app"), "recognized");
  const translated = result.apps.filter(isTranslated);
  const same = result.apps.filter((app) => app.becomes && !isTranslated(app)).map((app) => app.name);
  if (same.length > 0) paragraph(screen, `${translated.length > 0 ? "Same package: " : ""}${shortList(same, 12)}`, { style: "dim" });
  if (translated.length > 0) {
    paragraph(screen, `Different on ${distro.name}:`);
    const rows = translated.slice(0, TRANSLATIONS_SHOWN).map(({ name, packages, becomes }): Row => {
      const source = becomes?.source ?? "native";
      return { mark: sourceMark(screen, source), cells: [name, sourceName(source, distro.id), `${packages.join(" ")} ${marks().arrow} ${becomes?.packages.join(" ") ?? ""}`] };
    });
    grid(screen, rows, { styles: [undefined, undefined, "dim"] });
    if (translated.length > TRANSLATIONS_SHOWN) paragraph(screen, `and ${translated.length - TRANSLATIONS_SHOWN} more. See them all with --json`, { indent: 4, style: "dim" });
  }

  const chosen = new Set(choice.packages);
  const beyond = new Set(importOverLimit(next, result, choice));
  const unchecked = catalogOnly ? [] : result.packages.filter((entry) => isUnchecked(entry) && !beyond.has(entry.custom));
  const kept = result.packages.filter((entry) => chosen.has(entry.key) && !unchecked.includes(entry) && !beyond.has(entry.custom)).map((entry) => entry.custom.name);
  if (kept.length > 0) {
    heading(screen, plural(kept.length, "other package"), "kept by name");
    paragraph(screen, shortList(kept, 24), { style: "dim" });
  }
  if (beyond.size > 0) paragraph(screen, describeOverLimit(beyond.size));
  if (unchecked.length > 0) {
    const added = unchecked.some((entry) => chosen.has(entry.key));
    heading(screen, plural(unchecked.length, "other package"), `${added ? "added under the same name" : "left out"}: not in the catalog, not checked on ${distro.name}`);
    paragraph(screen, shortList(unchecked.map((entry) => entry.custom.name), NAMES_TO_DECIDE_ON), { style: "dim" });
    paragraph(screen, describeSameNames(unchecked.flatMap((entry) => entry.from ?? []), profile.distro));
    if (!added) paragraph(screen, HOW_TO_ADD);
  }
  const undecided = result.packages.filter((entry) => !entry.problem && !chosen.has(entry.key) && !unchecked.includes(entry));
  if (undecided.length > 0) {
    heading(screen, plural(undecided.length, "other package"), "left out");
    paragraph(screen, shortList(undecided.map((entry) => entry.custom.name), 12), { style: "dim" });
    const complete = result.lists.filter((list) => list.includesDependencies);
    const better = [...new Set(complete.flatMap(({ manager }) => CHOSEN_ONLY[manager] ?? []))];
    if (!catalogOnly && complete.length > 0) {
      paragraph(screen, `${shortList(complete.map((list) => list.format), 3)} also lists dependencies, so most of these were nobody's choice.${better.length > 0 ? ` For the ones you chose, import: ${better.join("; ")}` : ""}`);
    }
  }

  const impossible = new Map<string, string[]>();
  const cannot = (reason: string, name: string) => impossible.set(reason, [...(impossible.get(reason) ?? []), name]);
  for (const app of result.apps) if (!app.becomes) cannot(resolveApp(app.selection, profile.distro, profile.preferences).reason.text, app.name);
  for (const entry of result.packages) if (entry.problem) cannot(entry.problem, entry.custom.name);
  if (impossible.size > 0) {
    heading(screen, `Not available on ${distro.name}`, `(${[...impossible.values()].flat().length})`);
    for (const [reason, names] of impossible) {
      paragraph(screen, reason);
      paragraph(screen, shortList(names, 12), { indent: 4, style: "dim" });
    }
  }
  if (result.system.length > 0) {
    heading(screen, plural(result.system.length, "system package"), "left out");
    paragraph(screen, shortList(result.system, 12), { style: "dim" });
  }
  if (result.unknown.length > 0) {
    heading(screen, plural(result.unknown.length, "line"), "not understood");
    for (const line of result.unknown.slice(0, 5)) screen.line(`  ${screen.paint("dim", truncate(line, screen.width - 2))}`);
    if (result.unknown.length > 5) paragraph(screen, `and ${result.unknown.length - 5} more`, { style: "dim" });
  }
}

/** Reads the argument, which may be a link instead of a file. */
async function readSource(input: string, target: DistroId): Promise<{ read: ImportText } & Pick<LoadedSetup, "label" | "bases">> {
  const linked = isLink(input) ? readLink(input, target) : null;
  if (linked) return { read: { kind: "setup", result: linked }, label: "link", bases: [] };
  const source = await readText(input, LIST_LIMIT);
  const read = readImport(source.text, target);
  if (read.kind !== "setup" || !source.text.trimStart().startsWith("{")) return { read, label: source.label, bases: [] };
  const { result, label, bases } = await completeText(input, source);
  return { read: { kind: "setup", result }, label, bases };
}

const STEPS_LEFT_OUT = "A script only has the commands they became. To keep them, import the setup it was made from";

const NOTHING: ImportResult = { lists: [], apps: [], packages: [], system: [], unknown: [], absent: [] };

export const importCommand: Command = {
  name: "import",
  group: "Build",
  usage: "[file | link | -] [options]",
  summary: "Turn a package list or an old install script into a setup",
  options: {
    output: outputOption(),
    into: { value: "setup", help: "Add to this setup instead of starting a new one" },
    replace: { help: "With --into: replace its apps and packages. Its steps stay" },
    "same-names": { help: "Also add packages from another distro that nobody checked on this one, under the same name" },
    "catalog-only": { help: "Leave out packages that are not in the BootStack catalog" },
    distro: distroOption("Distro of the setup (default: this machine)"),
    name: NAME_OPTION,
    force: FORCE_OPTION,
    "exit-code": { help: "Exit with 1 when something from the list did not get into the setup" },
    json: { ...JSON_OPTION, help: "Print everything that was recognized as JSON" },
  },
  examples: [
    "pacman -Qqe | bootstack import -o my-setup.json",
    "bootstack import install.sh --distro fedora -o my-setup.json",
    "bootstack import arch-list.txt --distro fedora --same-names -o my-setup.json",
    "(apt-mark showmanual; flatpak list; snap list) | bootstack import --into my-setup.json -o new.json",
  ],
  positionals: { min: 0, max: 1, kind: "file" },
  async run({ positionals: [input = "-"], value, flag }) {
    if (input === "-" && process.stdin.isTTY) {
      throw new CliError("Nothing to import", EXIT.usage, [`Name a file, or pipe a list into it: pacman -Qqe | ${PROGRAM} import`]);
    }
    const into = value("into");
    if (into === "-" && input === "-") throw new CliError("Only one of the two can come from stdin", EXIT.usage);
    if (flag("replace") && into === undefined) throw new CliError("--replace needs --into, which says what to replace", EXIT.usage);
    if (flag("same-names") && flag("catalog-only")) throw new CliError("--same-names and --catalog-only exclude each other", EXIT.usage);
    const chosen = parseDistroFlag(value("distro"));
    const here = currentDistro()?.target ?? undefined;
    const loaded = into === undefined ? null : await loadSetup(into, chosen ?? here);
    if (loaded) {
      warnIssues(loaded.warnings);
      noteComplete(loaded);
    }
    const base = loaded && (chosen ? retarget(loaded.profile, chosen) : loaded.profile);

    const known = base?.distro ?? chosen ?? here;
    const { read, label, bases } = await readSource(input, known ?? "ubuntu");
    const screen = screenOf(process.stderr);
    const catalogOnly = flag("catalog-only");
    let profile: Profile;
    let result = NOTHING;
    const bring = (start: Profile, lists: readonly PackageList[], unknown: readonly string[], mode: ImportChoice["mode"]) => {
      result = importPackages(lists, unknown, start);
      const choice: ImportChoice = { ...defaultImportChoice(result, { sameNames: flag("same-names") }), ...(catalogOnly ? { packages: [] } : {}), mode };
      const next = applyImport(start, result, choice);
      explainImport(screen, result, start, { choice, next, catalogOnly });
      return next;
    };
    let lost = false;
    const stepsLeftOut = read.kind === "setup" ? [] : (read.script?.steps ?? []);
    if (read.kind === "nothing" && stepsLeftOut.length > 0) {
      throw new CliError(`${label} has no packages, only ${plural(stepsLeftOut.length, "step")}`, EXIT.invalidSetup, [STEPS_LEFT_OUT]);
    }
    if (read.kind === "nothing") {
      throw new CliError(`Nothing in ${label} looks like a package list, an install script or a setup`, EXIT.invalidSetup, [
        "Try the output of: pacman -Qqe, apt-mark showmanual, dnf repoquery --userinstalled, flatpak list or snap list",
      ]);
    }
    if (read.kind === "setup") {
      if (!read.result.ok) throw new CliError(`The setup from ${label} is not valid`, EXIT.invalidSetup, read.result.errors.map(formatIssue));
      warnIssues(read.result.warnings);
      noteComplete({ label, bases });
      const found = read.result.profile;
      note(`This is already a setup, "${found.name}" for ${DISTROS[found.distro].name}, so nothing had to be recognized.`);
      if (base) {
        const start = flag("replace") ? { ...base, stacks: [], exclude: [], apps: [], custom: [] } : base;
        profile = mergeProfiles(start, found);
        describeMerge(start, found, profile);
        const beyond = catalogOnly ? 0 : overLimit(profile, found.custom).length;
        if (beyond > 0) warn(describeOverLimit(beyond));
      } else profile = chosen ? retarget(found, chosen) : found;
      if (catalogOnly) profile = { ...profile, custom: base && !flag("replace") ? base.custom : [] };
      const { rest, lists } = takeForeign(profile);
      if (lists.length > 0 && flag("same-names")) {
        profile = bring(rest, lists, [], "merge");
        note();
      } else if (lists.length > 0) {
        const count = lists.reduce((sum, list) => sum + list.packages.length, 0);
        note(`${plural(count, "package")} in it ${count === 1 ? "is" : "are"} for another distro, so ${DISTROS[profile.distro].name} does not get ${count === 1 ? "it" : "them"}. ${HOW_TO_ADD}.`);
        lost = true;
      }
      const named = new Set([...lists.flatMap((list) => list.packages.map(({ name }) => name)), ...result.apps.map((app) => app.name)]);
      const missing = profile.distro === found.distro ? [] : createPlan(profile).items.filter((item) => !item.resolution && !named.has(item.name));
      if (missing.length > 0) {
        note(`${plural(missing.length, "item")} in it ${missing.length === 1 ? "is" : "are"} not available on ${DISTROS[profile.distro].name}, and ${missing.length === 1 ? "stays" : "stay"} in the file: ${shortList(missing.map((item) => item.name), 12)}.`);
        lost = true;
      }
    } else {
      const distro = known ?? read.script?.distro ?? originOf(read.lists);
      if (!distro) throw new CliError("This list could come from any distro, so choose one with --distro", EXIT.usage);
      const start = base ?? createProfile({ name: "Imported setup", distro });
      profile = bring(start, read.lists, read.unknown, flag("replace") ? "replace" : "merge");
      if (stepsLeftOut.length > 0) {
        heading(screen, plural(stepsLeftOut.length, "step"), "left out");
        paragraph(screen, STEPS_LEFT_OUT);
        paragraph(screen, shortList(stepsLeftOut, 8), { indent: 4, style: "dim" });
      }
      if (base && !flag("replace") && result.absent.length > 0) {
        heading(screen, plural(result.absent.length, "item"), "of your setup are not in the list, and stay");
        paragraph(screen, shortList(result.absent.map((entry) => entry.name), 12), { style: "dim" });
      }
      note();
    }
    profile = renamed(profile, value("name"));
    const output = value("output");
    if (output !== undefined || !flag("json")) deliverSetup(profile, output, flag("force"), { text: "See the plan with", command: "plan" });
    const kept = new Set(profile.custom.map(customKey));
    const packages = result.packages.map((entry) => ({ ...entry, added: entry.present || kept.has(entry.key) }));
    if (flag("json")) printJson({ ...result, packages, ...(stepsLeftOut.length > 0 ? { stepsLeftOut } : {}), profile });
    lost ||= result.apps.some((app) => !app.becomes) || (!catalogOnly && packages.some((entry) => !entry.added && !entry.dependency));
    return lost && flag("exit-code") ? EXIT.failed : EXIT.ok;
  },
};
