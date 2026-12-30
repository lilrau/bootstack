import { CATALOG, CATEGORIES, createPlan, createProfile, DISTRO_LIST, packageText, resolveApp, SOURCE_TYPES, sourceName, sourceTag, type DistroId, type Resolution, type SourceType } from "@bootstack/core";

/*
 * Everything the landing page shows is computed here from the catalog and the
 * real planner when the site is built. The browser gets the results, not the
 * core.
 */

export interface WallApp {
  id: string;
  name: string;
  /** One letter per distro, in the order of `Wall.distros`: `letterOf` here, `SOURCES` in the browser. */
  sources: string;
  /** Package names per distro. One entry when they are the same everywhere. */
  packages: string[];
}

export interface WallDistro {
  id: DistroId;
  name: string;
  /** Sources in use, with how many apps come from each. */
  counts: { source: SourceType; label: string; tag: string; count: number }[];
  /** How the command that installs an app starts, by the letter of its source. */
  commands: Record<string, string>;
}

export interface Wall {
  distros: WallDistro[];
  categories: { id: string; name: string; apps: WallApp[] }[];
}

const LETTERS: Record<SourceType, string> = { native: "n", vendor: "v", flatpak: "f", aur: "a", snap: "s", script: "x" };
/** Official scripts come in two kinds, because some of them do not run without bash. */
const BASH = "b";
export const NOWHERE = "-";

const letterOf = ({ source, installer }: Resolution): string => (installer?.shell === "bash" ? BASH : LETTERS[source]);

/** What a person would type: without the options that only keep the script from asking. */
export function shorten(command: string): string {
  const words = command.split(" ");
  return words
    .filter((word, index) => word !== "env" && !/^[A-Z_]+=/.test(word) && words[index - 1] !== "-o")
    // pacman spells what it does as an option, in upper case.
    .filter((word) => !word.startsWith("-") || /^-[A-Z]$/.test(word))
    .join(" ");
}

/** The start of the real commands, up to the first package, from a plan with the whole catalog. */
function commandsOf(distro: DistroId): Record<string, string> {
  const plan = createPlan(createProfile({ distro, apps: CATALOG.map(({ id }) => ({ id })) }));
  const commands: Record<string, string> = {};
  for (const { key, id, resolution } of plan.items) {
    if (!resolution || commands[letterOf(resolution)] !== undefined) continue;
    // The last task of a stage is the one that installs. Those before it set things up.
    const task = plan.stages.find((stage) => stage.id === resolution.source)?.tasks.findLast((entry) => entry.items.includes(key));
    const action = task?.actions.at(-1);
    const names = resolution.source === "script" ? [`${id}.sh`] : plan.items.flatMap((item) => (item.resolution?.source === resolution.source ? item.resolution.packages : []));
    const words = action?.type === "run" ? action.command.split(" ") : [];
    const end = words.findIndex((word) => names.includes(word));
    if (end < 1) throw new Error(`No command installs ${id} on ${distro}`);
    commands[letterOf(resolution)] = shorten(words.slice(0, end).join(" "));
  }
  return commands;
}

function resolveAll(distro: DistroId) {
  const { preferences } = createProfile({ distro });
  return new Map(CATALOG.map((app) => [app.id, resolveApp({ id: app.id }, distro, preferences).resolution]));
}

export function wall(): Wall {
  const resolved = DISTRO_LIST.map((distro) => resolveAll(distro.id));
  return {
    distros: DISTRO_LIST.map((distro, index) => {
      const used = [...(resolved[index]?.values() ?? [])];
      return {
        id: distro.id,
        name: distro.shortName,
        counts: SOURCE_TYPES.map((source) => ({
          source,
          label: sourceName(source, distro.id),
          tag: sourceTag(source, distro.id),
          count: used.filter((resolution) => resolution?.source === source).length,
        })).filter(({ count }) => count > 0),
        commands: commandsOf(distro.id),
      };
    }),
    categories: CATEGORIES.map((category) => ({
      id: category.id,
      name: category.name,
      apps: CATALOG.filter((app) => app.category === category.id).map((app): WallApp => {
        const found = resolved.map((map) => map.get(app.id) ?? null);
        const packages = found.map((resolution) => (resolution ? packageText(resolution) : ""));
        return {
          id: app.id,
          name: app.name,
          sources: found.map((resolution) => (resolution ? letterOf(resolution) : NOWHERE)).join(""),
          packages: new Set(packages).size === 1 ? packages.slice(0, 1) : packages,
        };
      }),
    })),
  };
}
