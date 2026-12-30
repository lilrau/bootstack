import { createProfile, LIMITS, parseSetupFile, stepKey, type ParseResult, type Profile, type ProfileIssue, type SetupFileContent, type Step } from "./schema";
import { customKey, effectiveApps, mergeProfiles, removeApp } from "./setup";
import { withoutCommands } from "./share";

/**
 * Setups that are made of several others. A file may say `"extends": "./base.json"`,
 * and the CLI takes `base.json+gaming`. The rest of BootStack only knows complete
 * setups, so this makes one. How to get at the files is up to the caller.
 */

export interface SetupPlace {
  /** Tells files apart whatever way their names are written, like a full path or an address. */
  id: string;
  /** Its name in messages. */
  label: string;
  /** Somebody else's text, which may not run code. */
  downloaded: boolean;
  /** Where the names in it start, when that is not at `id`: an address may lead to another one. */
  start?: string;
}

type Problem = { problem: string };
export interface SetupFiles {
  /** The setup that the one at `from` calls `name`. */
  find: (name: string, from: SetupPlace) => SetupPlace | Problem;
  read: (place: SetupPlace) => Promise<Pick<SetupPlace, "start"> & { text: string } | Problem>;
}

/** A setup that another one builds on, and what that one builds on. */
export interface SetupBase {
  file: string;
  name: string;
  bases: readonly SetupBase[];
}

/** Where to put the complete version of a setup that builds on others: next to it, as "laptop-complete.json". */
export const completePath = (path: string): string => path.replace(/(?:\.[^./\\]*)?$/, (extension) => `-complete${extension}`);

type Refusal = Extract<ParseResult, { ok: false }>;
export type CompleteResult = (Extract<ParseResult, { ok: true }> & { bases: readonly SetupBase[] }) | Refusal;

/** A downloaded setup is somebody else's text, so it gets the same treatment as a link. */
function withoutForeignCode<T extends { profile: Profile; warnings: ProfileIssue[] }>(setup: T): T {
  const { profile, removed } = withoutCommands(setup.profile);
  if (!removed) return setup;
  const message = `Left out ${removed}: downloads may not run code. To keep everything, save the file and read it first`;
  return { ...setup, profile, warnings: [...setup.warnings, { path: "steps", message }] };
}

/** Merges setups that have to fit into one, where a plain merge stops at the limits without a word. */
export function combineProfiles(first: Profile, ...others: readonly Profile[]): { profile: Profile } | Problem {
  const profile = mergeProfiles(first, ...others);
  const all = [first, ...others];
  const totals: [count: number, limit: number, what: string][] = [
    [profile.stacks.length, LIMITS.stacks, "stacks"],
    [profile.apps.length, LIMITS.apps, "apps"],
    [new Set(all.flatMap(({ custom }) => custom.map(customKey))).size, LIMITS.custom, "packages"],
    [new Set(all.flatMap(({ steps }) => steps.map(stepKey))).size, LIMITS.steps, "steps"],
  ];
  const excess = totals.find(([count, limit]) => count > limit);
  return excess ? { problem: `Together they have ${excess[0]} ${excess[2]}, and a setup holds at most ${excess[1]}` } : { profile };
}

/** A merge brings back what another setup has. What a setup excludes has to be gone from its bases before. */
function leaveOut(profile: Profile, names: readonly string[]): Profile {
  const excluded = new Set(names);
  const custom = profile.custom.filter(({ name }) => !excluded.has(name));
  return names.reduce((rest, id) => removeApp(rest, id), { ...profile, custom });
}

/** What a setup leaves out by hand and nothing brings: most likely a typo, and then the app would be installed after all. */
function needlessExcludes({ exclude, ...own }: Profile, bases: readonly Profile[]): ProfileIssue[] {
  const all = [own, ...bases].map((profile) => ({ ...profile, exclude: [] }));
  const present = new Set(all.flatMap((profile) => [...effectiveApps(profile).map(({ id }) => id), ...profile.custom.map(({ name }) => name)]));
  return exclude.flatMap((name, index) => (present.has(name) ? [] : [{ path: `exclude[${index}]`, message: `Nothing this setup builds on has "${name}", so there is nothing to leave out` }]));
}

/** Steps of the bases run first, because a setup may count on them. What both do is done as the setup says. */
function inheritSteps(own: Profile, bases: readonly Profile[]): Step[] {
  const steps = new Map<string, Step>();
  for (const step of bases.flatMap((base) => base.steps)) if (!steps.has(stepKey(step))) steps.set(stepKey(step), step);
  for (const step of own.steps) steps.set(stepKey(step), step);
  return [...steps.values()];
}

/**
 * Why the last one of these setups cannot be added. Each builds on the next, and
 * `others` counts the ones that are done.
 */
function refuseBase(chain: readonly SetupPlace[], others: number): string | null {
  const last = chain.at(-1);
  const start = chain.findIndex(({ id }) => id === last?.id);
  const names = (places: readonly SetupPlace[]) => places.map(({ label }) => label).join(" > ");
  if (start < chain.length - 1) return `Setups cannot build on each other in a circle: ${names(chain.slice(start))}`;
  if (chain.length > LIMITS.depth) return `At most ${LIMITS.depth} setups can build on each other in a row, and these are more: ${names(chain)}`;
  return chain.length + others > LIMITS.bases ? `A setup can be made of at most ${LIMITS.bases} files, and ${last?.label} is one more` : null;
}

type Choices = SetupFileContent["own"];
interface Opened {
  ok: true;
  profile: Profile;
  /** Choices that it or one of its bases makes. */
  choices: Choices;
  source: SetupBase;
}

/** A setup with everything its bases have. */
function inherit({ profile, own }: SetupFileContent, bases: readonly Opened[]): Pick<Opened, "profile" | "choices"> | Problem {
  if (bases.length === 0) return { profile, choices: own };
  const choices = { ...bases.reduceRight<Choices>((later, base) => ({ ...later, ...base.choices }), {}), ...own };
  const { distro = profile.distro, ...preferences } = choices;
  const first: Profile = { ...profile, distro, preferences: { ...profile.preferences, ...preferences } };
  const inherited = bases.map((base) => leaveOut(base.profile, profile.exclude));
  const combined = combineProfiles(first, ...inherited);
  if ("problem" in combined) return combined;
  return { profile: createProfile({ ...combined.profile, steps: inheritSteps(first, inherited) }), choices };
}

/** Puts a setup and everything it builds on into one that needs no other file. */
export async function completeSetup(text: string, place: SetupPlace, files: SetupFiles): Promise<CompleteResult> {
  const opened = new Map<string, Opened>();
  const warnings: ProfileIssue[] = [];

  /** `chain` has the setups that lead here, which wait for this one, and the setup itself. */
  const open = async (content: string, chain: readonly SetupPlace[]): Promise<Opened | Refusal> => {
    const current = chain.at(-1) ?? place;
    const inside = chain.length > 1 ? { file: current.label } : {};
    const refuse = (message: string): Refusal => ({ ok: false, errors: [{ ...inside, path: "extends", message }] });
    const parsed = parseSetupFile(content);
    if (!parsed.ok) return { ok: false, errors: parsed.errors.map((issue) => ({ ...inside, ...issue })) };
    const setup = current.downloaded ? withoutForeignCode(parsed) : parsed;
    warnings.push(...setup.warnings.map((issue) => ({ ...inside, ...issue })));

    const bases: Opened[] = [];
    for (const name of setup.bases) {
      const base = files.find(name, current);
      if ("problem" in base) return refuse(base.problem);
      const known = opened.get(base.id);
      if (known) {
        // What it builds on is listed once: written out every time, a few files could fill the memory.
        bases.push({ ...known, source: { ...known.source, bases: [] } });
        continue;
      }
      const problem = refuseBase([...chain, base], opened.size);
      if (problem !== null) return refuse(problem);
      const read = await files.read(base);
      if ("problem" in read) return refuse(read.problem);
      const result = await open(read.text, [...chain, { ...base, start: read.start }]);
      if (!result.ok) return result;
      bases.push(result);
    }

    if (bases.length > 0) warnings.push(...needlessExcludes(setup.profile, bases.map(({ profile }) => profile)).map((issue) => ({ ...inside, ...issue })));
    const complete = inherit(setup, bases);
    if ("problem" in complete) return refuse(complete.problem);
    const result: Opened = { ok: true, ...complete, source: { file: current.label, name: setup.profile.name, bases: bases.map(({ source }) => source) } };
    opened.set(current.id, result);
    return result;
  };

  const result = await open(text, [place]);
  return result.ok ? { ok: true, profile: result.profile, warnings, bases: result.source.bases } : result;
}
