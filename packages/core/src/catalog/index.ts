import { DISTROS, type Distro, type DistroId } from "../distros";
import { browsers } from "./apps/browsers";
import { cli } from "./apps/cli";
import { communication } from "./apps/communication";
import { development } from "./apps/development";
import { editors } from "./apps/editors";
import { gaming } from "./apps/gaming";
import { infra } from "./apps/infra";
import { media } from "./apps/media";
import { productivity } from "./apps/productivity";
import { system } from "./apps/system";
import { terminals } from "./apps/terminals";
import type { AppDefinition, AppSource, Category, ScriptInstaller, SourceType } from "./types";

export * from "./types";
export { EXTRA_REPOS, VENDOR_REPOS } from "./repos";
export type { AptRepo, ExtraRepo, RpmRepo, VendorRepo } from "./repos";

export const CATEGORIES: readonly Category[] = [
  { id: "browsers", name: "Browsers" },
  { id: "development", name: "Development" },
  { id: "cli", name: "CLI tools" },
  { id: "editors", name: "Editors and IDEs" },
  { id: "terminals", name: "Terminals and shells" },
  { id: "containers", name: "Containers and infra" },
  { id: "databases", name: "Databases" },
  { id: "communication", name: "Communication" },
  { id: "media", name: "Audio and video" },
  { id: "graphics", name: "Graphics and design" },
  { id: "productivity", name: "Productivity" },
  { id: "gaming", name: "Gaming" },
  { id: "system", name: "System utilities" },
  { id: "security", name: "Security and network" },
];

/** What each source is called where no distro is known. Everywhere else `sourceName` says which distro it is. */
export const SOURCE_LABELS: Record<SourceType, string> = {
  native: "Distro repositories",
  vendor: "Vendor repository",
  flatpak: "Flathub",
  aur: "AUR",
  snap: "Snap Store",
  script: "Official script",
};

/** The name of a source on one distro: "Fedora repositories". */
export function sourceName(source: SourceType, distro: DistroId): string {
  return source === "native" ? `${DISTROS[distro].shortName} repositories` : SOURCE_LABELS[source];
}

/** The word people know a source by: the command for repositories, the name for the rest. */
export function sourceTag(source: SourceType, distro: DistroId): string {
  if (source === "native") return DISTROS[distro].manager;
  return source === "flatpak" ? "flathub" : source;
}

/** The same sources in the middle of a sentence: "installed from the AUR". */
export const SOURCE_PLACES: Record<SourceType, string> = {
  native: "the distro repositories",
  vendor: "the vendor repository",
  flatpak: "Flathub",
  aur: "the AUR",
  snap: "the Snap Store",
  script: "the official script",
};

/** The place on one distro: "installed from the Fedora repositories". */
export function sourcePlace(source: SourceType, distro: DistroId): string {
  return source === "native" ? `the ${sourceName(source, distro)}` : SOURCE_PLACES[source];
}

/** What a source installs: its packages, or the site its script comes from. `fullAddress` gives the whole URL of the script. */
export function packageText({ packages, installer }: { packages: readonly string[]; installer?: ScriptInstaller }, { fullAddress = false } = {}): string {
  if (!installer) return packages.join(" ");
  return fullAddress ? installer.url : new URL(installer.url).hostname;
}

const all: readonly AppDefinition[] = [
  ...browsers,
  ...development,
  ...cli,
  ...editors,
  ...terminals,
  ...infra,
  ...communication,
  ...media,
  ...productivity,
  ...gaming,
  ...system,
];

const categoryOrder = new Map(CATEGORIES.map((category, index) => [category.id, index]));

/** Every app, grouped by category in display order. */
export const CATALOG: readonly AppDefinition[] = [...all].sort(
  (a, b) => (categoryOrder.get(a.category) ?? 0) - (categoryOrder.get(b.category) ?? 0),
);

const byId: ReadonlyMap<string, AppDefinition> = new Map(CATALOG.map((app) => [app.id, app]));

export function getApp(id: string): AppDefinition | undefined {
  return byId.get(id);
}

/** Every source that can install `app` on `distro`, in no particular order of preference. */
export function sourcesFor(app: AppDefinition, distro: DistroId): AppSource[] {
  const sources: AppSource[] = [];
  const caveat = (type: SourceType) =>
    app.caveats?.[type] ?? (type === "native" ? app.caveats?.[`native:${distro}`] : undefined);
  const withCaveat = <T extends AppSource>(source: T): T => {
    const text = caveat(source.type);
    return text ? { ...source, caveat: text } : source;
  };

  const native = app.native?.[distro];
  if (native) {
    sources.push(
      withCaveat({
        type: "native",
        packages: native.packages,
        ...(native.extraRepo ? { extraRepo: native.extraRepo } : {}),
      }),
    );
  }
  if (app.vendor?.distros.includes(distro)) {
    sources.push(withCaveat({ type: "vendor", packages: app.vendor.packages, repo: app.vendor.repo }));
  }
  if (app.flatpak) sources.push(withCaveat({ type: "flatpak", packages: [app.flatpak] }));
  if (app.aur && distro === "arch") sources.push(withCaveat({ type: "aur", packages: app.aur }));
  if (app.snap && DISTROS[distro].snap.supported) {
    sources.push(withCaveat({ type: "snap", packages: [app.snap.name], classic: app.snap.classic }));
  }
  if (app.script && !app.script.excludes?.includes(distro)) {
    sources.push(withCaveat({ type: "script", packages: [app.id], installer: app.script }));
  }
  return sources;
}

/** Notes under a distro or `native` are about the package in its repositories, so they go with no other source. */
export function noteFor(app: AppDefinition, distro: DistroId, source: SourceType = "native"): string | undefined {
  const packaged = source === "native" ? (app.notes?.[distro] ?? app.notes?.native) : undefined;
  return packaged ?? app.notes?.all;
}

// ---- Search

const normalize = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/** Spaces, dashes and dots come and go in what people type. "+" and "#" tell C++ and C# from C. */
const wordsOf = (text: string): string[] => normalize(text).split(/[^\p{L}\p{N}+#]+/u).filter(Boolean);

/** What something can be found by, from what it is called to what is only said about it. */
export interface Searchable {
  names: readonly string[];
  tags: readonly string[];
  /** Names of packages, which only match as they are written. */
  packages: readonly string[];
  about: string;
}

/** Texts with their spaces taken out, so that "vs code" finds "vscode" and the other way around. */
interface Spellings {
  whole: readonly string[];
  words: readonly string[];
  /** Any words in a row: "obs", "obsstudio" and "studio". */
  runs: readonly string[];
}

function spellingsOf(texts: readonly string[]): Spellings {
  const split = texts.map(wordsOf);
  return {
    whole: split.map((words) => words.join("")),
    words: split.flat(),
    runs: split.flatMap((words) => words.flatMap((_, start) => words.slice(start).map((_, length) => words.slice(start, start + length + 1).join("")))),
  };
}

export interface SearchEntry {
  names: Spellings;
  tags: Spellings;
  packages: string;
  about: string;
}

export const searchEntry = ({ names, tags, packages, about }: Searchable): SearchEntry => ({
  names: spellingsOf(names),
  tags: spellingsOf(tags),
  packages: normalize(packages.join(" ")),
  about: normalize([about, ...tags].join(" ")),
});

interface Term {
  typed: string;
  spelling: string;
}

/** From the exact name down to a passing mention. 0 when it is nowhere. */
function scoreTerm({ typed, spelling }: Term, { names, tags, packages, about }: SearchEntry): number {
  const begins = (text: string) => text.startsWith(spelling);
  if (names.whole.includes(spelling)) return 10;
  if (names.runs.includes(spelling)) return 9;
  if (names.whole.some(begins)) return 8;
  const inside = names.words.some((word) => word.includes(spelling));
  // "ssh" is a tag of OpenSSH and of Fail2ban, but only one of them is called that.
  if (tags.runs.includes(spelling)) return inside ? 7 : 6;
  if (names.runs.some(begins)) return 5;
  if (inside) return 4;
  if (tags.runs.some(begins)) return 3;
  if (packages.includes(typed)) return 2;
  return about.includes(typed) ? 1 : 0;
}

/**
 * What a query finds, best first: every word of it has to match, or all of them
 * together as one name. Equal matches keep their order, and an empty query
 * finds everything.
 */
export function rankMatches<T extends { search: SearchEntry }>(query: string, items: readonly T[]): T[] {
  if (query.trim() === "") return [...items];
  const terms = query
    .trim()
    .split(/\s+/)
    .map((word): Term => ({ typed: normalize(word), spelling: wordsOf(word).join("") }))
    .filter(({ spelling }) => spelling !== "");
  if (terms.length === 0) return [];
  const phrase: Term = { typed: terms.map(({ typed }) => typed).join(" "), spelling: terms.map(({ spelling }) => spelling).join("") };
  const score = ({ search }: T): number => {
    let sum = 0;
    for (const term of terms) {
      const points = scoreTerm(term, search);
      if (points === 0) return scoreTerm(phrase, search);
      sum += points;
    }
    return Math.max(sum / terms.length, scoreTerm(phrase, search));
  };
  return items
    .map((item) => ({ item, score: score(item) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}

const searchIndex = CATALOG.map((app) => ({
  app,
  search: searchEntry({
    names: [app.name, app.id, ...(app.searchNames ?? [])],
    tags: app.tags,
    packages: [
      ...Object.values(app.native ?? {}).flatMap((native) => native.packages),
      ...(app.vendor?.packages ?? []),
      ...(app.aur ?? []),
      ...(app.flatpak ? [app.flatpak] : []),
      ...(app.snap ? [app.snap.name] : []),
      ...(app.aliases ?? []),
    ],
    about: `${app.description} ${CATEGORIES.find((category) => category.id === app.category)?.name ?? ""}`,
  }),
}));

const searchOf = new Map(searchIndex.map(({ app, search }) => [app.id, search]));
/** What finds an app, for a search over more than the catalog. */
export const appSearch = ({ id }: AppDefinition): SearchEntry => searchOf.get(id) ?? searchEntry({ names: [id], tags: [], packages: [], about: "" });

/** The same for a distro: people look for the name of the derivative they run. */
export const distroSearch = ({ name, manager, derivatives, derivativesLabel, searchNames = [] }: Distro): SearchEntry =>
  searchEntry({ names: [name, ...derivatives, ...derivativesLabel.split(", "), ...searchNames], tags: ["switch", "change", "use", "distro", manager], packages: [], about: "" });

/** Finds apps by name, tag, package or description, in this order. */
export const searchCatalog = (query: string): AppDefinition[] => rankMatches(query, searchIndex).map(({ app }) => app);
