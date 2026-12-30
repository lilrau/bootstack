import { CATALOG, sourcesFor } from "./catalog";
import { DISTRO_LIST, DISTROS, NATIVE_MANAGERS, type DistroId, type NativeManager } from "./distros";
import { barePackageName, createShellReader, heredocEnd, isFlatpakRuntime, isShellSyntax, logicalLines, runsHeredoc, splitPrompt, withoutComment, type ImportManager, type Install, type Listing } from "./import-shell";
import { isSnapRuntime } from "./scan";
import { customPackageError } from "./schema";

/**
 * Reads whatever people have at hand: the output of a package manager, several
 * of them one after the other, a plain list of names, or the install script
 * they already keep.
 */
export type { ImportManager } from "./import-shell";

export interface PackageList {
  manager: ImportManager;
  /** Human description of what was recognized, such as "apt list". */
  format: string;
  /**
   * `app` is a catalog ID: the text has the name of the app, like "VS Code", and
   * not of a package. `installer` says that its official script installed it.
   */
  packages: { name: string; classic: boolean; app?: string; installer?: true }[];
  /** The list has every installed package, not only the ones somebody asked for. */
  includesDependencies: boolean;
}

const ARCHITECTURE = "(?:x86_64(?:_v\\d)?|amd64|aarch64|arm64|armv[67]\\w*|armhf|armel|i[3-6]86|ppc64(?:le|el)?|s390x|riscv64|loong(?:64|arch64)|mips64el|noarch|any|all|src|\\(none\\))";

/** Headers, progress and separators that carry no package. */
const NOISE = new RegExp(
  `^(?:${[
    // Progress, in any language: "Loading repository data...".
    "\\p{Lu}.*\\.\\.\\.$",
    "(?:WARNING|N|E|W|Hit|Get|Ign|Err|Error|error|warning)(?::|\\s\\d)",
    "[|+]{0,3}[-/ ]*(?:Desired=|Status=|Err\\?=)",
    "\\|\\|[/|] Name",
    "Installed [Pp]ackages",
    "Last metadata",
    "Updating and loading",
    "Updating Subscription",
    "Repositories loaded",
    "Loaded plugins",
    "Refreshing service",
    "Retrieving repository",
    "(?:Reading|Building) \\w+ \\w+\\.\\.\\.",
    "Packages installed by user",
    "fetch https?:",
    "OK: \\d",
    "gpg-pubkey-",
    "\\[sudo\\]",
    // apk keeps conflicts and groups of its own next to the names in /etc/apk/world.
    "!\\S+$",
    "\\.[\\w-]+=\\d",
    "Application ID\\b",
    "Ref\\s+\\S",
    "\\p{Lu}{1,2}\\s*\\|",
    "[╭┌][─━]",
    "[^\\p{L}\\p{N}]*$",
    "(?:Start-Date|End-Date|Requested-By|Install|Reinstall|Upgrade|Downgrade|Remove|Purge): ",
    "when: \\d",
    // Shells that miss a command: "zsh: command not found: flatpak".
    "(?:-|\\S*/)?(?:ba|z|fi|da|a|k)?sh: (?:.*: |[Uu]nknown )",
    "```",
  ].join("|")})`,
  "u",
);
/** First line of `flatpak list` and `snap list`. The titles are translated, but not these two. */
const TABLE_HEADER = /^(?:Name|Nome|Nom|Nombre|Naam|Namn|Navn|Nazwa|Název|Имя|Название|名前|名称|名稱|이름)(?=\s).*\s(ID|Rev)(?=\s|$)/u;
/** The packages below this header are not installed. */
const AVAILABLE = /^(?:Available|Pacotes disponíveis|Paquetes disponibles|Paquets disponibles|Verfügbare Pakete)\b/u;
const INSTALLED = /^(?:Installed|Pacotes instalados|Paquetes instalados|Paquets installés|Installierte Pakete)/u;

// ---- Rows of a listing, from most to least specific

interface Row {
  manager: ImportManager | "rpm";
  format: string;
  name: string;
  classic?: boolean;
  /** Not installed, or only because something else needs it. */
  leftOut?: boolean;
  /** Whether the format prints dependencies too, or null when it does not say. */
  complete: boolean | null;
}

const APT_NAME = "[a-z0-9][a-z0-9+.-]*";
const APT_LIST = new RegExp(`^(${APT_NAME})/\\S+\\s+\\S+\\s+${ARCHITECTURE}(?:\\s+\\[(.*)\\])?$`);
const DPKG_ROW = new RegExp(`^[uirph]([ncHUFWti])R?\\s+(${APT_NAME})(?::\\S*)?\\s+(?:\\S*\\d\\S*|<none>)(?:\\s|$)`);
const DPKG_SELECTION = new RegExp(`^(${APT_NAME})(?::\\S+)?(?:\\t|\\s{2,})\\s*(install|hold|deinstall|purge)$`);
const DPKG_QUERY = new RegExp(`^(${APT_NAME})(?::\\S+)?\\t(?=\\S*\\d)\\S+$`);
const APK_ROW = new RegExp(`^([A-Za-z0-9._][\\w.+-]*?)-\\d[^\\s-]*-r\\d+(?:\\s+${ARCHITECTURE}\\s+\\{.*\\}\\s+\\(.*\\)(\\s+\\[.*\\])?|\\s+-\\s.*)?$`);
const RPM_NAME = new RegExp(`^([A-Za-z0-9][\\w.+-]*)-(?:\\d+:)?[^\\s:-]*\\d[^\\s:-]*-[^\\s-]*\\d[^\\s-]*\\.${ARCHITECTURE}$`);
// A narrow terminal moves the version or the repository to the next line.
const DNF_ROW = new RegExp(`^([A-Za-z0-9][\\w.+-]*)\\.${ARCHITECTURE}(\\s+(?:\\d+:)?[^\\s:-]+-[^\\s-]+(?:\\s+\\S+)?)?$`);
const PACMAN_ROW = /^([A-Za-z0-9@_+][\w@.+-]*) (?:\d+:)?[^\s-]*\d[^\s-]*-\d+(?:\.\d+)?(?: -> \S+)?(?: \[ignored\])?$/;
const PACMAN_SEARCH = /^([\w-]+)\/([\w@.+-]+) (?:\d+:)?[^\s-]+-\d+(?:\.\d+)?(?:\s.*)?$/;
const ZYPPER_STATUS = /^(?:i[+l]*|vl?|l|!|)$/;
const ZYPPER_NOT_PACKAGE = /^(?:pattern|product|patch|application|srcpackage)$/;

const cellsOf = (line: string) => line.split("|").map((cell) => cell.trim());

/** Where the columns of a zypper table are. Its header is translated, and so are the types. */
interface ZypperTable {
  name: number;
  /** Position of the type, counted from the end when negative. Not every table has one. */
  type: number | null;
  /** The type most rows have, which is "package" in some language. */
  usual: string | undefined;
}
const NO_HEADER: ZypperTable = { name: 1, type: null, usual: undefined };

function readZypperHeader(lines: readonly string[], separator: number): ZypperTable {
  const header = cellsOf(lines[separator - 1] ?? "");
  const name = header.findIndex((cell) => /^(?:n[aáoi]|имя|назв|名)/iu.test(cell));
  // `zypper search` has four columns and ends with the type. With details it has six.
  const type = header.length === 4 ? -1 : header.length === 6 ? 2 : null;
  const counts = new Map<string, number>();
  for (let row = separator + 1; type !== null && lines[row]?.includes("|"); row += 1) {
    const cell = cellsOf(lines[row] ?? "").at(type) ?? "";
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
  }
  const [usual] = [...counts].reduce<[string | undefined, number]>((most, entry) => (entry[1] > most[1] ? entry : most), [undefined, 0]);
  return { name: name > 0 ? name : 1, type, usual };
}

function readZypperRow(line: string, { name: column, type, usual }: ZypperTable, table: boolean): Row | null {
  const cells = cellsOf(line);
  const [status = ""] = cells;
  const name = cells[column];
  if (cells.length < 3 || !name || !ZYPPER_STATUS.test(status) || (status === "" && !table)) return null;
  const otherType = type !== null && usual !== undefined && cells.at(type) !== usual;
  const leftOut = !/^i.*\+/.test(status) || otherType || cells.slice(column + 1).some((cell) => ZYPPER_NOT_PACKAGE.test(cell));
  return { manager: "zypper", format: "zypper", name, leftOut, complete: false };
}

const APP_ID = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*){2,}$/;
/** Host names and files have dots too. */
const NOT_APP_ID = /^www\.|\.(?:com|org|net|io|dev|sh|gz|xz|zst|conf|list|txt|json|service|timer|desktop|deb|rpm|repo|gpg|asc|key|x86_64|noarch|i686|aarch64)$/;
const FLATPAK_IDS = CATALOG.flatMap((app) => app.flatpak ?? []);

/** A narrow terminal cuts IDs, like "…m.github.tchx84.Flatseal". The catalog knows how most of them go on. */
function completeAppId(cut: string): string | null {
  const [start = "", end = ""] = cut.split("…");
  const candidates = start.length + end.length < 6 ? [] : FLATPAK_IDS.filter((id) => id.startsWith(start) && id.endsWith(end));
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/**
 * `table` says that a header or command announced it, so single spaces may
 * separate the columns. In a narrow terminal some of them do, next to wider gaps.
 */
function readFlatpakRow(line: string, table: boolean): Row[] | null {
  if (!/[.…]/.test(line)) return null;
  const words = line.split(table || /\S\s{2,}\S/.test(line) ? /\s+/ : /\t/);
  const several = line.split(/[\s,;]+/);
  const cells = several.every((word) => APP_ID.test(word) && !NOT_APP_ID.test(word)) ? several : words;
  const rows: Row[] = [];
  for (const cell of cells) {
    const row = (name: string, leftOut = isFlatpakRuntime(name)): Row => ({ manager: "flatpak", format: "flatpak list", name, leftOut, complete: false });
    if (cell.includes("…") && cell.length > 1 && !/\s/.test(cell)) {
      if (isFlatpakRuntime(cell)) return [row(cell)];
      const id = completeAppId(cell);
      if (id) return [row(id)];
      continue;
    }
    const id = barePackageName("flatpak", cell.trim());
    if (!APP_ID.test(id) || NOT_APP_ID.test(id)) continue;
    rows.push(row(id, cell.startsWith("runtime/") || isFlatpakRuntime(id)));
    if (cells !== several) break;
  }
  return rows.length > 0 ? rows : null;
}

function readSnapRow(line: string, table: boolean): Row | null {
  if (!/\sx?\d+\s/.test(line)) return null;
  const cells = line.split(/\s+/);
  const [name = "", , revision = "", channel = ""] = cells;
  if (!/^[a-z0-9](?:-?[a-z0-9])*$/.test(name) || !/^x?\d+$/.test(revision) || cells.length < (table ? 5 : 6) || cells.length > 6) return null;
  if (!table && !/[/…]|^[-–]$/.test(channel)) return null;
  const notes = (cells.at(-1) ?? "").split(",");
  return { manager: "snap", format: "snap list", name, classic: notes.includes("classic"), leftOut: isSnapRuntime(name, notes), complete: false };
}

/** The states that `apt list` puts in brackets are translated: "automatic", "automático", "otomatik", "автоматически". */
const APT_AUTOMATIC = /(?:^|[\s,])auto|автомат|自动|自動|자동|otomatik|tự động|αυτόματα|อัตโนมัติ/iu;
/** Removed, but its settings are still there: "residual-config", "Konfiguration-verbleibend". */
const APT_REMOVED = /residual|[ck]onfig|yapılandırma|настроек|inställning|設定|配置|ค่าตั้ง/iu;

function readRow(line: string, context: Listing | null, table: ImportManager | null, zypper: ZypperTable): Row[] | null {
  let match = APT_LIST.exec(line);
  if (match?.[1]) {
    const status = match[2] ?? "";
    const leftOut = status === "" || APT_AUTOMATIC.test(status) || APT_REMOVED.test(status);
    return [{ manager: "apt", format: "apt list", name: match[1], leftOut, complete: false }];
  }
  match = DPKG_ROW.exec(line);
  if (match?.[2]) return [{ manager: "apt", format: "dpkg -l", name: match[2], leftOut: /[nc]/.test(match[1] ?? ""), complete: true }];
  match = DPKG_SELECTION.exec(line);
  if (match?.[1]) return [{ manager: "apt", format: "dpkg --get-selections", name: match[1], leftOut: /^(?:deinstall|purge)$/.test(match[2] ?? ""), complete: true }];
  match = DPKG_QUERY.exec(line);
  if (match?.[1]) return [{ manager: "apt", format: "dpkg-query", name: match[1], complete: true }];
  if (line.includes("|")) {
    const row = readZypperRow(line, zypper, table === "zypper");
    return row && [row];
  }
  match = APK_ROW.exec(line);
  if (match?.[1]) return [{ manager: "apk", format: "apk list", name: match[1], leftOut: line.includes(" {") && !match[2], complete: true }];
  match = RPM_NAME.exec(line);
  if (match?.[1]) {
    const manager = context?.manager === "dnf" || context?.manager === "zypper" ? context.manager : "rpm";
    return [{ manager, format: "rpm names", name: match[1], complete: context?.complete ?? null }];
  }
  match = DNF_ROW.exec(line);
  if (match?.[1]) return [{ manager: "dnf", format: "dnf list", name: match[1], complete: true }];
  match = PACMAN_ROW.exec(line);
  if (match?.[1]) return [{ manager: context?.manager === "aur" ? "aur" : "pacman", format: "pacman -Q", name: match[1], complete: context?.complete ?? null }];
  match = PACMAN_SEARCH.exec(line);
  if (match?.[1] && match[2]) return [{ manager: "pacman", format: "pacman -Q", name: match[2], leftOut: match[1] !== "local" && !/\[[^\]]*\](?:\s|$)/.test(line), complete: context?.complete ?? null }];

  const snap = readSnapRow(line, table === "snap" || context?.manager === "snap");
  return snap ? [snap] : readFlatpakRow(line, table === "flatpak" || context?.manager === "flatpak");
}

// ---- Plain names

interface NameIndex {
  byManager: ReadonlyMap<NativeManager, ReadonlySet<string>>;
  packages: ReadonlySet<string>;
  /** Catalog IDs by how people write the app: "VS Code", "node.js". */
  apps: ReadonlyMap<string, string>;
  /** Every beginning of those, to tell early that no app is called like this. */
  beginnings: ReadonlySet<string>;
}

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9+#]/g, "");

let index: NameIndex | undefined;
function nameIndex(): NameIndex {
  if (index) return index;
  const byManager = new Map(NATIVE_MANAGERS.map((manager) => [manager, new Set<string>()]));
  const apps = new Map<string, string>();
  for (const app of CATALOG) {
    apps.set(squash(app.id), app.id);
    apps.set(squash(app.name), app.id);
    for (const { id, manager } of Object.values(DISTROS)) {
      for (const source of sourcesFor(app, id)) {
        if (source.type === "native" || source.type === "vendor" || source.type === "aur") for (const name of source.packages) byManager.get(manager)?.add(name);
      }
    }
  }
  const beginnings = new Set([...apps.keys()].flatMap((name) => Array.from(name, (_, end) => name.slice(0, end + 1))));
  index = { byManager, packages: new Set([...byManager.values()].flatMap((names) => [...names])), apps, beginnings };
  return index;
}

interface Name {
  name: string;
  /** Catalog ID of the app that is called like this. It may be a package too, on some distro. */
  app?: string;
}

/** The package or app somebody means, or null when nothing in the catalog is called like that. */
function familiarName(word: string): Name | null {
  const { packages, apps } = nameIndex();
  const app = apps.get(squash(word));
  const name = [word, word.toLowerCase()].find((spelling) => packages.has(spelling)) ?? (app ? word : null);
  return name === null ? null : app ? { name, app } : { name };
}

/** Names that only one family has, for lists without a command above them. */
const HALLMARKS: Record<NativeManager, RegExp> = {
  apt: /^(?:apt|dpkg|base-files|bsdutils|init-system-helpers|lib.*-dev|ubuntu-.*)$/,
  pacman: /^(?:base|base-devel|pacman.*|linux(?:-lts|-zen)?-headers|.*-git|.*-bin|yay|paru|archlinux-.*|lib32-.*|ttf-.*|otf-.*)$/,
  dnf: /^(?:dnf.*|rpmfusion-.*|fedora-.*|epel-release|.*-devel|.*-langpack.*|kernel-core)$/,
  zypper: /^(?:zypper.*|libzypp.*|aaa_base.*|patterns-.*|openSUSE-.*|.*-lang|kernel-default.*)$/,
  apk: /^(?:apk-tools|alpine-.*|busybox.*|musl.*|openrc|.*-openrc|linux-lts)$/,
};

/** The manager that most of these names belong to. The first one wins a tie. */
function guessManager(names: readonly string[], candidates: readonly NativeManager[]): NativeManager | null {
  const { byManager, apps } = nameIndex();
  let best: NativeManager | null = null;
  let bestScore = -1;
  for (const manager of candidates) {
    // "spotify" may be the package of one distro, but also just the name of the app.
    const score = names.reduce((sum, name) => sum + (byManager.get(manager)?.has(name) && !apps.has(squash(name)) ? 1 : 0) + (HALLMARKS[manager].test(name) ? 2 : 0), 0);
    if (score > bestScore) [best, bestScore] = [manager, score];
  }
  return best;
}

/** What the histories of bash, zsh, fish and apt put in front of a command. */
const HISTORY = /^(?:\d+\*?\s+\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d)?\s+|: \d+:\d+;|- cmd:\s+|Commandline:\s+)/;
/** Marks of a list, a quote or a task in front of a name or command, and counts like those of `uniq -c`. */
const BULLET = /^(?:>\s*)*(?:(?:[-*•+◦▪‣–]|\d+[.)]?)\s+)?(?:\[[ xX]?\]\s+)?/u;
function withoutMarkup(line: string): string {
  const body = line.replace(HISTORY, "").replace(BULLET, "").replace(/\[([^\]]{1,80})\]\([^)\s]*\)/g, "$1");
  return /^\|\s*([^|]+?)\s*\|/.exec(body)?.[1] ?? /^(`+|\*\*)([^`*]+)\1$/.exec(body)?.[2] ?? body;
}
const STOP_WORDS = new Set("a also an and app application applications apps are by e et etc for from i in install installed is it like me my need needs of on or package packages please plus some that the these this to tools und use used using with y you".split(" "));
const FILE = /\.(?:txt|sh|md|json|deb|rpm|conf|log|list|gz|xz|zst|zip|py|ya?ml|toml|service|appimage)$/i;

const isNameLike = (word: string) => customPackageError("native", word) === null && /[a-z]/i.test(word) && !word.includes("@") && !/^\d+(?:[.:~-]\d|$)/.test(word) && !FILE.test(word);
const cleanWord = (word: string) => word.replace(/^["'`*([{<]+|["'`*)\]}>,.;:!?]+$/g, "");

/** The app whose name starts at this word and has several, like "Visual Studio Code", and how many. */
function appAt(words: readonly string[], position: number): { app: Name; length: number } | null {
  const { apps, beginnings } = nameIndex();
  let found: { app: Name; length: number } | null = null;
  let written = "";
  for (let length = 1; position + length <= words.length; length += 1) {
    written += squash(words[position + length - 1] ?? "");
    if (!beginnings.has(written)) break;
    const app = length > 1 ? apps.get(written) : undefined;
    if (app) found = { app: { name: words.slice(position, position + length).join(" "), app }, length };
  }
  return found;
}

interface Names {
  names: Name[];
  /** Words next to them that are no known name. */
  rest: string[];
}

/**
 * Reads a line that is no command and no row. `manager` is set when a command
 * above says whose names these are, so they are exact; otherwise people may
 * have written "VS Code, Firefox and git".
 */
function readNames(line: string, manager: ImportManager | "rpm" | null): Names | null {
  const names: Name[] = [];
  const unfamiliar: string[] = [];
  let prose = false;
  const words = line.split(/[\s,;]+/).map(cleanWord).filter(Boolean);
  for (let position = 0; position < words.length; position += 1) {
    const long = manager ? null : appAt(words, position);
    if (long) {
      names.push(long.app);
      position += long.length - 1;
      prose = true;
      continue;
    }
    const word = barePackageName(manager ?? "apt", words[position] ?? "");
    if (STOP_WORDS.has(word.toLowerCase())) {
      prose = true;
      continue;
    }
    // A repository tag of apk: ripgrep@edge.
    const known = familiarName(word) ?? familiarName(word.replace(/@.*$/, ""));
    if (!known) unfamiliar.push(word);
    names.push(manager || !known ? { name: word } : known);
  }
  const familiar = names.length - unfamiliar.length;
  if (names.length === 0) return null;
  if (!prose && unfamiliar.every(isNameLike)) {
    // A capital alone is a heading, like "Browsers".
    if (names.length === 1) return manager || familiar === 1 || !/^[A-Z][a-z]+$/.test(unfamiliar[0] ?? "") ? { names, rest: [] } : null;
    return familiar > 0 && familiar * (manager ? 8 : 4) >= names.length ? { names, rest: [] } : null;
  }
  return familiar > 0 && familiar * 2 >= names.length ? { names: names.filter(({ name }) => !unfamiliar.includes(name)), rest: unfamiliar } : null;
}

/** "Editors: vim, neovim" and "vlc - plays everything": a heading with names, or a name with a description. */
function readNote(line: string, manager: ImportManager | "rpm" | null): Names | null {
  if (manager) return readNames(line, manager);
  const heading = /^(\S+(?:\s\S+){0,4}):$/.exec(line)?.[1];
  if (heading) {
    const name = familiarName(heading);
    return { names: name ? [name] : [], rest: [] };
  }
  const [, head, tail] = /^(\S.{0,60}?)(?::\s+|\s+[-–—]+\s+|\s+(?=\())(\S.*)$/u.exec(line) ?? [];
  if (head && tail) {
    const name = familiarName(cleanWord(head));
    const names = readNames(tail, manager);
    if (name) return { names: [name, ...(names?.rest.length === 0 && names.names.every((other) => familiarName(other.name)) ? names.names : [])], rest: [] };
    if (names?.names.some((other) => familiarName(other.name))) return names;
  }
  return readNames(line, manager);
}

// ---- BootStack's own script

/** Format of the lists in a script that BootStack wrote. Everything in them was in a setup. */
export const OWN_FORMAT = "BootStack script";

/** What an install script that BootStack wrote says about the setup behind it. */
export interface OwnScript {
  distro: DistroId;
  lists: PackageList[];
  unknown: string[];
  /** Titles of its steps. The script has the commands they became, which say too little to get them back. */
  steps: string[];
}

/**
 * Reads the calls in `main` and nothing else: the rest of the script is full of
 * package managers that it only asks questions.
 */
export function parseOwnScript(text: string): OwnScript | null {
  if (!/^# Generated by BootStack\b/m.test(text)) return null;
  const lines = cleanText(text).split("\n");
  const distro = DISTRO_LIST.find(({ name, manager }) => lines.some((line) => line.startsWith(`# Target: ${name} (${manager})`)));
  if (!distro) return null;

  const lists = new Map<ImportManager, PackageList>();
  const unknown: string[] = [];
  const add = (manager: ImportManager, ...packages: PackageList["packages"]) => {
    const list = lists.get(manager) ?? { manager, format: OWN_FORMAT, packages: [], includesDependencies: false };
    lists.set(manager, list);
    for (const entry of packages) if (!list.packages.some((other) => other.name === entry.name)) list.packages.push(entry);
  };
  const named = (words: readonly string[]) => words.map((name) => ({ name, classic: false }));
  const read = ([call, first = "", ...rest]: readonly string[]) => {
    if (call === "native_install") add(distro.manager, ...named(rest));
    else if (call === "flatpak_install") add("flatpak", ...named([first, ...rest]));
    else if (call === "aur_install") add("aur", ...named([first, ...rest]));
    else if (call === "snap_install") add("snap", { name: first, classic: rest.includes("--classic") });
    else if (call === "script_install") {
      if (CATALOG.some((app) => app.id === first)) add(distro.manager, { name: first, classic: false, app: first, installer: true });
      else unknown.push(`${call} ${first}`);
    }
  };

  const main = lines.indexOf("main() {");
  let heredoc: string | null = null;
  let call = "";
  for (const line of main === -1 ? [] : lines.slice(main + 1)) {
    if (heredoc !== null) {
      if (line === heredoc) heredoc = null;
      continue;
    }
    call += `${line.replace(/\\$/, "")} `;
    if (line.endsWith("\\")) continue;
    read(call.trim().split(/\s+/));
    heredoc = heredocEnd(call);
    call = "";
  }

  const heading = lines.indexOf("# After the packages:");
  const steps: string[] = [];
  for (let row = heading + 1; heading !== -1 && lines[row]?.startsWith("#   - "); row += 1) steps.push((lines[row] ?? "").slice("#   - ".length));
  return { distro: distro.id, lists: [...lists.values()], unknown, steps };
}

// ---- Whole text

/** Libraries every system has and nobody installs by hand. */
const LOW_LEVEL = new Set(
  "acl attr expat gcc-libs glibc glibc-common gmp keyutils libacl libacl1 libattr libcap libcrypt1 libcrypto3 libffi libgcc libgcc_s1 libidn2 libpsl libselinux1 libssl3 libstdc++ libstdc++6 libxcrypt libz1 libzstd musl ncurses-libs pcre2 readline xz-libs zlib zlib-ng-compat zstd-libs".split(" "),
);

interface Collected {
  manager: ImportManager | "rpm" | null;
  format: string;
  complete: boolean | null;
  packages: Map<string, { classic: boolean; app: string | undefined }>;
}

/** Keeps the lists in the order they were found, each name once. */
class Collection {
  readonly lists = new Map<string, Collected>();

  list({ manager, format, complete }: Omit<Collected, "packages">): Collected {
    const key = `${manager}:${format}:${complete}`;
    const list = this.lists.get(key) ?? { manager, format, complete, packages: new Map() };
    this.lists.set(key, list);
    return list;
  }

  add(list: Omit<Collected, "packages">, name: string, { classic = false, app }: { classic?: boolean | undefined; app?: string | undefined } = {}): void {
    const { packages } = this.list(list);
    packages.set(name, { classic: classic || (packages.get(name)?.classic ?? false), app });
  }
}

/** Marks around a name that only one manager writes: `git:i386`, `git@edge` and `!nano`, a Fedora release. */
const EVIDENCE: readonly [RegExp, NativeManager][] = [
  [/^[a-z0-9][a-z0-9+.-]*:(?:amd64|i386|arm64|armhf|all|any)$/, "apt"],
  [/^(?:![a-z0-9][\w.+-]*|\.[\w-]+=\d[\d.]*|[a-z0-9][\w.+-]*@(?:edge|testing|community|pinned))$/, "apk"],
  [/\.(?:fc|el|amzn)\d+\S*$/, "dnf"],
];

/** Decides what the lines alone could not: whose names these are and whether dependencies are in there. */
function settle(collected: Iterable<Collected>, target: DistroId, evidence: ReadonlySet<NativeManager>): PackageList[] {
  const own = DISTROS[target].manager;
  const native = [own, ...NATIVE_MANAGERS.filter((other) => other !== own)];
  const rpm = native.filter((manager) => manager === "dnf" || manager === "zypper");
  const debianOrAlpine = native.filter((manager) => (manager === "apt" || manager === "apk") && evidence.has(manager));
  const settled = new Collection();
  for (const list of collected) {
    const names = [...list.packages.keys()];
    const candidates = list.manager === "rpm" ? (evidence.has("dnf") ? (["dnf"] as const) : rpm) : debianOrAlpine.length > 0 ? debianOrAlpine : native;
    const manager = list.manager === null || list.manager === "rpm" ? (guessManager(names, candidates) ?? own) : list.manager;
    const complete = list.complete ?? (manager !== "apt" && names.filter((name) => LOW_LEVEL.has(name)).length >= 4);
    settled.list({ manager, format: list.format, complete });
    const known = manager === "aur" || manager === "flatpak" || manager === "snap" ? undefined : nameIndex().byManager.get(manager);
    for (const [name, { classic, app }] of list.packages) settled.add({ manager, format: list.format, complete }, name, { classic, app: known?.has(name) ? undefined : app });
  }
  return [...settled.lists.values()].map(({ manager, format, complete, packages }) => ({
    manager: manager === null || manager === "rpm" ? own : manager,
    format,
    packages: [...packages].map(([name, { classic, app }]) => (app ? { name, classic, app } : { name, classic })),
    includesDependencies: complete === true,
  }));
}

/** Drops colors, titles and other terminal codes, and the marks some editors leave. */
const cleanText = (text: string) =>
  text
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b\n]*(?:\u0007|\u001b\\)?|[ -/]+[0-~]|[0-~])/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b\ufeff]/g, "")
    .replace(/\r\n?/g, "\n");

export function parsePackageText(text: string, target: DistroId): { lists: PackageList[]; unknown: string[] } {
  const collection = new Collection();
  const unknown = new Set<string>();
  const readShell = createShellReader(DISTROS[target].manager);
  const lines = logicalLines(cleanText(text));
  const script = lines.some(isShellSyntax);
  const lastLine = new Map(lines.map((line, position) => [line.trim(), position]));
  /** The command whose output this is. */
  let context: Listing | null = null;
  let table: ImportManager | null = null;
  let zypper = NO_HEADER;
  let available = false;
  const evidence = new Set<NativeManager>();
  let heredoc: { end: string; feeds: Install | null } | null = null;
  /** Ends of the here documents that are scripts themselves, read like the rest. */
  const nested = new Set<string>();
  /** What the lines below the last prompt are: `noise` comes from an install command. */
  let output: "names" | "other" | "noise" = "names";
  /** The line above may go on in an indented one. */
  let wraps = false;

  for (const [position, raw] of lines.entries()) {
    const line = raw.trim();
    if (heredoc) {
      if (line === heredoc.end) heredoc = null;
      else if (heredoc.feeds) for (const { name } of readNames(line, heredoc.feeds.manager)?.names ?? []) collection.add({ manager: heredoc.feeds.manager, format: "install commands", complete: false }, name);
      continue;
    }
    if (nested.has(line)) continue;
    if (line === "") {
      table = null;
      wraps = false;
      continue;
    }
    if (/^[-=]+(?:\+[-=]+)+$/.test(line)) {
      zypper = readZypperHeader(lines, position);
      table = "zypper";
      continue;
    }
    if (AVAILABLE.test(line)) {
      available = true;
      continue;
    }
    if (INSTALLED.test(line)) available = false;
    if (/^Packages installed by user/.test(line)) context = { manager: "dnf", complete: false };
    const header = TABLE_HEADER.exec(line)?.[1];
    if (header) {
      table = header === "ID" ? "flatpak" : "snap";
      continue;
    }
    if (/^The following /.test(line)) {
      wraps = true;
      continue;
    }
    if (!script) for (const [pattern, manager] of EVIDENCE) if (pattern.test(line)) evidence.add(manager);
    // dpkg-query prints removed packages without a version.
    if (NOISE.test(line) || (raw.endsWith("\t") && context?.manager === "apt" && context.complete)) continue;

    const { prompt, command: typed } = splitPrompt(line);
    // `git==2.4` pins a version, unless it stands in a script.
    const pinned = !script && !prompt && /^[a-z0-9][\w.+-]*={1,2}\d[\w.:~+-]*$/.test(line);
    const command = prompt || script ? typed : withoutMarkup(typed);
    if (typed === "") {
      context = null;
      continue;
    }
    if (!prompt) {
      const rows = script && /^\S+\s\S/.test(line) ? null : readRow(line, context, table, zypper);
      if (rows) {
        for (const { manager, format, name, classic, leftOut, complete } of rows) {
          if (leftOut || (available && manager === "dnf")) collection.list({ manager, format, complete });
          else collection.add({ manager, format, complete }, name, { classic });
          wraps = format === "dnf list" || format === "pacman -Q";
        }
        continue;
      }
      if (wraps && /^\s{2,}/.test(raw)) continue;
      if (line.startsWith("#") || /^\[[\w.-]+\]$/.test(line)) continue;
    }
    wraps = false;

    const read = readShell(pinned ? "" : command);
    if (prompt) output = read.listing || /^(?:sudo\s+)?(?:cat|bat|less|more|head|tail|sort)\s/.test(command) ? "names" : read.installs.length > 0 ? "noise" : "other";
    if (read.listing) context = read.listing;
    else if (prompt || read.installs.length > 0) context = null;
    const end = heredocEnd(command);
    const opened = end !== null && (lastLine.get(end) ?? -1) > position ? end : null;
    for (const install of read.installs) {
      for (const { name, classic } of install.packages) {
        // yay and paru also install from the repositories.
        const manager = install.manager === "aur" && (nameIndex().byManager.get("pacman")?.has(name) ?? false) ? "pacman" : install.manager;
        collection.add({ manager, format: "install commands", complete: false }, name, { classic });
      }
      for (const word of install.skipped) unknown.add(word);
      if (install.unresolved && !opened) unknown.add(command);
    }
    if (read.foreign) unknown.add(command);
    if (opened && runsHeredoc(command)) nested.add(opened);
    else if (opened) heredoc = { end: opened, feeds: read.installs.find((install) => install.unresolved) ?? null };
    if (prompt || script || end !== null || read.command || read.foreign || read.listing || read.installs.length > 0) continue;

    const names = output === "names" ? readNote(withoutComment(command), context?.manager ?? null) : /^\S+$/.test(command) && familiarName(command) ? readNames(command, null) : null;
    if (!names && output !== "noise") unknown.add(line);
    for (const { name, app } of names?.names ?? []) collection.add({ manager: context?.manager ?? null, format: "package names", complete: context?.complete ?? null }, name, { app });
    for (const word of names?.rest ?? []) unknown.add(word);
  }
  return { lists: settle(collection.lists.values(), target, evidence), unknown: [...unknown] };
}
