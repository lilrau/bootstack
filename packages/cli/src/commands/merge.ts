import { compareSteps, createProfile, customKey, DISTROS, effectiveApps, getApp, LIMITS, mergeProfiles, resolveStep, sourceName, stepKey, type Profile } from "@bootstack/core";
import type { Command } from "../args";
import { shortList } from "../layout";
import { CliError, EXIT, note, plural, warn } from "../output";
import { parseDistroFlag, readTogether, validSetup, warnIssues } from "../setup";
import { deliverSetup, distroOption, FORCE_OPTION, NAME_OPTION, noteComplete, outputOption, renamed } from "./shared";

/** Name of everything in a setup, by key. */
function contents(profile: Profile): Map<string, string> {
  return new Map([
    ...effectiveApps(profile).map((app): [string, string] => [`app:${app.id}`, getApp(app.id)?.name ?? app.id]),
    ...profile.custom.map((item): [string, string] => [customKey(item), item.name]),
    ...profile.steps.map((step): [string, string] => [stepKey(step), resolveStep(step, profile.distro).title]),
  ]);
}

const appName = (id: string) => getApp(id)?.name ?? id;
const DEFAULTS = createProfile().preferences;

/** Choices of the setup being added that lose against the ones made before. Plain defaults are no choice. */
function lostChoices(before: Profile, other: Profile): string[] {
  const kept = (what: string, choice: string) => `Kept ${what} of "${before.name}": ${choice}`;
  const mine = new Map(effectiveApps(before).map((app) => [app.id, app]));
  const pins = effectiveApps(other).flatMap((app) => {
    const own = mine.get(app.id);
    return own?.source && app.source && own.source !== app.source ? [`${appName(app.id)} (${sourceName(own.source, before.distro)}, not ${sourceName(app.source, before.distro)})`] : [];
  });
  const order = ({ preferences }: Profile) => preferences.sources.map((source) => sourceName(source, before.distro)).join(", ");
  const helper = (name: string) => (name === "auto" ? "automatic" : name);
  const { aurHelper, sources } = other.preferences;
  return [
    ...(pins.length > 0 ? [kept("the sources", shortList(pins, 6))] : []),
    ...(order(other) !== order(before) && sources.join() !== DEFAULTS.sources.join() ? [kept("the source order", order(before))] : []),
    ...(aurHelper !== before.preferences.aurHelper && aurHelper !== DEFAULTS.aurHelper
      ? [kept("the AUR helper", `${helper(before.preferences.aurHelper)}, not ${aurHelper}`)]
      : []),
  ];
}

/** Explains one merge: what it brought, what was there, and which choices of the first setup won. */
export function describeMerge(before: Profile, other: Profile, after: Profile): void {
  const [had, brought, has] = [contents(before), contents(other), contents(after)];
  const names = (keep: (key: string) => boolean) => [...brought].filter(([key]) => keep(key)).map(([, name]) => name);
  const added = names((key) => has.has(key) && !had.has(key));
  const shared = names((key) => had.has(key));
  note(`${other.name}: ${added.length > 0 ? `added ${added.length} (${shortList(added, 6)})` : "added nothing new"}${shared.length > 0 ? `, ${shared.length} shared (${shortList(shared, 6)})` : ""}.`);
  for (const step of other.steps) {
    const mine = before.steps.find((entry) => stepKey(entry) === stepKey(step));
    const changes = mine ? compareSteps(mine, step) : [];
    if (mine && changes.length > 0) {
      warn(`Kept the step "${resolveStep(mine, after.distro).title}" of "${before.name}" (${changes.map(({ what, from, to }) => `${what} ${from}, not ${to}`).join("; ")})`);
    }
  }
  // An app that had no source of its own took the one chosen here.
  const open = new Set(effectiveApps(before).flatMap((app) => (app.source ? [] : [app.id])));
  const taken = after.apps.filter((app) => app.source && open.has(app.id));
  if (taken.length > 0) note(`Took the sources of "${other.name}": ${shortList(taken.map((app) => `${appName(app.id)} (${sourceName(app.source!, after.distro)})`), 6)}`);
  for (const text of lostChoices(before, other)) warn(text);
  const lost = (keys: readonly string[]) => keys.filter((key) => !has.has(key)).length;
  const packages = lost(other.custom.map(customKey));
  const steps = lost(other.steps.map(stepKey));
  if (packages > 0) warn(`${plural(packages, "package")} did not fit: a setup holds at most ${LIMITS.custom}`);
  if (steps > 0) warn(`${plural(steps, "step")} did not fit: a setup holds at most ${LIMITS.steps}`);
}

export const merge: Command = {
  name: "merge",
  group: "Build",
  usage: "<setup>... [options]",
  summary: "Combine setups into one, with everything they build on",
  options: { output: outputOption(), name: NAME_OPTION, distro: distroOption("Distro of the result (default: the one of the first setup)"), force: FORCE_OPTION },
  examples: ["bootstack merge laptop.json gaming -o desktop.json", "bootstack merge laptop.json -o complete.json", "bootstack merge mine.json 'https://bootstack.vercel.app/dashboard#setup=...' --name Ours"],
  positionals: { min: 1, max: 20, kind: "setup" },
  async run({ positionals, value, flag }) {
    const distro = parseDistroFlag(value("distro"));
    let result: Profile | null = null;
    for (const setup of (await readTogether(positionals, distro)).map(validSetup)) {
      const { profile, label, bases } = setup;
      if (positionals.length === 1 && bases.length === 0 && !positionals[0]?.includes("+")) {
        throw new CliError(`There is nothing to merge: ${label} is complete already`, EXIT.usage, ["Name another setup to add to it"]);
      }
      warnIssues(setup.warnings);
      noteComplete(setup);
      if (!result) {
        result = distro ? { ...profile, distro } : profile;
        note(`${profile.name}: ${plural(contents(profile).size, "item")}${positionals.length > 1 ? " to start with" : ""}, for ${DISTROS[result.distro].name}.`);
        continue;
      }
      const merged = mergeProfiles(result, profile);
      describeMerge(result, profile, merged);
      result = merged;
    }
    if (!result) return EXIT.usage;
    if (positionals.length > 1) note(`${plural(contents(result).size, "item")} in total.`);
    deliverSetup(renamed(result, value("name")), value("output"), flag("force"), { text: "See the plan with", command: "plan" });
    return EXIT.ok;
  },
};
