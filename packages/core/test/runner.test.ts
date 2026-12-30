import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPlan, createProfile, generateScript } from "../src";
import { HOSTILE, type Overrides } from "./setups";
import { execute, Machine, POSIX_SHELLS, type ExecuteOptions, type MachineOptions } from "./tools";

const script = (overrides: Omit<Overrides, "distro">) => generateScript(createPlan(createProfile({ distro: "debian", ...overrides })));

const machines: Machine[] = [];
afterEach(() => {
  for (const machine of machines.splice(0)) machine.remove();
});

/** A Debian where apt keeps its installed packages in a file. `slow`, `broken` and `silent` are packages with a character. */
function debian(options: Omit<MachineOptions, "distro"> = {}): Machine {
  const machine = new Machine({ distro: "debian", ...options });
  machines.push(machine);
  machine.command(
    "apt-get",
    `note "apt-get $*"
case "$*" in *' update') echo 'Reading package lists...'; exit 0 ;; esac
status=0
for name in $(printf '%s\\n' "$*" | sed 's/.* install -y //'); do
  case $name in
    broken) echo "first line"; echo "E: Unable to locate package broken" >&2; status=100 ;;
    silent) status=7 ;;
    killed) kill -9 $$ ;;
    *) echo "Setting up $name ..."; echo "$name" >>"$STATE/installed" ;;
  esac
done
exit $status`,
  );
  machine.command("dpkg-query", 'for last in "$@"; do :; done; grep -qxF "$last" "$STATE/installed" 2>/dev/null && printf installed');
  machine.command("curl", "exit 0");
  return machine;
}

const native = (...names: string[]) => ({ custom: names.map((name) => ({ manager: "native" as const, name })) });
const command = (run: string, more: { name?: string; unless?: string; root?: boolean } = {}) => ({ type: "command" as const, run, ...more });

function logOf(machine: Machine, folder = join(machine.home, ".local/state/bootstack")): string {
  const [file, ...others] = readdirSync(folder);
  expect(others).toEqual([]);
  expect(file).toMatch(/^debian-\d{8}-\d{6}\.log$/);
  return readFileSync(join(folder, file ?? ""), "utf8");
}

/** Runs a script on a terminal of its own, through `script` from util-linux. */
const HAS_TERMINAL = /util-linux/.test(spawnSync("script", ["--version"], { encoding: "utf8" }).stdout ?? "");
async function onTerminal(machine: Machine, content: string, args: string[], env: Record<string, string> = {}, input: string | ExecuteOptions["reply"] = "") {
  const command = ["sh", machine.place(content), ...args].map((word) => `'${word}'`).join(" ");
  const result = await execute("/usr/bin/script", ["--quiet", "--return", "--command", command, "/dev/null"], {
    cwd: machine.home,
    env: { ...machine.env, SHELL: "/bin/sh", TERM: "xterm", ...env },
    ...(typeof input === "string" ? { input } : { reply: input }),
  });
  return { ...result, stdout: machine.localize(result.stdout) };
}

/** What is left on screen once every line that was erased is gone. */
const visible = (output: string) =>
  output
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((line) => line.split("\r\x1b[K").at(-1))
    .join("\n");

describe.each(POSIX_SHELLS)("the runner in $name", (shell) => {
  it("keeps the exit status of a command", async () => {
    const machine = debian();
    const statuses = [0, 1, 2, 100, 255];
    const content = script({
      steps: [
        ...statuses.map((status) => command(`echo out; exit ${status}`, { name: `user ${status}` })),
        ...statuses.map((status) => command(`echo out; exit ${status}`, { name: `root ${status}`, root: true })),
        command("kill -TERM $$", { name: "terminated" }),
        command("kill -KILL $$", { name: "killed" }),
      ],
    });
    const log = join(machine.folder, "run.log");
    const result = await machine.run(content, ["--yes", "--log", log], { shell });
    expect(result.status).toBe(1);
    const text = readFileSync(log, "utf8");
    expect([...text.matchAll(/^-> exit (\d+)$/gm)].map((match) => match[1])).toEqual(["1", "2", "100", "255", "1", "2", "100", "255", "143", "137"]);
    expect([...text.matchAll(/^installed setup (.+)$/gm)].map((match) => match[1])).toEqual(["user 0", "root 0"]);
    expect(result.stdout).toMatch(/Failed: +10\n/);
  });

  it("writes a private log with every command and its output", async () => {
    const machine = debian();
    const content = script({ ...native("git", "broken"), steps: [command("printf 'no new line'; echo oops >&2")] });
    const result = await machine.run(content, ["--yes"], { shell });
    expect(result.status).toBe(1);
    const folder = join(machine.home, ".local/state/bootstack");
    const log = logOf(machine);
    expect(statSync(join(folder, readdirSync(folder)[0] ?? "")).mode & 0o777).toBe(0o600);
    expect(log).toMatch(/^BootStack setup for Debian \(yes=1 force=0 skip-refresh=0 packages-only=0\)\n== 1\/4 Check this machine\n/);
    expect(log).toMatch(/\n\$ sudo env DEBIAN_FRONTEND=noninteractive .* install -y git broken\nSetting up git \.\.\.\nfirst line\nE: Unable to locate package broken\n-> exit 100\n/);
    expect(log).toContain("\n$ sh -c 'printf '\\''no new line'\\''; echo oops >&2'\nno new lineoops\ninstalled setup printf");
    expect(result.stdout).toContain(`Log:               ${machine.home}/.local/state/bootstack/debian-`);
    // Without a terminal nothing is erased, so everything is on screen as well.
    expect(result.stdout).toContain("Setting up git ...\n");
    expect(result.stdout).not.toMatch(/[\r\x1b]/);
  });

  it("follows XDG_STATE_HOME, --log and --no-log", async () => {
    const machine = debian();
    const content = script(native("git"));
    const state = join(machine.folder, "my state");
    await machine.run(content, ["--yes"], { shell, env: { XDG_STATE_HOME: state } });
    expect(logOf(machine, join(state, "bootstack"))).toContain("Setting up git");

    // A relative name still means this folder after a command changed to another one.
    const named = await machine.run(content, ["--yes", "--log", "-my log"], { shell });
    expect(named.status, named.stderr).toBe(0);
    expect(readFileSync(join(machine.home, "-my log"), "utf8")).toContain("present apt git");

    const without = await machine.run(script(native("jq")), ["--yes", "--no-log"], { shell });
    expect(without.status).toBe(0);
    expect(without.stdout).toContain("Setting up jq ...");
    expect(without.stdout).not.toContain("Log:");
    expect(existsSync(join(machine.home, ".local"))).toBe(false);
  });

  it.each(["missing/folder/x.log", "/dev/null", "/dev/full", "."])("goes on without a log when %s cannot be one", async (path) => {
    const machine = debian();
    const result = await machine.run(script(native("git")), ["--yes", "--log", path], { shell });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe("    ! Could not write a log file. Continuing without one.\n");
    expect(result.stdout).toContain("Setting up git");
  });

  it("ends the log, not the setup, when the disk fills up", async () => {
    const machine = debian();
    machine.command("dpkg-query", 'for last in "$@"; do :; done; [ -e "$STATE/done-$last" ] && printf installed');
    machine.command("apt-get", 'seq 1 2000; for last in "$@"; do :; done; mkdir -p "$STATE/done-$last"');
    const file = machine.place(script(native("git")));
    // A limit on file size fails writes the way a full disk does.
    const limited = `trap '' XFSZ; ulimit -f 1; exec "$@"`;
    const result = await execute("/bin/bash", ["-c", limited, "bash", shell.command, ...shell.args, file, "--yes"], { cwd: machine.home, env: machine.env });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe("    ! The log can no longer be written. Continuing without one.\n");
    expect(result.stdout).toContain("\n2000\n");
    expect(result.stdout).toMatch(/Installed: +1\n/);
  });

  it("does not wait for what a command leaves running", async () => {
    const machine = debian();
    const started = Date.now();
    const content = script({ steps: [command("echo started; sleep 30 & echo $! >\"$STATE/pid\""), command("echo next")] });
    const result = await machine.run(content, ["--yes"], { shell });
    process.kill(Number(readFileSync(join(machine.folder, "pid"), "utf8")));
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("\nnext\n");
    expect(Date.now() - started).toBeLessThan(25_000);
  });

  it("gives commands no input to wait for, unless there is no log", async () => {
    const machine = debian();
    const content = script({ steps: [command('IFS= read -r answer; echo "answer: $answer"')] });
    const logged = await machine.run(content, ["--yes"], { shell, input: "typed\n" });
    expect(logged.stdout).toContain("answer: \n");
    const direct = await machine.run(content, ["--yes", "--no-log"], { shell, input: "typed\n" });
    expect(direct.stdout).toContain("answer: typed\n");
  });

  it("stops at Ctrl+C, cleans up and lets the package manager finish its sentence", async () => {
    const machine = debian();
    machine.command("apt-get", 'trap \'i=0; while [ $i -lt 50 ]; do echo "cleaning $i"; i=$((i + 1)); done; note "clean exit"; exit 130\' INT\ncase "$*" in *update) exit 0 ;; esac\necho waiting\nwhile :; do sleep 0.1; done');
    // Downloads happen first, so there is a temporary folder to remove.
    machine.command("curl", 'for last in "$@"; do :; done; case $last in http*|/dev/null) ;; *) echo "exit 0" >"$last" ;; esac');
    const content = script({ apps: [{ id: "vscode", source: "vendor" }], ...native("git") });
    let interrupted = false;
    const result = await machine.run(content, ["--yes"], {
      shell,
      onOutput: (text, pid) => {
        if (interrupted || !text.includes("waiting")) return;
        interrupted = true;
        // A terminal sends the signal to the whole group.
        process.kill(-pid, "SIGINT");
      },
    });
    expect(result.status).toBe(130);
    expect(result.stderr).toBe("    ! Interrupted. Run this again to continue where it stopped.\n");
    expect(result.stdout).toContain("cleaning 49");
    expect(result.stdout).not.toContain("Summary");
    expect(machine.calls()).toEqual(["clean exit"]);
    expect(readdirSync(join(machine.folder, "tmp"))).toEqual([]);
    expect(logOf(machine)).toMatch(/cleaning 49\n.*! Interrupted/s);
  });

  it("leaves nothing behind that keeps the output open", async () => {
    const machine = debian();
    const started = Date.now();
    await machine.run(script(native("git")), ["--yes"], { shell });
    // The process that keeps sudo awake sleeps for 50 seconds.
    expect(Date.now() - started).toBeLessThan(40_000);
  });

  it("leaves the setup stage out with --packages-only", async () => {
    const machine = debian();
    const content = script({ ...native("git"), steps: [command("echo ran >\"$STATE/ran\"", { name: "My step" })] });
    const full = await machine.run(content, ["--dry-run"], { shell });
    expect(full.stdout.match(/\d\/\d$/gm)).toEqual(["1/4", "2/4", "3/4", "4/4"]);
    expect(full.stdout).toContain("    then       echo ran");
    const packages = await machine.run(content, ["--yes", "--packages-only"], { shell });
    expect(packages.status, packages.stderr).toBe(0);
    expect(packages.stdout.match(/\d\/\d$/gm)).toEqual(["1/3", "2/3", "3/3"]);
    expect(packages.stdout).not.toMatch(/My step|echo ran/);
    expect(existsSync(join(machine.folder, "ran"))).toBe(false);
  });

  it("falls back to ASCII without UTF-8", async () => {
    const machine = debian();
    const content = script({ apps: [{ id: "git" }], ...native("broken") });
    const ascii = await machine.run(content, ["--yes"], { shell, env: { LC_ALL: "C" } });
    expect(ascii.stdout + ascii.stderr).toMatch(/^[\x20-\x7e\n]*$/);
    expect(ascii.stdout).toContain("# Check this machine 1/3\n    + Debian GNU/Linux 13 (trixie)\n");
    expect(ascii.stderr).toContain("    x broken: the package manager could not install it\n");
    // The first of the three that is set decides.
    const utf8 = await machine.run(content, ["--dry-run"], { shell, env: { LC_ALL: "", LC_CTYPE: "en_US.utf8", LANG: "C" } });
    expect(utf8.stdout).toContain("■ Check this machine 1/3\n    ✓ Debian");
  });

  it("carries unusual text through screen, log and report untouched", async () => {
    const machine = debian();
    const steps = HOSTILE.map((text) => command(`: # ${text}`, { name: text }));
    const report = join(machine.folder, "report.tsv");
    const content = script({ name: HOSTILE[0], steps });
    const result = await machine.run(content, ["--yes", "--report", report], { shell });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    expect(readFileSync(report, "utf8")).toBe(HOSTILE.map((text) => `installed\tsetup\t${text}\t\n`).join(""));
    for (const text of HOSTILE) {
      expect(result.stdout).toContain(`\n  ${text}\n`);
      expect(result.stdout).toContain(`\n    then       : # ${text}\n`);
      expect(logOf(machine)).toContain(`\ninstalled setup ${text}\n`);
    }
    expect(readdirSync(machine.home)).toEqual([".local"]);
  });

  it("works in a home folder with spaces and quotes", async () => {
    const machine = debian({ home: "it's my \"home\" $HOME" });
    machine.command("git", 'note "git $*"; for last in "$@"; do :; done; mkdir -p "$last/zsh" "$last/two words"');
    machine.command("stow", 'for word in "$@"; do note "stow: $word"; done');
    machine.command("curl", 'while [ $# -gt 0 ]; do [ "$1" = -o ] && output=$2; shift; done; [ "$output" = /dev/null ] || printf \'touch "$HOME/.local/bin/uv"\' >"$output"');
    const content = script({ apps: [{ id: "uv", source: "script" }], steps: [{ type: "dotfiles", repo: "https://example.com/you/dotfiles", method: "stow" }] });
    const result = await machine.run(content, ["--yes"], { shell });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(machine.calls().filter((call) => !call.startsWith("apt-get"))).toEqual([
      `git clone https://example.com/you/dotfiles ${machine.home}/.dotfiles`,
      ...["--dir", `${machine.home}/.dotfiles`, "--target", machine.home, "--restow", "two words", "zsh"].map((word) => `stow: ${word}`),
    ]);
    expect(logOf(machine)).toContain("installed script uv");
  });

  it("starts without a home in the environment, like under cloud-init", async () => {
    const machine = debian();
    const { HOME: _home, ...env } = machine.env;
    const file = machine.place(script({ steps: [command('echo "home: $HOME"')] }));
    const result = await execute(shell.command, [...shell.args, file, "--yes"], { env, cwd: machine.folder });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`home: ${machine.home}\n`);
  });

  it("refuses to put things of a user into the account of root", async () => {
    const machine = debian({ root: true });
    const mine = script({ steps: [command("echo mine")] });
    const refused = await machine.run(mine, ["--yes"], { shell, env: { SUDO_USER: Machine.USER } });
    expect(refused.status).toBe(3);
    expect(refused.stderr).toContain(`Part of this setup belongs to ${Machine.USER}, not to root. Run it without sudo`);
    expect((await machine.run(mine, ["--yes"], { shell, env: { DOAS_USER: Machine.USER } })).status).toBe(3);
    // Root on its own, a dry run, packages alone and steps for the system are fine.
    expect((await machine.run(mine, ["--yes"], { shell })).status).toBe(0);
    expect((await machine.run(mine, ["--yes", "--force"], { shell, env: { SUDO_USER: Machine.USER } })).status).toBe(0);
    expect((await machine.run(mine, ["--dry-run"], { shell, env: { SUDO_USER: Machine.USER } })).status).toBe(0);
    expect((await machine.run(mine, ["--yes", "--packages-only"], { shell, env: { SUDO_USER: Machine.USER } })).status).toBe(0);
    const system = script({ ...native("git"), steps: [command("true", { root: true }), { type: "group", name: "video" }] });
    machine.command("usermod", 'note "usermod $*"');
    expect((await machine.run(system, ["--yes"], { shell, env: { SUDO_USER: Machine.USER } })).status).toBe(0);
    expect(machine.calls().at(-1)).toBe(`usermod -aG video ${Machine.USER}`);
  });

  it("takes the word of the package manager only for names that no query knows", async () => {
    const machine = new Machine({ distro: "fedora" });
    machines.push(machine);
    machine.command("curl", "exit 0");
    machine.command("rpm", "exit 1");
    machine.command("dnf", 'case "$*" in *missing*) exit 1 ;; esac');
    const report = join(machine.folder, "report.tsv");
    const custom = ["@development-tools", "ghost", "@missing"].map((name) => ({ manager: "native" as const, name }));
    const result = await machine.run(generateScript(createPlan(createProfile({ distro: "fedora", custom }))), ["--yes", "--report", report], { shell });
    expect(result.status).toBe(1);
    expect(readFileSync(report, "utf8").split("\n").map((line) => line.split("\t").slice(0, 3).join(" ")).filter(Boolean)).toEqual([
      "installed dnf @development-tools",
      "failed dnf ghost",
      "failed dnf @missing",
    ]);
  });

  it("counts packages and steps apart, and names what is not available", async () => {
    const machine = debian();
    writeFileSync(join(machine.folder, "installed"), "jq\n");
    const steps = [command("true", { name: "New" }), command("false", { name: "Old", unless: "true" })];
    const content = script({ ...native("git", "jq"), steps });
    const preview = await machine.run(content, ["--dry-run"], { shell });
    // A dry run does not run checks, so both are still to do.
    expect(preview.stdout).toMatch(/\n {4}To install: +1\n {4}Already present: +1\n {4}Steps to do: +2\n {4}Dry run/);
    const real = await machine.run(content, ["--yes"], { shell });
    expect(real.stdout).toMatch(/\n {4}Installed: +1\n {4}Already present: +1\n {4}Steps done: +1, 1 already in place\n/);
    const packages = await machine.run(content, ["--yes", "--packages-only"], { shell });
    expect(packages.stdout).not.toContain("Steps");
    const mixed = script({ custom: [{ manager: "native", name: "git" }, { manager: "aur", name: "one-bin" }, { manager: "pacman", name: "two" }] });
    expect((await machine.run(mixed, ["--dry-run"], { shell })).stdout).toMatch(/Not available: +2 \(one-bin, two\)\n/);
  });

  it("asks nothing with --yes, not even through Git", async () => {
    const machine = debian();
    machine.command("git", 'case $* in clone*) note "$GIT_TERMINAL_PROMPT|$GIT_SSH_COMMAND"; exit 128 ;; esac; exit 1');
    const content = script({ steps: [{ type: "dotfiles", repo: "git@example.com:you/dotfiles.git", method: "clone" }, command("echo next")] });
    const result = await machine.run(content, ["--yes"], { shell });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("\nnext\n");
    await machine.run(content, ["--yes"], { shell, env: { GIT_SSH_COMMAND: "ssh -i mine" } });
    expect(machine.calls().filter((call) => call.includes("|"))).toEqual(["0|ssh -o BatchMode=yes", "0|ssh -i mine"]);
  });
});

describe.skipIf(!HAS_TERMINAL)("on a terminal", () => {
  it("shows one line of output at a time and keeps only results", async () => {
    const machine = debian();
    const content = script({ apps: [{ id: "git" }], ...native("jq"), steps: [command("seq 1 40; printf 'half a line'", { name: "Count" })] });
    const result = await onTerminal(machine, content, ["--yes"]);
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("\r\x1b[K    \x1b[2mSetting up git ...\x1b[0m");
    const screen = visible(result.stdout);
    expect(screen.replace(/^ {4}then .*$/m, "")).not.toMatch(/Setting up|half a line|\$ sudo/);
    expect(screen).toContain("\x1b[34m■\x1b[0m \x1b[1mInstall Debian packages\x1b[0m \x1b[2m3/4\x1b[0m\n    \x1b[32m✓\x1b[0m git jq\n");
    expect(logOf(machine)).toContain("\n40\nhalf a line\ninstalled setup Count\n");
  });

  it("shows why a command failed, and nothing from the ones before", async () => {
    const machine = debian();
    const content = script({ ...native("git", "broken"), steps: [command("seq 1 20; exit 3"), command("exit 4", { name: "says nothing" })] });
    const result = await onTerminal(machine, content, ["--yes"]);
    expect(result.status).toBe(1);
    const excerpts = visible(result.stdout).match(/(?:^ {4}│ .*\n)+/gm);
    expect(excerpts).toEqual([
      "    │ Setting up git ...\n    │ first line\n    │ E: Unable to locate package broken\n",
      "    │ first line\n    │ E: Unable to locate package broken\n",
      [13, 14, 15, 16, 17, 18, 19, 20].map((line) => `    │ ${line}\n`).join(""),
    ]);
  });

  it("prints everything with --verbose and --no-log", async () => {
    for (const option of ["--verbose", "--no-log"]) {
      const machine = debian();
      const result = await onTerminal(machine, script(native("git")), ["--yes", option]);
      expect(result.stdout).toMatch(/\$ sudo env DEBIAN_FRONTEND=noninteractive .* git\r\nSetting up git \.\.\.\r\n/);
      expect(result.stdout).not.toContain("\x1b[K");
    }
  });

  it("has no colors with NO_COLOR, and no live line on a dumb terminal", async () => {
    const machine = debian();
    const plain = await onTerminal(machine, script(native("git")), ["--yes"], { NO_COLOR: "1" });
    expect(plain.stdout.replaceAll("\r\x1b[K", "")).not.toContain("\x1b");
    expect(plain.stdout).toContain("\r\x1b[K    Setting up git ...");
    const dumb = await onTerminal(machine, script(native("jq")), ["--yes"], { TERM: "dumb" });
    expect(dumb.stdout).not.toContain("\x1b");
    expect(dumb.stdout).toContain("\r\nSetting up jq ...\r\n");
  });

  it("lets AUR helpers and chezmoi ask their own questions", async () => {
    const machine = new Machine({ distro: "arch" });
    machines.push(machine);
    machine.command("curl", "exit 0");
    machine.command("pacman", '[ "$1" != -T ]');
    machine.command("yay", 'printf "Show the PKGBUILD? "; read -r answer; note "yay $*: $answer"');
    machine.command("chezmoi", '[ "$1" != --no-tty ] || shift; [ "$1" != verify ] || exit 0; [ "$1" = init ] || exit 1; printf "Your email? "; read -r answer; note "chezmoi $1: $answer"');
    const content = generateScript(
      createPlan(
        createProfile({ distro: "arch", custom: [{ manager: "aur", name: "example-bin" }], steps: [{ type: "dotfiles", repo: "https://example.com/you/dotfiles", method: "chezmoi" }] }),
      ),
    );
    const asked = await onTerminal(machine, content, [], {}, "y\nno\nme@example.com\n");
    expect(asked.status, asked.stdout).toBe(0);
    expect(asked.stdout).toContain("Show the PKGBUILD? ");
    expect(machine.calls()).toEqual(["yay -S --needed example-bin: no", "chezmoi init: me@example.com"]);
    // With --yes nobody is there to answer, so nothing may wait.
    await onTerminal(machine, content, ["--yes"], {}, "typed\n");
    expect(machine.calls()).toEqual(["yay -S --needed --noconfirm example-bin: ", "chezmoi init: "]);
  });

  it("gives questions from Git the terminal", async () => {
    const machine = debian();
    machine.command("git", 'case $* in clone*) printf "Username? "; read -r answer; note "$answer|${GIT_TERMINAL_PROMPT:-}"; exit 0 ;; esac; exit 1');
    const content = script({ steps: [{ type: "dotfiles", repo: "https://example.com/you/dotfiles", method: "clone" }] });
    const result = await onTerminal(machine, content, [], {}, "y\nme\n");
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("Username? ");
    expect(machine.calls().at(-1)).toBe("me|");
  });

  it("lets no question from Git wait when nobody is there, not even in a window", async () => {
    const machine = debian();
    machine.command("git", 'case $* in clone*) note "$GIT_TERMINAL_PROMPT $GIT_ASKPASS $SSH_ASKPASS $SSH_ASKPASS_REQUIRE $GIT_SSH_COMMAND"; exit 0 ;; esac; exit 1');
    const content = script({ steps: [{ type: "dotfiles", repo: "https://example.com/you/dotfiles", method: "clone" }] });
    const result = await onTerminal(machine, content, ["--yes"], { GIT_ASKPASS: "/usr/bin/ksshaskpass", SSH_ASKPASS: "/usr/bin/ksshaskpass", SSH_ASKPASS_REQUIRE: "prefer" });
    expect(result.status, result.stdout).toBe(0);
    expect(machine.calls().at(-1)).toBe("0 false false never ssh -o BatchMode=yes");
  });

  it("shows a line that ends in a carriage return, and keeps letters of other alphabets whole", async () => {
    const machine = debian();
    machine.command("apt-get", `printf 'Unpacking git ...\\r\\n'; for last in "$@"; do :; done; echo "$last" >>"$STATE/installed"`);
    const long = "Áéíóú âêô ãõ ç ".repeat(5).trim();
    const content = script({ ...native("git"), steps: [command("exit 1", { name: long })] });
    const result = await onTerminal(machine, content, ["--yes"]);
    expect(result.stdout).toContain("\r\x1b[K    \x1b[2mUnpacking git ...\x1b[0m");
    expect(logOf(machine)).toContain("\nUnpacking git ...\n");
    expect(result.stdout).not.toContain("\ufffd");
    expect(result.stdout).toContain(`✗ ${long}: `);

    // What a package manager says in the user's language: the last lines of a failure, and the live one.
    const japanese = "設定ファイルをダウンロードして所定の場所に置きます。".repeat(4);
    machine.command("apt-get", `echo '${japanese}'; exit 1`);
    const failed = await onTerminal(machine, script(native("jq")), ["--yes"]);
    expect(failed.stdout).not.toContain("\ufffd");
    expect(visible(failed.stdout)).toContain(`    │ ${japanese}\n`);
    // Each letter is two columns wide, and a line that wraps cannot be erased.
    const live = [...failed.stdout.matchAll(/\x1b\[K {4}\x1b\[2m(設[^\x1b]*)/g)].map((match) => match[1] ?? "");
    expect(live.length).toBeGreaterThan(0);
    for (const line of live) expect(line.length).toBeLessThanOrEqual(37);
  });

  it("breaks long text between words, and keeps commands and paths whole", async () => {
    const machine = debian();
    const long = "E: " + "Some words that explain what went wrong in this package manager ".repeat(3).trim();
    const folder = `/tmp/${"a-long-folder-name/".repeat(5)}x`;
    const content = script({ apps: [{ id: "zsh" }], steps: [command(`echo '${long}'; exit 1`, { name: "Fails" }), command(`: ${folder}`)] });
    const words = (text: string) => text.replace(/\x1b\[[\d;]*m/g, "");
    const lines = words(visible((await onTerminal(machine, content, ["--yes"])).stdout)).split("\n");
    const excerpt = lines.filter((line) => line.startsWith("    │ ")).map((line) => line.slice(6));
    expect(excerpt.length).toBeGreaterThan(2);
    expect(excerpt.join("")).toBe(long);
    expect(excerpt.slice(0, -1).every((line) => line.endsWith(" ") && line.length <= 72)).toBe(true);
    expect(lines.join("\n")).toMatch(/\nNext steps\n {4}Zsh: /);
    const preview = words((await onTerminal(machine, content, ["--dry-run"])).stdout).replaceAll("\r", "");
    expect(preview).toContain(`    [dry-run] sh -c ': ${folder}'\n`);
  });

  it("says that nothing happened after Ctrl+C at the question", async () => {
    const machine = debian();
    const result = await onTerminal(machine, script(native("git")), [], {}, (text) => (text.includes("[y/N]") ? "\u0003" : undefined));
    expect(result.status).toBe(130);
    expect(result.stdout).toContain("Cancelled. Nothing was changed.");
    expect(result.stdout).not.toContain("Interrupted");
    expect(machine.calls()).toEqual([]);
  });

  it("asks before it changes anything", async () => {
    const machine = debian();
    const no = await onTerminal(machine, script(native("git")), [], {}, "n\n");
    expect(no.status).toBe(130);
    expect(no.stdout).toContain("Install this setup? [y/N]");
    expect(no.stdout).toContain("Cancelled. Nothing was changed.");
    expect(machine.calls()).toEqual([]);
    const yes = await onTerminal(machine, script(native("git")), [], {}, "yes\n");
    expect(yes.status, yes.stdout).toBe(0);
    expect(machine.calls().at(-1)).toMatch(/install -y git$/);
  });
});

describe("package names", () => {
  it("cannot be options, paths or shell syntax", () => {
    for (const name of ["-y", "--force-yes", "a b", "a;b", "$(id)", "../x", "/etc/x", "a-", "a.", "", "a\nb", "`id`", "a'b"]) {
      expect(() => createProfile({ custom: [{ manager: "native", name }] }), name).toThrow();
    }
  });
});
