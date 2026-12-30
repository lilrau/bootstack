import type { NativeManager } from "./distros";
import { customPackageError } from "./schema";

/**
 * Just enough shell to find what an old install script installs. Nothing is
 * executed or expanded beyond variables, arrays and functions that wrap a
 * package manager.
 */
export type ImportManager = NativeManager | "aur" | "flatpak" | "snap";

export interface Install {
  manager: ImportManager;
  packages: { name: string; classic: boolean }[];
  /** Arguments that are no package name, such as a local file or an address. */
  skipped: string[];
  /** Part of the names comes from a file, another command or an unknown variable. */
  unresolved: boolean;
}

/** A command that prints packages. Its output follows in a pasted terminal session. */
export interface Listing {
  /** `rpm` when both dnf and zypper distros have the command. */
  manager: ImportManager | "rpm";
  /** Whether it prints dependencies too, or null when each line tells. */
  complete: boolean | null;
}

export interface ShellLine {
  installs: Install[];
  listing: Listing | null;
  /** Installs something in a way that has no package to import. */
  foreign: boolean;
  /** Certainly a command, so not a list of names. */
  command: boolean;
}

const DECLARATION = "(?:(?:local|export|readonly|declare|typeset)\\s+(?:-\\w+\\s+)*)?";
const OPENING = new RegExp(`^\\s*${DECLARATION}[A-Za-z_]\\w*\\+?=(["'(])`);
const CLOSING: Record<string, RegExp> = { "(": /\)/, '"': /(?:^|[^\\])"/, "'": /'/ };

export const withoutComment = (line: string) => line.replace(/(^|\s)#.*$/, "$1").trimEnd();

/** Joins continued lines, and arrays and quoted values that span several lines. */
export function logicalLines(text: string): string[] {
  const raw = text.split("\n");
  const joined: string[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const parts = [raw[index] ?? ""];
    let last = 0;
    while (/(?:^|[^\\])\\\s*$/.test(parts[last] ?? "") && index + 1 < raw.length) {
      index += 1;
      const next = (raw[index] ?? "").trimStart();
      // A comment between the packages of one command hides only itself.
      if (next.startsWith("#")) continue;
      parts[last] = (parts[last] ?? "").replace(/\\\s*$/, "");
      last = parts.push(next) - 1;
    }
    joined.push(parts.length === 1 ? (parts[0] ?? "") : parts.join(" "));
  }

  const lines: string[] = [];
  const unclosed = new Set<string>();
  for (let index = 0; index < joined.length; index += 1) {
    const line = joined[index] ?? "";
    const match = OPENING.exec(line);
    const open = match?.[1] ?? "";
    const closing = CLOSING[open];
    const clean = open === "(" ? withoutComment : (part: string) => part;
    if (!match || !closing || unclosed.has(open) || closing.test(clean(line.slice(match[0].length)))) {
      lines.push(line);
      continue;
    }
    let end = index + 1;
    while (end < joined.length && !closing.test(clean(joined[end] ?? ""))) end += 1;
    if (end === joined.length) {
      unclosed.add(open);
      lines.push(line);
    } else {
      lines.push(joined.slice(index, end + 1).map(clean).join(" "));
      index = end;
    }
  }
  return lines;
}

// ---- Words

interface Command {
  words: string[];
  /** Reads what the command before it prints. */
  piped: boolean;
}

/** Where the bracket opened at `start` closes, or the end of the text. */
function closingParenthesis(text: string, start: number): number {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")" && --depth === 0) return index;
  }
  return text.length;
}

const QUOTED = /"((?:\\.|[^"\\])*)/y;

/** Splits a line into commands and words like a shell would, without expanding anything. */
function splitCommands(line: string): Command[] {
  const commands: Command[] = [];
  let words: string[] = [];
  let word: string | null = null;
  let piped = false;
  let redirected = false;

  const endWord = () => {
    if (word === null) return;
    if (redirected) redirected = false;
    else words.push(word);
    word = null;
  };
  const endCommand = (pipe: boolean) => {
    endWord();
    redirected = false;
    if (words.length > 0) commands.push({ words, piped });
    words = [];
    piped = pipe;
  };

  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    const next = line.charAt(index + 1);
    const append = (text: string, end: number) => {
      word = (word ?? "") + text;
      index = end;
    };
    if (char === "\\") append(next, index + 1);
    else if (char === "'" || char === "`") {
      const end = line.indexOf(char, index + 1);
      const stop = end === -1 ? line.length : end;
      append(char === "`" ? line.slice(index, stop + 1) : line.slice(index + 1, stop), stop);
    } else if (char === '"') {
      QUOTED.lastIndex = index;
      const quoted = QUOTED.exec(line)?.[1] ?? "";
      append(quoted.replace(/\\(["\\$`])/g, "$1"), index + quoted.length + 1);
    } else if (next === "(" && /[$<>=]/.test(char)) {
      const end = closingParenthesis(line, index + 1);
      append(line.slice(index, end + 1), end);
    } else if (/\s/.test(char)) endWord();
    else if (char === "#" && word === null) break;
    else if (char === "<" || char === ">" || (char === "&" && next === ">")) {
      // The digits of `2>` name a stream; the word after the arrows is a file.
      if (word !== null && /^\d+$/.test(word)) word = null;
      endWord();
      while (/[<>&-]/.test(line.charAt(index + 1))) index += 1;
      redirected = true;
    } else if (/[;&|()]/.test(char)) endCommand(char === "|" && next !== "|" && line.charAt(index - 1) !== "|");
    else append(char, index);
  }
  endCommand(false);
  return commands;
}

// ---- Package managers

interface Installer {
  manager: ImportManager;
  verb: RegExp;
  /** Flags whose next word is a value. */
  values: readonly string[];
}

const apt: Installer = { manager: "apt", verb: /^install$/, values: ["-t", "--target-release", "--default-release", "-o", "--option", "-c", "--config-file", "-a", "--host-architecture"] };
const pacman: Installer = { manager: "pacman", verb: /^-(?:S[yuqwa]*|-sync)$/, values: ["--config", "--root", "-r", "--dbpath", "-b", "--ignore", "--ignoregroup", "--overwrite", "--assume-installed", "--cachedir", "--color"] };
const aurHelper: Installer = { ...pacman, manager: "aur" };
const dnf: Installer = { manager: "dnf", verb: /^(?:install|in)$/, values: ["-c", "--config", "--repo", "--repoid", "--enablerepo", "--disablerepo", "--setopt", "-x", "--exclude", "--releasever", "--installroot"] };
const INSTALLERS: Readonly<Record<string, Installer>> = {
  apt,
  "apt-get": apt,
  "apt-fast": apt,
  aptitude: apt,
  nala: apt,
  pacman,
  yay: aurHelper,
  paru: aurHelper,
  pikaur: aurHelper,
  trizen: aurHelper,
  pamac: { manager: "aur", verb: /^(?:install|build)$/, values: [] },
  dnf,
  dnf5: dnf,
  yum: dnf,
  microdnf: dnf,
  zypper: { manager: "zypper", verb: /^(?:in|install)$/, values: ["--from", "--repo", "-r", "-t", "--type", "-R", "--root"] },
  apk: { manager: "apk", verb: /^add$/, values: ["-t", "--virtual", "-X", "--repository", "-p", "--root", "--arch"] },
  flatpak: { manager: "flatpak", verb: /^install$/, values: ["--arch", "--installation", "--subpath"] },
  snap: { manager: "snap", verb: /^install$/, values: ["--channel", "--revision", "--cohort", "--name"] },
};
const isPacman = (installer: Installer) => installer.verb === pacman.verb;

/** Other ways to install software, by program and by the argument that does it. */
const FOREIGN: Readonly<Record<string, RegExp>> = {
  ...Object.fromEntries(["pip", "pip3", "pipx", "gem", "cargo", "go", "conda", "mamba", "make", "ninja", "meson", "nix", "guix", "eopkg", "pkg", "port", "luarocks"].map((name) => [name, /^install$/])),
  ...Object.fromEntries(["npm", "pnpm", "yarn", "bun"].map((name) => [name, /^(?:-g|--global|global)$/])),
  brew: /./,
  python: /^pip$/,
  python3: /^pip$/,
  uv: /^tool$/,
  git: /^clone$/,
  dpkg: /^(?:-i|--install)$/,
  rpm: /^(?:-[iU][a-z]*|--install|--upgrade)$/,
  pacman: /^-(?:U|-upgrade)$/,
  makepkg: /^-\w*i/,
  dnf: /^(?:group|groupinstall|module|localinstall|copr|--add-repo)$/,
  dnf5: /^(?:group|module|copr)$/,
  yum: /^(?:group|groupinstall|module|localinstall|copr|--add-repo)$/,
  zypper: /^(?:ar|addrepo)$/,
  "add-apt-repository": /./,
  "apt-add-repository": /./,
  emerge: /./,
  "xbps-install": /./,
  "nix-env": /^-i/,
  // Lines of a Brewfile.
  cask: /./,
  tap: /./,
};
const INTERPRETERS = new Set(["sh", "bash", "zsh", "dash", "fish", "eval", "source", "."]);
const DOWNLOAD = /(?:\$|<)\(\s*(?:curl|wget)\b|`\s*(?:curl|wget)\b/;

/** Programs that run the rest of the line, with their flags and leading arguments that take a value. */
const WRAPPERS: Readonly<Record<string, { values?: readonly string[]; leading?: number }>> = {
  sudo: { values: ["-u", "--user", "-g", "--group", "-U", "-p", "-C", "-h", "-D", "-T"] },
  doas: { values: ["-u", "-C"] },
  runuser: { values: ["-u", "-g"] },
  env: { values: ["-u", "-C"] },
  nice: { values: ["-n"] },
  xargs: { values: ["-n", "-a", "-I", "-L", "-P", "-d", "-s"] },
  timeout: { leading: 1 },
  chroot: { leading: 1 },
  "arch-chroot": { values: ["-u"], leading: 1 },
  ...Object.fromEntries(["command", "exec", "time", "nohup", "noglob", "builtin", "run:", "RUN", "then", "do", "else", "elif", "if", "while", "until", "!", "{", "-"].map((word) => [word, {}])),
};

/** Never the name of a package, whatever follows. */
const KEYWORDS = new Set(
  "alias break case cat cd chmod chown chsh clear continue cp declare do done echo elif else esac exit export false fi for function head history if ln local ls mkdir mv popd printf pushd read readonly reboot return rm rmdir select set shift shopt shutdown source systemctl tail then touch trap true typeset umask unalias unset until useradd usermod wait while [ [[ { } ! .".split(" "),
);

/** Everyday uses of programs that are packages too. Nobody asks for a package called `status` with `git status`. */
const USES: Readonly<Record<string, RegExp>> = {
  git: /^(?:add|am|apply|bisect|blame|branch|checkout|cherry-pick|clean|clone|commit|config|diff|fetch|init|log|merge|mv|pull|push|rebase|reflog|remote|reset|restore|revert|rm|show|stash|status|submodule|switch|tag|worktree)\b/,
  ...Object.fromEntries(
    ["docker", "podman"].map((name) => [name, /^(?:build|container|cp|exec|images?|info|inspect|kill|load|login|logout|logs|network|ps|pull|push|restart|rmi?|run|save|start|stats|stop|system|tag|volume|(?:buildx|compose) (?:-|build|create|down|exec|logs|ls|ps|pull|restart|run|start|stop|up|use))\b/]),
  ),
  ...Object.fromEntries(["npm", "pnpm", "yarn", "bun"].map((name) => [name, /^(?:add|audit|build|ci|create|dev|exec|i|init|install|link|outdated|publish|remove|run|start|test|uninstall|update|upgrade)\b/])),
  cargo: /^(?:add|bench|build|check|doc|fmt|new|publish|run|test|update)\b/,
  gh: /^(?:api|auth|browse|gist|issue|pr|release|repo|run|workflow)\b/,
  go: /^(?:build|fmt|generate|get|mod|run|test|vet|work)\b/,
  kubectl: /^(?:apply|config|create|delete|describe|edit|exec|get|logs|port-forward|rollout|scale)\b/,
  make: /^(?:all|build|clean|dev|run|test)\b/,
  node: /^\S+\.[cm]?[jt]s\b/,
  tmux: /^(?:a|attach|kill-se\w+|ls|new|new-session)\b/,
  ufw: /^(?:allow|app|default|delete|deny|disable|enable|limit|logging|reject|reload|reset|status)\b/,
};

const isAssignment = (word: string) => /^[A-Za-z_]\w*\+?=/.test(word);

/** Drops what runs a command, such as `sudo -u me` or `then`, and the variables set only for it. */
function unwrap(words: readonly string[]): { words: readonly string[]; stdin: boolean } {
  let rest = words;
  let stdin = false;
  for (;;) {
    const first = rest[0];
    if (first === undefined) return { words: rest, stdin };
    const wrapper = Object.hasOwn(WRAPPERS, first) ? WRAPPERS[first] : undefined;
    if (isAssignment(first)) rest = rest.slice(1);
    else if (wrapper) {
      stdin ||= first === "xargs";
      let skip = 1;
      while (rest[skip]?.startsWith("-")) skip += wrapper.values?.includes(rest[skip] ?? "") ? 2 : 1;
      rest = rest.slice(skip + (wrapper.leading ?? 0));
    } else return { words: rest, stdin };
  }
}

/** Reference to one whole variable or array: `$name`, `${name}`, `${name[@]}`. */
const REFERENCE = /^\$\{?([A-Za-z_]\w*)(?:\[[@*]\])?(?::?-[^}]*)?\}?$/;
/** The arguments of a function: `$@`, `$1`, `${@:2}`. */
const PARAMETER = /^\$\{?(?:[@*]|\d)/;
/** `extra/git`, `git=1.2`, `git/stable` and `git:amd64` all mean git. */
export function barePackageName(manager: ImportManager | "rpm", word: string): string {
  if (manager === "flatpak") return word.replace(/^(?:app|runtime)\//, "").replace(/\/.*$/, "");
  if (manager === "snap") return word;
  const name = manager === "pacman" || manager === "aur" ? word.replace(/^[\w-]+\//, "") : word.replace(/\/.*$/, "");
  const plain = name.replace(/[<>=~].*$/, "");
  if (manager === "apk") return plain.replace(/@.*$/, "");
  if (manager === "apt") return plain.replace(/:[a-z][a-z0-9-]*$/, "");
  return manager === "pacman" || manager === "aur" ? plain : plain.replace(/\.(?:x86_64|noarch|aarch64)$/, "");
}

/** A runtime comes back with the app that needs it. */
export const isFlatpakRuntime = (id: string) =>
  /\.(?:Platform|Sdk|BaseApp)(?:\.|$)|^org\.(?:gtk\.Gtk3theme|kde\.(?:KStyle|PlatformTheme|WaylandDecoration)|winehq\.Wine|freedesktop\.LinuxAudio)(?:\.|$)|\.(?:Locale|Debug|Sources|Docs)$/.test(id);

const isFile = (word: string) => /^(?:[a-z+]+:\/\/|\.{0,2}\/|~)/.test(word) || /\.(?:deb|rpm|apk|snap|flatpak|flatpakref|zst|xz)$/.test(word);

function readArguments(installer: Installer, args: readonly string[], piped: boolean): Install & { parameters: boolean } {
  const { manager, values } = installer;
  const result = { manager, packages: [] as Install["packages"], skipped: [] as string[], unresolved: false, parameters: false };
  const classic = manager === "snap" && args.includes("--classic");
  let words: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index] ?? "";
    if (word === "-") result.unresolved = true;
    else if (!word.startsWith("-")) words.push(word);
    else if (values.includes(word)) index += 1;
  }
  // `flatpak install flathub org.gimp.GIMP`: the first word is where it comes from.
  if (manager === "flatpak" && words.length > 1 && /^[^.$:]+$/.test(words[0] ?? "")) words = words.slice(1);
  for (const word of words) {
    if (word === "") continue;
    const name = barePackageName(manager, word);
    if (PARAMETER.test(word)) result.parameters = true;
    else if (REFERENCE.test(word) || /^(?:\$\(|`|<\()/.test(word)) result.unresolved = true;
    else if (manager === "flatpak" && isFlatpakRuntime(name)) continue;
    else if (isFile(word) || word.startsWith("@") || customPackageError(manager, name) !== null) result.skipped.push(word);
    else result.packages.push({ name, classic });
  }
  if (piped && result.packages.length === 0) result.unresolved = true;
  return result;
}

/** The arguments after the verb, or null when the command does something else. */
function installArguments(installer: Installer, args: readonly string[]): readonly string[] | null {
  if (isPacman(installer)) {
    const verb = args.findIndex((word) => installer.verb.test(word));
    return verb === -1 ? null : [...args.slice(0, verb), ...args.slice(verb + 1)];
  }
  let index = 0;
  while (args[index]?.startsWith("-")) index += installer.values.includes(args[index] ?? "") ? 2 : 1;
  return installer.verb.test(args[index] ?? "") ? args.slice(index + 1) : null;
}

function readListing(program: string, args: readonly string[]): Listing | null {
  const has = (pattern: RegExp) => args.some((word) => pattern.test(word));
  switch (program) {
    case "pacman":
    case "yay":
    case "paru":
    case "pikaur": {
      const flags = args.find((word) => /^-Q[a-z]*$/.test(word));
      if (!flags) return null;
      const foreign = flags.includes("m") || args.includes("--foreign");
      return { manager: foreign ? "aur" : "pacman", complete: !foreign && !/[et]/.test(flags) && !args.includes("--explicit") };
    }
    case "apt":
      return has(/^list$/) ? { manager: "apt", complete: null } : null;
    case "apt-mark":
      return has(/^show/) ? { manager: "apt", complete: !has(/^showmanual$/) } : null;
    case "dpkg":
      return has(/^(?:-l|--list|--get-selections)$/) ? { manager: "apt", complete: true } : null;
    case "dpkg-query":
      return { manager: "apt", complete: true };
    case "dnf":
    case "dnf5":
    case "yum":
      if (has(/userinstalled$/)) return { manager: "dnf", complete: false };
      return has(/^(?:repoquery|rq|list)$/) ? { manager: "dnf", complete: true } : null;
    case "rpm":
      return has(/^-[a-z]*q[a-z]*a|^-[a-z]*a[a-z]*q/) || (has(/^(?:-q|--query)$/) && has(/^(?:-a|--all)$/)) ? { manager: "rpm", complete: true } : null;
    case "zypper":
      return has(/^(?:se|search|pa|packages)$/) ? { manager: "zypper", complete: null } : null;
    case "apk":
      return has(/^(?:info|list|version)$/) ? { manager: "apk", complete: true } : null;
    case "cat":
      return has(/\/etc\/apk\/world$/) ? { manager: "apk", complete: false } : null;
    case "flatpak":
    case "snap":
      return has(/^list$/) ? { manager: program, complete: null } : null;
    default:
      return null;
  }
}

/** Reads a script line by line and remembers the variables and functions it defines. */
export function createShellReader(native: NativeManager): (line: string) => ShellLine {
  const variables = new Map<string, readonly string[]>();
  let clonedFromAur = false;
  /** Functions of the script that install their arguments. */
  const wrappers = new Map<string, Installer>();
  let inside: string | null = null;

  const expand = (word: string): readonly string[] => {
    if (!word.includes("$")) return [word];
    const name = REFERENCE.exec(word)?.[1];
    if (name) return variables.get(name) ?? [word];
    const text = word.replace(/\$\{(\w+)\}|\$(\w+)/g, (reference, braced: string | undefined, bare: string | undefined) => {
      const value = variables.get(braced ?? bare ?? "");
      return value?.length === 1 ? (value[0] ?? reference) : reference;
    });
    return [text];
  };
  const wordsOf = (value: string) => value.split(/\s+/).filter(Boolean).flatMap(expand);

  const assign = (word: string) => {
    const [, name = "", append, value = ""] = /^([A-Za-z_]\w*)(\+?)=([\s\S]*)$/.exec(word) ?? [];
    const array = value.startsWith("(");
    const items = array ? splitCommands(value.slice(1, value.endsWith(")") ? -1 : undefined)).flatMap((command) => command.words.flatMap(expand)) : value.startsWith("$(") ? [value] : wordsOf(value);
    variables.set(name, append ? [...(variables.get(name) ?? []), ...items] : items);
  };

  const readCommands = (line: string, depth: number): ShellLine => {
    const result: ShellLine = { installs: [], listing: null, foreign: false, command: false };
    let downloads = false;
    for (const { words: written, piped } of splitCommands(line)) {
      if (!piped) downloads = false;
      const block = written.findIndex((word) => !/^(?:\{|then|do|else)$/.test(word));
      const raw = block > 0 ? written.slice(block) : written;
      const start = /^(?:local|export|readonly|declare|typeset)$/.test(raw[0] ?? "") ? raw.findIndex((word, index) => index > 0 && !word.startsWith("-")) : 0;
      if (start !== -1 && raw.slice(start).every(isAssignment)) {
        raw.slice(start).forEach(assign);
        result.command = true;
        continue;
      }
      if (raw[0] === "for" && raw[2] === "in") {
        variables.set(raw[1] ?? "", raw.slice(3).flatMap(expand));
        result.command = true;
        continue;
      }
      if (raw[0] === "}") inside = null;
      if (KEYWORDS.has(raw[0] ?? "")) result.command = true;

      const unwrapped = unwrap(raw.flatMap((word) => (isAssignment(word) ? [word] : expand(word))));
      // `$SUDO apt install git`, where nothing says what $SUDO is.
      const { words, stdin } = unwrapped.words[0]?.startsWith("$") ? { words: unwrapped.words.slice(1), stdin: unwrapped.stdin } : unwrapped;
      const program = (words[0] ?? "").replace(/^.*\//, "") || (words[0] ?? "");
      const args = words.slice(1);
      if (KEYWORDS.has(program) || (Object.hasOwn(USES, program) && USES[program]?.test(args.join(" ")))) result.command = true;

      const inline = INTERPRETERS.has(program) || program === "su" ? args[args.findIndex((word) => /^-\w*c$/.test(word)) + 1] : undefined;
      if (inline !== undefined && args.some((word) => /^-\w*c$/.test(word)) && depth < 3) {
        const inner = readCommands(inline, depth + 1);
        result.installs.push(...inner.installs);
        result.foreign ||= inner.foreign;
        result.command = true;
      }
      if (program === "curl" || program === "wget") downloads = true;
      const runsScript = /^(?:ba|z|da)?sh$/.test(program) && /\.sh$/.test(args.find((word) => !word.startsWith("-")) ?? "");
      if (runsScript || /\.sh$/.test(program) || (INTERPRETERS.has(program) && (downloads || args.some((word) => DOWNLOAD.test(word))))) {
        result.foreign = true;
        continue;
      }

      const wrapper = wrappers.get(program);
      if (wrapper) {
        result.installs.push(readArguments(wrapper, args, stdin));
        continue;
      }
      if (program === "pacstrap") {
        const target = args.findIndex((word) => word.startsWith("/"));
        if (target !== -1) result.installs.push(readArguments(pacman, args.slice(target + 1), stdin));
        continue;
      }
      const fromAur = program === "git" && args.includes("clone") ? args.map((word) => /^https:\/\/aur\.archlinux\.org\/([\w@.+-]+?)(?:\.git)?\/?$/.exec(word)?.[1]).find(Boolean) : undefined;
      if (fromAur) {
        clonedFromAur = true;
        result.installs.push({ manager: "aur", packages: [{ name: fromAur, classic: false }], skipped: [], unresolved: false });
        continue;
      }
      const foreign = Object.hasOwn(FOREIGN, program) ? FOREIGN[program] : undefined;
      if (foreign && args.some((word) => foreign.test(word))) {
        result.command = true;
        // The package it builds was already read from its address.
        result.foreign ||= !(program === "makepkg" && clonedFromAur);
        continue;
      }
      const installer = Object.hasOwn(INSTALLERS, program) ? INSTALLERS[program] : undefined;
      const targets = installer && installArguments(installer, args);
      if (targets && program === "zypper" && /^(?:-t|--type)[ =](?!package)/.test(targets.join(" "))) {
        result.foreign = true;
        continue;
      }
      if (installer && targets) {
        const install = readArguments(installer, targets, stdin);
        if (install.parameters && inside !== null) {
          // Of a function that knows several distros, the one in use counts.
          if (!wrappers.has(inside) || installer.manager === native) wrappers.set(inside, installer);
        } else if (install.parameters) install.unresolved = true;
        result.installs.push(install);
        continue;
      }
      result.listing ??= readListing(program, args);
      if (installer && args.length > 0) result.command = true;
    }
    return result;
  };

  return (line) => {
    // One word runs nothing that installs. Most lines of a list are like this.
    if (/^[\w@.+:-]*$/.test(line)) return { installs: [], listing: null, foreign: /\.sh$/.test(line), command: KEYWORDS.has(line) };
    const definition = /^(?:function\s+([\w-]+)\s*(?:\(\s*\))?|([\w-]+)\s*\(\s*\))\s*(?=\{|$)/.exec(line);
    if (!definition) return readCommands(line, 0);
    inside = definition[1] ?? definition[2] ?? null;
    const read = readCommands(line.slice(definition[0].length), 0);
    return { ...read, command: true };
  };
}

/** The word that ends a here document, when the line starts one. */
export function heredocEnd(line: string): string | null {
  const match = /(?:^|[^<])<<(?!<)-?\s*(?:"(\w+)"|'(\w+)'|\\?([A-Za-z_]\w*))/.exec(line);
  return line.includes("((") ? null : (match?.[1] ?? match?.[2] ?? match?.[3] ?? null);
}

/** A here document that is a script itself: `ssh`, `su` and `chroot` run it somewhere else, and so does RUN in a Dockerfile. */
export const runsHeredoc = (line: string) => /^RUN\s+(?:--\S+\s+)*<</.test(line) || /(?:^|[\s/])(?:(?:ba|z|da)?sh|su|chroot|arch-chroot)\b[^|]*<</.test(line) || /<<[^|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/.test(line);

const PROMPTS: readonly RegExp[] = [
  // user@host:~$, [user@host ~]$, user@host ~/src (main)>
  /^[^\w\s[(]{0,3}\s*(?:\([\w.-]+\)\s*)?\[?[\w.-]+@[\w.-]+[^$#%❯➜>λ]{0,120}[$#%❯➜>λ](?:\s+|$)/u,
  // localhost:~ #
  /^[\w.-]+:[~/][^$#%>]{0,120}[$#%>](?:\s+|$)/,
  // ~/src $ and / #
  /^[~/]\S{0,120}\s[$#%❯](?:\s+|$)/u,
  // bash-5.2$ and sh#
  /^(?:ba|z|da|a|k)?sh(?:-[\d.]+)?[$#%](?:\s+|$)/,
  // host%
  /^[\w.-]+%(?:\s+|$)/,
  /^(?:[╰└][─━]*\s*)?[$%❯➜λ»](?:\s+|$)/u,
];

/** Tells the prompt of a copied terminal from the command after it. */
export function splitPrompt(line: string): { prompt: boolean; command: string } {
  for (const pattern of PROMPTS) {
    const match = pattern.exec(line);
    if (!match) continue;
    const command = line.slice(match[0].length);
    // Some prompts show the folder after the arrow: "➜  ~ git:(main) ✗ pacman -Qe".
    return { prompt: true, command: match[0].includes("➜") ? command.replace(/^(?:~\S*|\/\S*|[\w.-]+(?=\s+git:\())\s+/, "").replace(/^git:\(\S*\)\s+(?:✗\s+)?/u, "") : command };
  }
  // In a script the same mark starts a comment, so only what prints a list counts.
  const root = /^#\s+(\S+)\s+(.*)$/.exec(line);
  if (root?.[1] && readListing(root[1], (root[2] ?? "").split(/\s+/))) return { prompt: true, command: line.slice(1).trim() };
  return { prompt: false, command: line };
}

/** Shell syntax that no list of packages has. */
export const isShellSyntax = (line: string) =>
  /^\s*(?:#!|if\s.*(?:;\s*then|\]\]?|\))$|if\s+(?:!|\[|command\b)|then$|fi$|done$|esac$|for\s+\w+\s+in\s|while\s+(?:read|true|:|\[)|case\s.+\sin$|function\s+[\w-]+|[\w-]+\s*\(\)\s*\{?$|set\s+-[a-z]|echo\s|FROM\s+\S+|RUN\s|(?:-\s+)?(?:run|uses):\s)/.test(line);
