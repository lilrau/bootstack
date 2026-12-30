import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPlan, createProfile, DISTRO_IDS, DISTROS, generateScript, resolveStep, resolveSteps, SERVICES, STEP_TYPES, type DistroId, type Step, type StepInput } from "../src";
import { EXAMPLE_SERVICE, everyStep } from "./setups";
import { Machine, POSIX_SHELLS, type ExecuteOptions, type MachineOptions, type Shell } from "./tools";

const REPO = "https://example.com/you/dotfiles.git";
const { USER } = Machine;

const machines: Machine[] = [];
afterEach(() => {
  for (const machine of machines.splice(0)) machine.remove();
});

const GIT_ENV = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

/** A machine where every tool a step uses does its real job on the machine's own files. */
function computer(options: MachineOptions, { systemd = true } = {}): Machine {
  const machine = new Machine(options);
  machines.push(machine);
  machine.command(
    "usermod",
    `note "usermod $*"
case $1 in
  -aG) sed -i "s/^\\($2:.*:\\)\\(.*\\)\\$/\\1\\2,$3/; s/:,/:/" "$ROOT/etc/group" ;;
  -s) sed -i "/^$3:/s|[^:]*\\$|$2|" "$ROOT/etc/passwd" ;;
esac`,
  );
  machine.command("git", 'exec /usr/bin/git "$@"');
  machine.command("zsh", "exit 0");
  // Links the top level of a folder, and like stow it never replaces a file.
  machine.command(
    "stow",
    `note "stow $*"
[ "$1 $3 $5" = '--dir --target --restow' ] || exit 2
from=$2 to=$4
shift 5
for name in "$@"; do
  [ -d "$from/$name" ] || { echo "stow: no $name"; exit 1; }
  for file in "$from/$name"/* "$from/$name"/.[!.]*; do
    [ -e "$file" ] || continue
    link=$to/\${file##*/}
    if [ "$(readlink "$link")" = "$file" ]; then continue; fi
    [ ! -e "$link" ] || { echo "existing target is neither a link nor a directory: \${file##*/}"; exit 1; }
    ln -s "$file" "$link"
  done
done`,
  );
  machine.command(
    "chezmoi",
    `note "chezmoi $*"
source=$HOME/.local/share/chezmoi
[ "$1" != --no-tty ] || shift
for last in "$@"; do :; done
case $1 in
  source-path) echo "$source" ;;
  init) [ "$last" = "$3" ] && set -- main || set -- "$4"; /usr/bin/git clone --quiet --branch "$1" "$last" "$source" 2>/dev/null || /usr/bin/git init --quiet "$source"; git -C "$source" config remote.origin.url "$last" ;;
  verify) [ ! -e "$STATE/cancelled" ] ;;
esac`,
  );
  machine.command("apt-get", 'note "apt-get $*"');
  machine.command("curl", "exit 0");
  if (options.distro === "alpine") {
    machine.write("/run/openrc/softlevel", "default");
    machine.command(
      "rc-update",
      `case $1 in
  show) for unit in $(cat "$STATE/enabled" 2>/dev/null); do printf ' %20s |      default\\n' "$unit"; done ;;
  add) note "rc-update $*"; echo "$2" >>"$STATE/enabled" ;;
esac`,
    );
    machine.command(
      "rc-service",
      `case $2 in
  status) grep -qx "$1" "$STATE/active" 2>/dev/null ;;
  *) note "rc-service $*"; echo "$1" >>"$STATE/active" ;;
esac`,
    );
  } else {
    if (systemd) machine.write("/run/systemd/system/.keep");
    machine.command(
      "systemctl",
      `scope=system
[ "$1" = --user ] && { scope=user; shift; }
for last in "$@"; do :; done
case $1 in
  is-enabled) grep -qx "$scope $last" "$STATE/enabled" 2>/dev/null ;;
  is-active) grep -qx "$scope $last" "$STATE/active" 2>/dev/null ;;
  enable)
    note "systemctl $scope $*"
    echo "$scope $last" >>"$STATE/enabled"
    [ "$2" != --now ] || echo "$scope $last" >>"$STATE/active" ;;
esac`,
    );
  }
  return machine;
}

function git(machine: Machine, args: string[], cwd = machine.folder): string {
  const result = spawnSync("/usr/bin/git", args, { cwd, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: machine.home, ...GIT_ENV } });
  expect(result.status, `git ${args.join(" ")}: ${result.stderr}`).toBe(0);
  return result.stdout.trim();
}

/** Publishes files as the repository behind REPO, on two branches, and returns how to add more. */
function publish(machine: Machine, files: Record<string, string>) {
  const bare = join(machine.folder, "remote.git");
  const work = join(machine.folder, "work");
  const commit = (more: Record<string, string>) => {
    for (const [path, content] of Object.entries(more)) {
      mkdirSync(join(work, path, ".."), { recursive: true });
      writeFileSync(join(work, path), content);
    }
    git(machine, ["add", "--all"], work);
    git(machine, ["commit", "--quiet", "--allow-empty", "--message", "Change"], work);
    git(machine, ["push", "--quiet", "--all", bare], work);
  };
  git(machine, ["init", "--quiet", "--bare", "--initial-branch=main", bare]);
  git(machine, ["init", "--quiet", "--initial-branch=main", work]);
  git(machine, ["config", "--global", `url.${bare}.insteadOf`, REPO]);
  commit(files);
  git(machine, ["checkout", "--quiet", "-b", "laptop"], work);
  commit({ laptop: "only here" });
  git(machine, ["checkout", "--quiet", "main"], work);
  return commit;
}

interface Outcome {
  status: number | null;
  /** Lines of the report, without tabs. */
  report: string[];
  calls: string[];
  stdout: string;
  stderr: string;
}

async function run(machine: Machine, steps: StepInput[], options: ExecuteOptions & { args?: string[]; shell?: Shell; distro?: DistroId } = {}): Promise<Outcome> {
  const { args = [], distro = "debian", env, ...rest } = options;
  const report = join(machine.folder, "report.tsv");
  const script = generateScript(createPlan(createProfile({ distro, steps })));
  const result = await machine.run(script, ["--yes", "--no-log", "--report", report, ...args], { ...rest, env: { ...GIT_ENV, ...env } });
  const lines = existsSync(report) ? readFileSync(report, "utf8").split("\n").filter(Boolean) : [];
  return { ...result, report: lines.map((line) => line.replace(/\t$/, "").replaceAll("\t", " ")), calls: machine.calls() };
}

/** Everything under a folder that a second run could have touched. */
function snapshot(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    // Git writes down what it last saw of the remote.
    .filter((path) => !/(?:FETCH|ORIG)_HEAD$/.test(path))
    .sort()
    .map((path) => {
      const full = join(folder, path);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) return `${path} -> ${relative(folder, readlinkSync(full))}`;
      return stat.isFile() ? `${path}: ${readFileSync(full, "base64")}` : path;
    });
}

describe.each(POSIX_SHELLS)("steps in $name", (shell) => {
  const setup: StepInput[] = [
    { type: "group", name: "video" },
    { type: "service", name: "example.service" },
    { type: "service", name: "example@me.timer", user: true },
    { type: "shell", shell: "zsh" },
    { type: "dotfiles", repo: REPO },
    { type: "dotfiles", repo: REPO, method: "clone", branch: "laptop", directory: "~/src/laptop" },
    { type: "dotfiles", repo: REPO, method: "chezmoi" },
    { type: "command", run: "touch \"$HOME/made\"", name: "Make a file", unless: "test -e \"$HOME/made\"" },
  ];
  const names = ["video group", "example.service service", "example@me.timer service", "zsh as login shell", "dotfiles", "dotfiles", "dotfiles", "Make a file"];

  it.each([false, true])("does everything once and finds it done the second time (root: %s)", async (root) => {
    const machine = computer({ distro: "debian", root });
    publish(machine, { "zsh/.zshrc": "zsh", "nvim/.vimrc": "vim", README: "read me" });
    const first = await run(machine, setup, { shell });
    expect(first.status, first.stdout + first.stderr).toBe(0);
    expect(first.report).toEqual(names.map((name) => `installed setup ${name}`));
    const account = root ? "root" : USER;
    expect(first.calls).toEqual([
      `usermod -aG video ${account}`,
      "systemctl system enable --now example.service",
      "systemctl user enable --now example@me.timer",
      `usermod -s /usr/bin/zsh ${account}`,
      `stow --dir ${machine.home}/.dotfiles --target ${machine.home} --restow nvim zsh`,
      "chezmoi source-path",
      `chezmoi --no-tty init --apply ${REPO}`,
      "chezmoi verify --exclude=scripts",
    ]);
    expect(machine.read("/etc/group")).toContain(`video:x:44:${account}\n`);
    expect(machine.localize(machine.read("/etc/passwd"))).toMatch(new RegExp(`^${account}:.*:/usr/bin/zsh$`, "m"));
    expect(machine.localize(machine.read("/etc/shells"))).toBe("/bin/sh\n/bin/bash\n/usr/bin/bash\n/usr/bin/zsh\n");
    expect(readFileSync(join(machine.home, ".zshrc"), "utf8")).toBe("zsh");
    expect(readFileSync(join(machine.home, "src/laptop/laptop"), "utf8")).toBe("only here");

    const before = [...snapshot(machine.home), ...snapshot(machine.root)];
    const second = await run(machine, setup, { shell });
    expect(second.status, second.stdout + second.stderr).toBe(0);
    expect(second.report).toEqual(names.map((name) => `present setup ${name}`));
    expect(second.calls).toEqual([
      `stow --dir ${machine.home}/.dotfiles --target ${machine.home} --restow nvim zsh`,
      "chezmoi source-path",
      "chezmoi verify --exclude=scripts",
      "chezmoi --no-tty update --init",
      "chezmoi verify --exclude=scripts",
    ]);
    expect([...snapshot(machine.home), ...snapshot(machine.root)]).toEqual(before);

    // A dry run knows as much, except for commands: it cannot run your check.
    const dry = await run(machine, setup, { shell, args: ["--dry-run"] });
    expect(dry.report).toEqual([...names.slice(0, -1).map((name) => `present setup ${name}`), "planned setup Make a file"]);
    expect(dry.calls).toEqual(["chezmoi source-path", "chezmoi verify --exclude=scripts"]);
  });

  it("changes the account of whoever typed sudo", async () => {
    const machine = computer({ distro: "debian", root: true });
    const steps: StepInput[] = [{ type: "group", name: "video" }, { type: "shell", shell: "zsh" }];
    const result = await run(machine, steps, { shell, env: { SUDO_USER: USER } });
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls).toEqual([`usermod -aG video ${USER}`, `usermod -s /usr/bin/zsh ${USER}`]);
    expect((await run(machine, steps, { shell, env: { DOAS_USER: USER } })).report).toEqual(["present setup video group", "present setup zsh as login shell"]);
    // su sets no variable, but the login itself still has a name.
    machine.command("logname", `echo ${USER}`);
    expect((await run(machine, steps, { shell })).report).toEqual(["present setup video group", "present setup zsh as login shell"]);
  });

  it("does the same on Alpine, with OpenRC and the tools it lacks", async () => {
    const machine = computer({ distro: "alpine" });
    publish(machine, { "zsh/.zshrc": "zsh" });
    for (const name of ["usermod", "git", "stow"]) rmSync(join(machine.bin, name));
    // The package brings the command. Its body is what the Debian machine has.
    const donor = computer({ distro: "debian" });
    machine.command("apk", `note "apk $*"\ncase $2 in shadow) cp "${donor.bin}/usermod" "$ROOT/usr/bin/" ;; git|stow) cp "${donor.bin}/$2" "$ROOT/usr/bin/" ;; esac`);
    const steps: StepInput[] = [{ type: "group", name: "video" }, { type: "service", name: "sshd" }, { type: "dotfiles", repo: REPO }];
    const first = await run(machine, steps, { shell, distro: "alpine" });
    expect(first.status, first.stdout + first.stderr).toBe(0);
    expect(first.report).toEqual(["installed setup video group", "installed setup sshd service", "installed setup dotfiles"]);
    expect(first.calls.filter((call) => !call.startsWith("stow"))).toEqual([
      "apk update",
      "apk add shadow",
      `usermod -aG video ${USER}`,
      "rc-update add sshd default",
      "rc-service sshd start",
      "apk add git",
      "apk add stow",
    ]);
    // The tools are in the community repository, which a new Alpine has switched off.
    expect(machine.read("/etc/apk/repositories")).toBe("https://mirror.example/v3/main\nhttps://mirror.example/v3/community\n#https://mirror.example/v3/community\n");
    const second = await run(machine, steps, { shell, distro: "alpine" });
    expect(second.report).toEqual(["present setup video group", "present setup sshd service", "present setup dotfiles"]);
    expect(second.calls.filter((call) => !call.startsWith("stow"))).toEqual([]);

    // Enabled but stopped is only half of "now and at boot".
    writeFileSync(join(machine.folder, "active"), "");
    const stopped = await run(machine, [{ type: "service", name: "sshd" }], { shell, distro: "alpine" });
    expect(stopped.report).toEqual(["installed setup sshd service"]);
    // In a container nothing runs, and that is fine.
    writeFileSync(join(machine.folder, "active"), "");
    rmSync(join(machine.root, "run/openrc"), { recursive: true });
    expect((await run(machine, [{ type: "service", name: "sshd" }], { shell, distro: "alpine" })).report).toEqual(["present setup sshd service"]);
  });

  it("uses the shell where the distro puts it, whatever PATH finds first", async () => {
    const machine = computer({ distro: "fedora" });
    // On Fedora and Arch /usr/sbin is another name for /usr/bin.
    symlinkSync("bin", join(machine.root, "usr/sbin"));
    machine.write("/etc/shells", `${machine.bin}/zsh\n`);
    const env = { PATH: `${join(machine.root, "usr/sbin")}:${machine.bin}` };
    expect((await run(machine, [{ type: "shell", shell: "zsh" }], { shell, distro: "fedora", env })).calls).toEqual([`usermod -s /usr/bin/zsh ${USER}`]);
    expect(machine.localize(machine.read("/etc/shells"))).toBe("/usr/bin/zsh\n");

    const alpine = computer({ distro: "alpine" });
    alpine.write("/etc/shells", `${alpine.root}/bin/zsh\n`);
    expect((await run(alpine, [{ type: "shell", shell: "zsh" }], { shell, distro: "alpine" })).calls).toEqual([`usermod -s /bin/zsh ${USER}`]);

    // Installed somewhere else, such as by Homebrew: it has to be listed first.
    const other = computer({ distro: "debian" });
    rmSync(join(other.bin, "zsh"));
    other.write("/opt/bin/zsh", "#!/bin/sh\n");
    chmodSync(join(other.root, "opt/bin/zsh"), 0o755);
    const found = await run(other, [{ type: "shell", shell: "zsh" }], { shell, env: { PATH: `${other.bin}:${join(other.root, "opt/bin")}` } });
    expect(found.calls).toEqual([`usermod -s /opt/bin/zsh ${USER}`]);
    expect(other.localize(other.read("/etc/shells"))).toMatch(/\n\/opt\/bin\/zsh\n$/);
  });

  it("only enables services where systemd is not running", async () => {
    const machine = computer({ distro: "debian" }, { systemd: false });
    const steps: StepInput[] = [{ type: "service", name: "example.service" }];
    const first = await run(machine, steps, { shell });
    expect(first.calls).toEqual(["systemctl system enable example.service"]);
    expect(first.report).toEqual(["installed setup example.service service"]);
    expect((await run(machine, steps, { shell })).report).toEqual(["present setup example.service service"]);
  });

  it("starts a service that is enabled but stopped", async () => {
    const machine = computer({ distro: "debian" });
    writeFileSync(join(machine.folder, "enabled"), "system example.service\nuser example.service\n");
    const steps: StepInput[] = [{ type: "service", name: "example.service" }, { type: "service", name: "example.service", user: true }];
    expect((await run(machine, steps, { shell })).calls).toEqual(["systemctl system enable --now example.service", "systemctl user enable --now example.service"]);
  });

  it("prepares a service before its first start, once", async () => {
    const machine = computer({ distro: "fedora" });
    machine.command("example-setup", 'note "example-setup $*"; mkdir -p "$ROOT/var/lib/example"; echo 1 >"$ROOT/var/lib/example/VERSION"');
    const steps: StepInput[] = [{ type: "service", name: EXAMPLE_SERVICE.id }];
    const first = await run(machine, steps, { shell, distro: "fedora" });
    expect(first.calls).toEqual(["example-setup --initdb", "systemctl system enable --now exampled.service"]);
    expect((await run(machine, steps, { shell, distro: "fedora" })).calls).toEqual([]);
    // Prepared but switched off: starting it must not prepare it again.
    writeFileSync(join(machine.folder, "enabled"), "");
    expect((await run(machine, steps, { shell, distro: "fedora" })).calls).toEqual(["systemctl system enable --now exampled.service"]);
  });

  it("reports each failure with a reason, exits with 1 and carries on", async () => {
    const machine = computer({ distro: "debian" });
    machine.command("systemctl", 'case "$*" in *is-*) exit 1 ;; *) echo "Unit not found." >&2; exit 5 ;; esac');
    machine.command("usermod", "exit 6");
    rmSync(join(machine.bin, "chezmoi"));
    git(machine, ["init", "--quiet", join(machine.home, "other")]);
    writeFileSync(join(machine.home, "file"), "");
    const missing = "https://example.invalid/none.git";
    git(machine, ["config", "--global", `url.${join(machine.folder, "none")}.insteadOf`, missing]);
    const result = await run(
      machine,
      [
        { type: "group", name: "nobody-made-this" },
        { type: "group", name: "video" },
        { type: "service", name: "missing.service" },
        { type: "service", name: "missing.service", user: true },
        { type: "shell", shell: "zsh" },
        { type: "dotfiles", repo: missing, method: "clone", directory: "~/new" },
        { type: "dotfiles", repo: REPO, method: "bare", directory: "~/other" },
        { type: "dotfiles", repo: REPO, method: "clone", directory: "~/file" },
        { type: "dotfiles", repo: REPO, method: "chezmoi" },
        { type: "command", run: "exit 9", name: "Fail" },
        { type: "command", run: "true", name: "Work" },
      ],
      { shell },
    );
    expect(result.status).toBe(1);
    expect(result.report).toEqual([
      "failed setup nobody-made-this group this machine has no such group",
      `failed setup video group could not add ${USER} to it`,
      "failed setup missing.service service systemd could not start it",
      "failed setup missing.service service systemd could not start it",
      `failed setup zsh as login shell could not change it for ${USER}`,
      `failed setup dotfiles could not clone ${missing}`,
      `failed setup dotfiles ${machine.home}/other already exists and is not a copy of this repository`,
      `failed setup dotfiles ${machine.home}/file already exists and is not a copy of this repository`,
      "failed setup dotfiles chezmoi is not installed",
      "failed setup Fail the command failed",
      "installed setup Work",
    ]);
    expect(result.stdout).toMatch(/Failed: +10\n +- nobody-made-this group \(setup\): this machine has no such group\n/);

    rmSync(join(machine.bin, "systemctl"));
    rmSync(join(machine.bin, "zsh"));
    const bare = await run(machine, [{ type: "service", name: "x" }, { type: "shell", shell: "zsh" }], { shell });
    expect(bare.report).toEqual(["failed setup x service this system does not use systemd", "failed setup zsh as login shell zsh is not installed"]);
  });

  it("checks a bare repository out over the home folder without replacing files", async () => {
    const machine = computer({ distro: "debian" });
    publish(machine, { ".zshrc": "from the repository", ".config/app/settings": "x" });
    writeFileSync(join(machine.home, ".zshrc"), "mine");
    const steps: StepInput[] = [{ type: "dotfiles", repo: REPO, method: "bare" }];
    const reason = "failed setup dotfiles if files in your home are in the way, move them and run this again";
    const first = await run(machine, steps, { shell });
    expect(first.report).toEqual([reason]);
    expect(first.stdout + first.stderr).toContain(".zshrc");
    expect(readFileSync(join(machine.home, ".zshrc"), "utf8")).toBe("mine");
    // The repository is there now, but nothing was checked out: that is not "already there".
    expect((await run(machine, steps, { shell })).report).toEqual([reason]);

    rmSync(join(machine.home, ".zshrc"));
    expect((await run(machine, steps, { shell })).report).toEqual(["installed setup dotfiles"]);
    expect(readFileSync(join(machine.home, ".zshrc"), "utf8")).toBe("from the repository");
    // Later edits are yours.
    writeFileSync(join(machine.home, ".zshrc"), "edited");
    expect((await run(machine, steps, { shell })).report).toEqual(["present setup dotfiles"]);
    expect(readFileSync(join(machine.home, ".zshrc"), "utf8")).toBe("edited");
  });

  it("links with stow again after an update, and names what is in the way", async () => {
    const machine = computer({ distro: "debian" });
    const commit = publish(machine, { "zsh/.zshrc": "1", "two words/.other": "2", "-n/.option": "3" });
    writeFileSync(join(machine.home, ".zshrc"), "mine");
    const steps: StepInput[] = [{ type: "dotfiles", repo: REPO }];
    const blocked = await run(machine, steps, { shell });
    expect(blocked.status).toBe(1);
    expect(blocked.report).toEqual(["failed setup dotfiles stow could not link them; if files are in the way, move them and run this again"]);
    expect(blocked.stdout + blocked.stderr).toContain("existing target is neither a link nor a directory: .zshrc");
    rmSync(join(machine.home, ".zshrc"));
    commit({ "vim/.vimrc": "new" });
    expect((await run(machine, steps, { shell })).status).toBe(0);
    expect(["zsh/.zshrc", "two words/.other", "vim/.vimrc"].map((path) => readlinkSync(join(machine.home, path.replace(/.*\//, ""))))).toEqual(
      ["zsh/.zshrc", "two words/.other", "vim/.vimrc"].map((path) => join(machine.home, ".dotfiles", path)),
    );
    expect(existsSync(join(machine.home, ".option"))).toBe(false);

    const chosen = await run(machine, [{ type: "dotfiles", repo: REPO, packages: ["vim"] }], { shell });
    expect(chosen.calls).toEqual([`stow --dir ${machine.home}/.dotfiles --target ${machine.home} --restow vim`]);
  });

  it("says when a repository has nothing to link", async () => {
    const machine = computer({ distro: "debian" });
    publish(machine, { ".zshrc": "not in a folder" });
    const result = await run(machine, [{ type: "dotfiles", repo: REPO }], { shell });
    expect(result.report).toEqual(["failed setup dotfiles the repository has no folders to link"]);
    expect(result.calls).toEqual([]);
  });

  it("goes on with the copy it has when a repository cannot be updated", async () => {
    const machine = computer({ distro: "debian" });
    publish(machine, { "zsh/.zshrc": "1" });
    const steps: StepInput[] = [{ type: "dotfiles", repo: REPO, method: "clone" }];
    await run(machine, steps, { shell });
    rmSync(join(machine.folder, "remote.git"), { recursive: true });
    const result = await run(machine, steps, { shell });
    expect(result.report).toEqual(["present setup dotfiles"]);
    expect(result.stderr).toContain("Using it as it is.");
  });

  it.each(["clone", "bare"] as const)("changes to another branch when the setup does (%s)", async (method) => {
    const machine = computer({ distro: "debian" });
    publish(machine, { "file.txt": "shared" });
    const folder = join(machine.home, ".dotfiles");
    const files = method === "bare" ? machine.home : folder;
    const on = (branch?: string): StepInput[] => [{ type: "dotfiles", repo: REPO, method, directory: "~/.dotfiles", ...(branch ? { branch } : {}) }];
    expect((await run(machine, on(), { shell })).report).toEqual(["installed setup dotfiles"]);
    expect(existsSync(join(files, "laptop"))).toBe(false);

    // The other branch deletes nothing here, so an edit of yours that it does not touch stays.
    const changed = await run(machine, on("laptop"), { shell });
    expect(changed.report, changed.stdout + changed.stderr).toEqual(["installed setup dotfiles"]);
    expect(readFileSync(join(files, "laptop"), "utf8")).toBe("only here");
    expect((await run(machine, on("laptop"), { shell })).report).toEqual(["present setup dotfiles"]);

    writeFileSync(join(files, "laptop"), "mine");
    const refused = await run(machine, on("main"), { shell });
    expect(refused.status).toBe(1);
    expect(refused.report).toEqual([
      method === "bare"
        ? "failed setup dotfiles if files in your home are in the way, move them and run this again"
        : `failed setup dotfiles ${folder} is on the branch laptop and could not change to main; commit your own changes there first`,
    ]);
    expect(readFileSync(join(files, "laptop"), "utf8")).toBe("mine");
  });

  it("does not take chezmoi's word for it, and minds whose dotfiles it has", async () => {
    const machine = computer({ distro: "debian" });
    publish(machine, { dot_zshrc: "1" });
    const on = (branch?: string, repo = REPO): StepInput[] => [{ type: "dotfiles", repo, method: "chezmoi", ...(branch ? { branch } : {}) }];
    // Cancelling one of its questions ends it with 0 and nothing applied.
    machine.write("../cancelled");
    expect((await run(machine, on(), { shell })).report).toEqual(["failed setup dotfiles chezmoi ended, but some files differ from the repository; see which with: chezmoi status"]);
    rmSync(join(machine.folder, "cancelled"));
    expect((await run(machine, on(), { shell })).report).toEqual(["present setup dotfiles"]);
    // Another way to write the same address.
    expect((await run(machine, on(undefined, REPO.replace(/\.git$/, "/")), { shell })).report).toEqual(["present setup dotfiles"]);

    expect((await run(machine, on("laptop"), { shell })).report).toEqual(["installed setup dotfiles"]);
    expect(readFileSync(join(machine.home, ".local/share/chezmoi/laptop"), "utf8")).toBe("only here");
    const other = await run(machine, on(undefined, "git@example.com:somebody/else.git"), { shell });
    expect(other.report).toEqual([`failed setup dotfiles chezmoi already manages another repository, ${REPO}`]);
    expect(other.calls).toEqual(["chezmoi source-path"]);
  });

  it("runs your commands as they are written, and checks with the same rights", async () => {
    const machine = computer({ distro: "debian" });
    machine.command("sudo", '[ "$1" = -n ] && shift\nnote "sudo $*"\nexec "$@"');
    const text = `printf '%s\\n' "it's \\"$HOME\\"" \`printf %s a\\\\\\\\b\` 'two  spaces' >"$HOME/out"`;
    const result = await run(
      machine,
      [
        { type: "command", run: text },
        { type: "command", run: "echo root", root: true, unless: "test -e /nowhere" },
        { type: "command", run: "echo never", root: true, unless: "read -r line || true" },
        { type: "command", run: "echo never", unless: "true" },
        { type: "command", run: "echo always", unless: "false" },
      ],
      { shell },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(machine.home, "out"), "utf8")).toBe(`it's "${machine.home}"\na\\b\ntwo  spaces\n`);
    expect(result.report).toEqual([`installed setup ${text}`, "installed setup echo root", "present setup echo never", "present setup echo never", "installed setup echo always"]);
    expect(result.calls.filter((call) => call !== "sudo true")).toEqual(["sudo sh -c test -e /nowhere", "sudo sh -c echo root", "sudo sh -c read -r line || true"]);
  });
});

describe("resolveStep", () => {
  const parse = (step: StepInput): Step => {
    const parsed = createProfile({ steps: [step] }).steps[0];
    if (!parsed) throw new Error("The step did not survive");
    return parsed;
  };
  const resolve = (step: StepInput, distro: DistroId = "debian") => resolveStep(parse(step), distro);

  it("has a title for every step, and a reason exactly when it cannot run", () => {
    for (const distro of DISTRO_IDS) {
      for (const input of everyStep) {
        const step = resolve(input, distro);
        expect(step.title).not.toMatch(/undefined|\[object|^$/);
        expect(step.reason !== undefined).toBe(step.status === "unavailable");
      }
    }
  });

  it.each<[StepInput, string]>([
    [{ type: "group", name: "docker" }, "Add you to the docker group"],
    [{ type: "service", name: "example.service" }, "Start example.service now and at boot"],
    [{ type: "service", name: "example-db" }, "Start Example DB now and at boot"],
    [{ type: "shell", shell: "zsh" }, "Make zsh your login shell"],
    [{ type: "dotfiles", repo: "git@github.com:you/dotfiles.git" }, "Link dotfiles from github.com/you/dotfiles"],
    [{ type: "dotfiles", repo: "https://github.com/you/dotfiles.git", method: "bare" }, "Check out dotfiles from github.com/you/dotfiles"],
    [{ type: "dotfiles", repo: "ssh://git@example.com:2222/you/x", method: "chezmoi" }, "Apply dotfiles from example.com:2222/you/x"],
    [{ type: "dotfiles", repo: "https://example.com/you/x", method: "clone" }, "Clone example.com/you/x"],
    [{ type: "command", run: "echo hi" }, "echo hi"],
    [{ type: "command", run: "echo hi", name: "Say hi" }, "Say hi"],
  ])("calls %j %s", (step, title) => expect(resolve(step).title).toBe(title));

  it("warns about what gives away the machine", () => {
    expect(resolve({ type: "group", name: "docker" }).notices).toEqual(["Members of docker can become root without a password"]);
    expect(resolve({ type: "group", name: "video" }).notices).toEqual([]);
    expect(resolve({ type: "dotfiles", repo: REPO }).notices).toHaveLength(1);
    expect(resolve({ type: "dotfiles", repo: REPO, method: "clone" }).notices).toEqual([]);
    expect(resolve({ type: "command", run: "true", root: true }).notices).toEqual(["Your own command, run as root"]);
    expect(resolve({ type: "command", run: "true" }).notices).toEqual([]);
  });

  it("knows what OpenRC cannot do", () => {
    expect(resolve({ type: "service", name: "example", user: true }, "alpine").reason).toBe("Alpine has no services that belong to a user");
    for (const unit of ["a.socket", "a.timer", "a.path"]) {
      expect(resolve({ type: "service", name: unit }, "alpine").reason).toBe("Alpine uses OpenRC, which only has plain services");
      expect(resolve({ type: "service", name: unit }, "arch").status).toBe("ready");
    }
  });

  it("offers a known service exactly where it has a unit", () => {
    expect(resolve({ type: "service", name: "example-db" }, "opensuse").reason).toBe("Example DB has no service in the openSUSE packages");
    for (const service of SERVICES) {
      for (const distro of DISTRO_IDS) {
        const step = resolve({ type: "service", name: service.id }, distro);
        const possible = service.units[distro] !== undefined && !(distro === "alpine" && service.scope === "user");
        expect(step.status, `${service.id} on ${DISTROS[distro].name}`).toBe(possible ? "ready" : "unavailable");
      }
    }
  });

  it("runs them by type, and as written within a type", () => {
    const { steps } = createProfile({ steps: [...everyStep].reverse() });
    for (const distro of DISTRO_IDS) {
      const resolved = resolveSteps(steps, distro);
      expect(resolved).toHaveLength(steps.length);
      expect(resolved.map(({ step }) => STEP_TYPES.indexOf(step.type))).toEqual(resolved.map(({ step }) => STEP_TYPES.indexOf(step.type)).sort((a, b) => a - b));
      for (const type of STEP_TYPES) {
        expect(resolved.filter(({ step }) => step.type === type).map(({ step }) => step)).toEqual(steps.filter((step) => step.type === type));
      }
    }
  });
});
