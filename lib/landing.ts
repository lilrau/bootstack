import {
  applyImport,
  CATALOG,
  CATEGORIES,
  createPlan,
  createProfile,
  defaultImportChoice,
  DISTRO_LIST,
  importPackages,
  parsePackageText,
  resolveApp,
  SOURCE_TYPES,
  packageText,
  SOURCE_PLACES,
  sourceName,
  sourceTag,
  type DistroId,
  type SourceType,
} from "@bootstack/core";

/*
 * Everything the landing page shows is computed here from the catalog and the
 * real planner when the site is built. The browser gets the results, not the
 * core.
 */

export interface WallApp {
  id: string;
  name: string;
  /** One letter per distro, in the order of `Wall.distros`: `LETTERS` here, `SOURCE_OF` in the hero. */
  sources: string;
  /** Package names per distro. One entry when they are the same everywhere. */
  packages: string[];
}

export interface WallDistro {
  id: DistroId;
  name: string;
  /** Sources in use, with how many apps come from each. */
  counts: { source: SourceType; label: string; tag: string; count: number }[];
}

export interface Wall {
  distros: WallDistro[];
  categories: { id: string; name: string; apps: WallApp[] }[];
}

const LETTERS: Record<SourceType, string> = { native: "n", vendor: "v", flatpak: "f", aur: "a", snap: "s", script: "x" };
export const NOWHERE = "-";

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
          sources: found.map((resolution) => (resolution ? LETTERS[resolution.source] : NOWHERE)).join(""),
          packages: new Set(packages).size === 1 ? packages.slice(0, 1) : packages,
        };
      }),
    })),
  };
}

/** What `pacman -Qe` prints on a developer's Arch laptop. */
export const OLD_MACHINE = `base 3-2
docker 1:29.3.0-1
fd 10.3.0-1
firefox 149.0-1
github-cli 2.88.0-1
linux 6.19.6.arch1-1
neovim 0.12.1-2
nodejs 26.1.0-1
python 3.14.3-1
steam 1.0.0.85-1
visual-studio-code-bin 1.111.0-1
yay 12.5.7-1`;

/** The same list, moved to Fedora by the importer the builder and the CLI use. */
export function migration() {
  const target = "fedora";
  const profile = createProfile({ distro: target });
  const { lists, unknown } = parsePackageText(OLD_MACHINE, target);
  const result = importPackages(lists, unknown, profile);
  const plan = createPlan(applyImport(profile, result, defaultImportChoice(result)));
  return {
    from: "Arch Linux",
    to: plan.items.length,
    system: result.system,
    apps: result.apps.flatMap((app) =>
      app.becomes
        ? [
            {
              id: app.id,
              name: app.name,
              before: app.packages.join(" "),
              after: app.becomes.source === "script" ? SOURCE_PLACES.script : app.becomes.packages.join(" "),
              source: app.becomes.source,
              tag: sourceTag(app.becomes.source, target),
            },
          ]
        : [],
    ),
  };
}

/** The stages of a real plan, with the commands of each. */
export function samplePlan() {
  const plan = createPlan(
    createProfile({
      distro: "fedora",
      apps: ["git", "docker", "vscode", "zsh", "steam", "spotify", "starship"].map((id) => ({ id })),
      steps: [
        { type: "shell", shell: "zsh" },
        { type: "dotfiles", repo: "https://github.com/you/dotfiles", method: "stow" },
      ],
    }),
  );
  return plan;
}
