import { spawn } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Runs the published bundle as a user would, on simulated machines. Nothing here touches the real one. */
export const CLI = fileURLToPath(new URL("../dist/bootstack.mjs", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../../core/test/fixtures", import.meta.url));

export interface Run {
  /** Simulated machine: a folder in fixtures. */
  machine?: string;
  input?: string;
  env?: Record<string, string>;
}
export interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * What scripts and stubs may use from the real machine. The rest of its PATH stays
 * out, or tests would see the packages of whoever runs them.
 */
const TOOLS =
  "sh cat grep sed cut tr head tail tee wc sort fold date env mkdir mktemp rm cp mv ln chmod touch ls dirname basename sleep stty uname true false test printf id getent kill awk".split(" ");

export const findCommand = (name: string): string | undefined =>
  (process.env.PATH ?? "").split(delimiter).map((folder) => join(folder, name)).find((path) => existsSync(path));

const replay = (file: string) => `cat '${join(FIXTURES, file)}'`;
const isInstalled = (name: string) => `grep -qxF "${name}" "$STATE/installed" 2>/dev/null`;

/** Package managers that replay recorded output, and answer "is this installed?" from a file. */
const COMMANDS: Record<string, Record<string, string>> = {
  debian: {
    "apt-mark": replay("debian/apt-manual.txt"),
    "dpkg-query": `case "$*" in
  *Priority*) ${replay("debian/dpkg.txt")} ;;
  *Package*) shift 3; for name in "$@"; do if ${isInstalled("$name")}; then printf '%s\\tinstalled\\n' "$name"; fi; done ;;
  *) for last in "$@"; do :; done; ${isInstalled("$last")} && printf installed ;;
esac`,
    "apt-get": `echo "$*" >>"$STATE/calls"
case "$*" in *' broken'*) exit 100 ;; *' install '*) ;; *) exit 0 ;; esac
for name in $(printf '%s\\n' "$*" | sed 's/.* install -y //'); do echo "$name" >>"$STATE/installed"; done`,
    curl: "exit 0",
    sudo: '[ "$1" = -n ] && shift; exec "$@"',
    flatpak: `case "$1" in remotes) echo flathub ;; *) ${replay("flatpak.txt")} ;; esac`,
    snap: replay("snap.txt"),
    // Only what a test writes to these files is enabled or joined.
    systemctl: `for unit in "$@"; do :; done
if grep -qxF "$unit" "$STATE/services" 2>/dev/null; then echo enabled; else echo disabled; exit 1; fi`,
    id: `case "$1" in -nG) cat "$STATE/groups" 2>/dev/null || echo tester ;; -un) echo tester ;; *) echo 1000 ;; esac`,
  },
  arch: {
    pacman: `case "$1" in
  -Qqen) ${replay("arch/pacman-native.txt")} ;;
  -Qqem) ${replay("arch/pacman-foreign.txt")} ;;
  -T) shift; for name in "$@"; do ${isInstalled("$name")} || echo "$name"; done; exit 127 ;;
esac`,
  },
  fedora: { dnf: `case "$1" in -C) exit 1 ;; esac\n${replay("fedora/dnf.txt")}` },
  rhel: { dnf: replay("rhel/dnf.txt") },
  opensuse: { zypper: replay("opensuse/zypper.txt") },
  alpine: { apk: `if [ "$1 $2" = "info -e" ]; then shift 2; for name in "$@"; do if ${isInstalled("$name")}; then echo "$name"; fi; done; fi` },
};
const RPM = `shift 2; for name in "$@"; do if ${isInstalled("$name")}; then echo "$name-1.0-1.x86_64"; else echo "no package provides $name"; fi; done`;
for (const name of ["fedora", "rhel", "opensuse"]) COMMANDS[name] = { ...COMMANDS[name], rpm: RPM };

export class Lab {
  readonly directory = mkdtempSync(join(tmpdir(), "bootstack-cli-"));

  constructor() {
    mkdirSync(this.path("tools"));
    for (const name of TOOLS) {
      const path = findCommand(name);
      if (path) symlinkSync(path, this.path("tools", name));
    }
    // The way npm installs it, so hints use the name of the command.
    symlinkSync(CLI, this.path("tools", "bootstack"));
    for (const [name, commands] of Object.entries(COMMANDS)) {
      const root = join(this.directory, name);
      for (const folder of ["bin", "home", "root/etc/apk"]) mkdirSync(join(root, folder), { recursive: true });
      cpSync(join(FIXTURES, name, "os-release"), join(root, "root/etc/os-release"));
      for (const [command, body] of Object.entries(commands)) {
        const path = join(root, "bin", command);
        writeFileSync(path, `#!/bin/sh\n${body}\n`);
        chmodSync(path, 0o755);
      }
    }
    cpSync(join(FIXTURES, "alpine/world"), join(this.directory, "alpine/root/etc/apk/world"));
  }

  remove() {
    rmSync(this.directory, { recursive: true, force: true });
  }

  path(...parts: string[]): string {
    return join(this.directory, ...parts);
  }

  /** Writes a file in the working directory of the commands, and returns its path. */
  write(name: string, content: unknown): string {
    const path = this.path(name);
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
    return path;
  }

  read(...parts: string[]): string {
    const path = this.path(...parts);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  }

  /** Puts packages on a simulated machine. */
  install(machine: string, ...names: string[]) {
    appendFileSync(this.path(machine, "installed"), names.map((name) => `${name}\n`).join(""));
  }

  /** Changes a file of a simulated machine, such as its services. `null` removes it. */
  state(machine: string, file: string, content: string | null) {
    const path = this.path(machine, file);
    if (content === null) rmSync(path, { force: true });
    else writeFileSync(path, content);
  }

  bootstack = (args: string[], { machine = "debian", input = "", env = {} }: Run = {}) =>
    new Promise<Result>((resolve, reject) => {
      const child = spawn(process.execPath, [this.path("tools", "bootstack"), ...args], {
        cwd: this.directory,
        env: {
          PATH: `${this.path(machine, "bin")}:${this.path("tools")}`,
          HOME: this.path(machine, "home"),
          TMPDIR: this.directory,
          BOOTSTACK_ROOT: this.path(machine, "root"),
          STATE: this.path(machine),
          LANG: "C.UTF-8",
          SUDO_USER: "tester",
          ...env,
        },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (status) => resolve({ status, stdout, stderr }));
      child.stdin.on("error", () => undefined);
      child.stdin.end(input);
    });
}

/** Serves files on a local address while `run` works. */
/** What an address gives: a file, another address, or the start of a file before the connection breaks. */
type Served = { type: string; content: string } | { redirect: string } | { broken: string };

export async function serve<T>(files: Record<string, Served>, run: (origin: string) => Promise<T>): Promise<T> {
  const server = createServer((request, response) => {
    const file = files[request.url ?? ""];
    if (file && "redirect" in file) response.writeHead(302, { Location: file.redirect }).end();
    else if (file && "broken" in file) response.writeHead(200).write(file.broken, () => response.destroy());
    else if (file) response.writeHead(200, { "Content-Type": file.type }).end(file.content);
    else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

export const json = <T>(result: Result): T => JSON.parse(result.stdout) as T;
