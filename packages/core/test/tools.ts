import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DistroId } from "../src";

/** A fixed release, so a new one does not fail an unrelated change. */
const SHELLCHECK_RELEASE = "v0.12.0";

/**
 * The real ShellCheck binary. The npm package only wraps it, which is slow when
 * checking many files. On first use the package would ask the GitHub API for the
 * latest release, and that turns away computers that share an address, as in CI.
 */
async function locateShellcheck(): Promise<string> {
  const root = dirname(createRequire(import.meta.url).resolve("shellcheck/package.json"));
  const binary = join(root, "bin", "shellcheck");
  if (existsSync(binary)) return binary;
  try {
    const { buildURL, download } = await import("shellcheck");
    await download({ destination: binary, url: await buildURL({ release: SHELLCHECK_RELEASE }) });
    return binary;
  } catch (cause) {
    // Not the wrapper, which pnpm puts in PATH and which would only try to download again.
    const installed = pathOf("shellcheck", (folder) => !folder.includes("node_modules"));
    if (installed) return installed;
    throw new Error("ShellCheck is missing and could not be downloaded. Install it, or try again while online", { cause });
  }
}

let shellcheck: Promise<string> | undefined;
export const findShellcheck = (): Promise<string> => (shellcheck ??= locateShellcheck());

/** Where a program is, also when the shell has a built-in of the same name. */
function pathOf(name: string, where: (folder: string) => boolean = () => true): string | undefined {
  const folders = [...(process.env.PATH ?? "").split(delimiter), "/usr/bin", "/bin"].filter(where);
  return folders.map((folder) => join(folder, name)).find((path) => existsSync(path));
}

export interface Shell {
  name: string;
  command: string;
  args: readonly string[];
}

/** The busybox of Debian and Ubuntu runs its own `id` whatever PATH says, so a simulated computer cannot answer for it. */
const ignoresPath = (busybox: string) => spawnSync(busybox, ["sh", "-c", "PATH=/nonexistent; id"], { stdio: "ignore" }).status === 0;

/** Every shell on this computer that may end up running a script: they disagree on more than POSIX admits. */
export const SHELLS_HERE: readonly Shell[] = ["sh", "bash", "dash", "busybox"].flatMap((name) => {
  const command = pathOf(name);
  return command && !(name === "busybox" && ignoresPath(command)) ? [{ name, command, args: name === "busybox" ? ["sh"] : [] }] : [];
});

/** The same without bash, which behaves as `sh` where it is `sh`. */
export const POSIX_SHELLS = SHELLS_HERE.filter((shell) => shell.name !== "bash");

// ---- Processes

export interface Result {
  /** Null when a signal ended it. */
  status: number | null;
  stdout: string;
  stderr: string;
}

export interface ExecuteOptions {
  cwd?: string;
  env?: Record<string, string>;
  input?: string;
  /** Called with each piece of standard output, to react while it runs. */
  onOutput?: (text: string, pid: number) => void;
  /** Types what this returns for a piece of output, instead of having all of the input ready from the start. */
  reply?: (text: string) => string | undefined;
}

/** Half of the processors: other test files run at the same time, and some of them measure time. */
let free = Math.max(2, Math.ceil(availableParallelism() / 2));
const waiting: (() => void)[] = [];

/** Runs a program without a terminal, a few at once. */
export async function execute(command: string, args: readonly string[], options: ExecuteOptions = {}): Promise<Result> {
  if (free > 0) free -= 1;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await new Promise((resolve, reject) => {
      // A session of its own has no controlling terminal, whoever runs the tests.
      const child = spawn(command, args, { cwd: options.cwd, env: options.env ?? process.env, detached: true });
      const output = { stdout: "", stderr: "" };
      child.stdout.setEncoding("utf8").on("data", (text: string) => {
        output.stdout += text;
        if (child.pid !== undefined) options.onOutput?.(text, child.pid);
        const typed = options.reply?.(text);
        if (typed !== undefined) child.stdin.write(typed);
      });
      child.stderr.setEncoding("utf8").on("data", (text: string) => (output.stderr += text));
      child.on("error", reject);
      child.on("close", (status) => resolve({ status, ...output }));
      child.stdin.on("error", () => undefined);
      if (!options.reply) child.stdin.end(options.input ?? "");
    });
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free += 1;
  }
}

// ---- Machines

const FIXTURES = fileURLToPath(new URL("./fixtures", import.meta.url));

/** What every distro has before anything is installed. */
const BASE_TOOLS =
  "awk basename cat chmod cp cut date dirname env false fold grep head ln ls mkdir mktemp mv printf pwd readlink rm sed seq sh sleep sort stty tail tar tee test touch tr true uname wc xargs".split(" ");

/** What a script may look at outside the home folder. The first line, `/dev` and `/tmp` stay real. */
const SYSTEM_PATHS = /(^|[\s"'=:(])(?=\/(?:etc|run|snap|sbin|bin\/(?:ba|z)sh|sys|usr\/(?:local\/)?s?bin|usr\/lib\/modules|var\/lib)(?:[/\s"':;)]|$))/gm;

export interface MachineOptions {
  distro: DistroId;
  /** Runs scripts as root instead of as a user with sudo. */
  root?: boolean;
  /** Name of the home folder. */
  home?: string;
}

/**
 * A computer that exists only in a temporary folder. Scripts see its system
 * files and commands, and nothing of the computer that runs the tests: system
 * paths in the script point into the folder, and PATH has only basic tools and
 * the commands a test adds.
 */
export class Machine {
  static readonly USER = "bootstack-tester";
  readonly folder = mkdtempSync(join(tmpdir(), "bootstack-machine-"));
  readonly root = join(this.folder, "root");
  readonly bin = join(this.root, "usr/bin");
  readonly home: string;

  constructor(options: MachineOptions) {
    this.home = join(this.folder, options.home ?? "home");
    for (const folder of [this.bin, this.home, join(this.folder, "tmp")]) mkdirSync(folder, { recursive: true });
    for (const tool of [...BASE_TOOLS, ...(options.distro === "alpine" ? [] : ["bash", "usermod"])]) {
      const path = pathOf(tool);
      if (path) symlinkSync(path, join(this.bin, tool));
    }
    symlinkSync("usr/bin", join(this.root, "bin"));
    const { USER } = Machine;
    const release = readFileSync(join(FIXTURES, options.distro, "os-release"), "utf8");
    this.write("/etc/os-release", release);
    this.write("/etc/passwd", `root:x:0:0::/root:/bin/sh\n${USER}:x:1000:1000::${this.home}:/bin/sh\n`);
    this.write("/etc/group", `root:x:0:\nvideo:x:44:\n${USER}:x:1000:\n`);
    this.write("/etc/shells", `/bin/sh\n${join(this.root, "bin/bash")}\n${join(this.bin, "bash")}\n`);
    if (options.distro === "alpine") this.write("/etc/apk/repositories", "https://mirror.example/v3/main\n#https://mirror.example/v3/community\n");
    for (const folder of ["apt/sources.list.d", "yum.repos.d", "zypp/repos.d"]) mkdirSync(join(this.root, "etc", folder), { recursive: true });
    this.command("sudo", '[ "$1" = -n ] && shift\nexec "$@"');
    this.command(
      "id",
      `case $1 in
  -u) echo ${options.root ? 0 : 1000} ;;
  -un) echo ${options.root ? "root" : USER} ;;
  -nG) sed -n "s/^\\([^:]*\\):.*[:,]$2\\(,.*\\)*\\$/\\1/p" "$ROOT/etc/group" | tr '\\n' ' ' ;;
esac`,
    );
  }

  /** Adds a file to the machine. */
  write(path: string, content = ""): void {
    const target = join(this.root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }

  read(path: string): string {
    return readFileSync(join(this.root, path), "utf8");
  }

  /** Adds a command. In its body, $ROOT, $STATE and `note` (which logs a call) are at hand. */
  command(name: string, body: string): void {
    const path = join(this.bin, name);
    rmSync(path, { force: true });
    writeFileSync(path, `#!/bin/sh\nnote() { printf '%s\\n' "$*" >>"$STATE/calls"; }\n${body}\n`);
    chmodSync(path, 0o755);
  }

  /** Commands noted since the last time this was called. */
  calls(): string[] {
    const path = join(this.folder, "calls");
    appendFileSync(path, "");
    const calls = readFileSync(path, "utf8").split("\n").filter(Boolean);
    writeFileSync(path, "");
    return calls.map((call) => this.localize(call));
  }

  get env(): Record<string, string> {
    return { PATH: this.bin, HOME: this.home, TMPDIR: join(this.folder, "tmp"), LC_ALL: "C.UTF-8", TERM: "dumb", ROOT: this.root, STATE: this.folder };
  }

  /** Writes a script to the machine, with its system paths pointing into it. */
  place(script: string, name = "setup.sh"): string {
    const file = join(this.folder, name);
    writeFileSync(file, script.replace(SYSTEM_PATHS, `$1${this.root}`));
    return file;
  }

  /** Paths as the script would have shown them on a real machine. */
  localize(text: string): string {
    return text.replaceAll(this.root, "");
  }

  async run(script: string, args: readonly string[], options: ExecuteOptions & { shell?: Shell } = {}): Promise<Result> {
    const { shell = { command: "/bin/sh", args: [] }, env, ...rest } = options;
    const result = await execute(shell.command, [...shell.args, this.place(script), ...args], { cwd: this.home, ...rest, env: { ...this.env, ...env } });
    return { ...result, stdout: this.localize(result.stdout), stderr: this.localize(result.stderr) };
  }

  remove(): void {
    rmSync(this.folder, { recursive: true, force: true });
  }
}
