import { EXTRA_REPOS, VENDOR_REPOS, type SourceType } from "./catalog";
import { DISTROS, type Distro } from "./distros";
import type { Plan, PlanItem, Resolution } from "./resolver";
import { DEFAULT_DOTFILES_DIRECTORY, type Step } from "./schema";
import { findService, serviceUnit } from "./services";
import type { Action, PlanStep } from "./steps";

/**
 * The plan in the order the script carries it out. The script is generated from
 * the same stages (see script/generate.ts), so what an interface shows here is
 * what runs. A test compares `actions` with the script's own dry run.
 */
export type StageId = "machine" | "repositories" | SourceType | "setup";

export interface StageTask {
  id: string;
  title: string;
  /** Keys of the plan items or steps this task serves. */
  items: readonly string[];
  /** What it runs on a machine that has nothing of this yet. */
  actions: readonly Action[];
  /** When the task is skipped, such as "Only if curl is missing". */
  condition?: string;
}

export interface PlanStage {
  id: StageId;
  title: string;
  tasks: StageTask[];
}

/** A task plus the lines of shell that carry it out. */
export interface ScriptTask extends StageTask {
  calls: readonly string[];
}
export interface ScriptStage extends Omit<PlanStage, "tasks"> {
  tasks: ScriptTask[];
}

type ReadyItem = PlanItem & { resolution: Resolution };
type PlanDraft = Pick<Plan, "distro" | "aurHelper" | "items" | "steps" | "prerequisites">;

export const isReady = (item: PlanItem): item is ReadyItem => item.resolution !== null;
export const unique = (values: readonly string[]): string[] => [...new Set(values)];

// ---- Shell text

/** Single-quotes a value for the shell. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Bare when it is obviously safe, quoted otherwise. */
export function shellWord(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  // Escaped rather than single-quoted, so it reads as a deliberate literal $.
  if (/[$`]/.test(value)) return `"${value.replace(/["$`\\]/g, "\\$&")}"`;
  return shellQuote(value);
}

/** Quotes a path, expanding a leading `~/` to $HOME at run time. */
function shellPath(value: string): string {
  return value.startsWith("~/") ? `"$HOME/${value.slice(2)}"` : shellWord(value);
}

const call = (name: string, ...args: string[]) => [name, ...args].join(" \\\n    ");
const callInline = (name: string, ...args: string[]) => [name, ...args].join(" ");
const callWithList = (name: string, values: readonly string[]) => call(name, ...values.map(shellWord));

// ---- The same commands as the runtime, for reading

/** Stands for a value only the machine knows. The script fills it in, so it is shown without quotes. */
class Placeholder {
  constructor(readonly text: string) {}
}
type Word = string | Placeholder;
const HOME = new Placeholder("$HOME");
const USER = new Placeholder("$USER");
const homePath = (value: string, before = ""): Word => (value.startsWith("~/") ? new Placeholder(`${before}$HOME${value.slice(1)}`) : before + value);

/** The same rule as `quote_args` in the runtime. */
export const quoteForDisplay = (word: Word): string =>
  word instanceof Placeholder ? word.text : /^[A-Za-z0-9_@%+=:,./-]+$/.test(word) ? word : shellQuote(word);
const run = (...words: Word[]): Action => ({ type: "run", command: words.map(quoteForDisplay).join(" ") });
const asRoot = (...words: Word[]): Action => run("sudo", ...words);

const INSTALL: Record<Distro["manager"], readonly string[]> = {
  apt: ["env", "DEBIAN_FRONTEND=noninteractive", "NEEDRESTART_MODE=a", "apt-get", "-o", "DPkg::Lock::Timeout=300", "-o", "APT::Cmd::Pattern-Only=true", "-o", "Dpkg::Options::=--force-confold", "install", "-y"],
  pacman: ["pacman", "-S", "--needed", "--noconfirm"],
  dnf: ["dnf", "install", "-y"],
  zypper: ["zypper", "--non-interactive", "install", "--auto-agree-with-licenses"],
  apk: ["apk", "add"],
};
const REFRESH: Record<Distro["manager"], readonly string[]> = {
  apt: ["apt-get", "-o", "DPkg::Lock::Timeout=300", "update"],
  pacman: ["pacman", "-Syu", "--noconfirm"],
  dnf: ["dnf", "makecache", "-y"],
  zypper: ["zypper", "--non-interactive", "--gpg-auto-import-keys", "refresh"],
  apk: ["apk", "update"],
};

const ENABLE_COMMUNITY = ["sed", "-i", "s|^\\([^#].*\\)/main/*$|&\\n\\1/community|", "/etc/apk/repositories"];

/** Commands that are there before anything is installed. */
const BASE_COMMANDS: ReadonlySet<string> = new Set(["awk", "tar", "bash", "usermod"]);
const MISSING_ON_ALPINE: ReadonlySet<string> = new Set(["bash", "usermod"]);

const REFRESH_TITLES: Partial<Record<Distro["manager"], string>> = {
  pacman: "Refresh package lists and upgrade the system",
  apk: "Enable the community repository and refresh package lists",
};

/** Installs the package of a command, unless something earlier in the plan brings it. */
type Ensure = (command: string, ...packages: string[]) => Action[];

/** Every prerequisite, repository and package becomes a task, in script order. */
export function buildStages(plan: PlanDraft): ScriptStage[] {
  const distro = DISTROS[plan.distro];
  const { manager } = distro;
  const ready = plan.items.filter(isReady);
  const from = (type: SourceType) => ready.filter((item) => item.resolution.source === type);
  const packagesOf = (items: readonly ReadyItem[]) => unique(items.flatMap((item) => item.resolution.packages));
  const keys = (items: readonly { key: string }[]) => items.map((item) => item.key);
  const needs = (id: string) => plan.prerequisites.find((entry) => entry.id === id);
  const refresh = [...(manager === "apk" ? [asRoot(...ENABLE_COMMUNITY)] : []), asRoot(...REFRESH[manager])];
  // Tasks are built in the order they run, so this is what the plan has asked for up to that point.
  const requested = new Set<string>();
  const install = (...packages: string[]) => {
    for (const name of packages) requested.add(name);
    return asRoot(...INSTALL[manager], ...packages);
  };
  let refreshed = ready.length > 0;
  const ensure: Ensure = (command, ...packages) => {
    const present = BASE_COMMANDS.has(command) && !(plan.distro === "alpine" && MISSING_ON_ALPINE.has(command));
    if (present || requested.has(packages[0] ?? command)) return [];
    const first = refreshed ? [] : refresh;
    refreshed = true;
    return [...first, install(...(packages.length > 0 ? packages : [command]))];
  };

  const stages: ScriptStage[] = [
    {
      id: "machine",
      title: "Check this machine",
      tasks: [
        {
          id: "check",
          title: "Distro, root access and network",
          items: [],
          actions: [],
          calls: ["check_distro", "check_privileges", ...accountCheck(plan), "check_network"],
        },
      ],
    },
  ];
  const add = (id: StageId, title: string, tasks: ScriptTask[]) => {
    if (tasks.length > 0) stages.push({ id, title, tasks });
  };

  // ---- Repositories

  const vendorItems = from("vendor");
  const scripts = from("script");
  const vendorRepos = unique(vendorItems.flatMap((item) => item.resolution.vendorRepo ?? []));
  const usesCurl = scripts.length > 0 || (vendorRepos.length > 0 && manager === "apt");
  const repositories: ScriptTask[] = [];
  if (ready.length > 0) {
    const multilib = needs("multilib");
    if (multilib) {
      repositories.push({
        id: "multilib",
        title: `Enable ${EXTRA_REPOS.multilib.name}`,
        condition: "Only if it is off",
        items: multilib.requiredBy,
        actions: [
          asRoot("cp", "/etc/pacman.conf", "/etc/pacman.conf.bootstack-backup"),
          asRoot("sed", "-i", "/^#\\[multilib\\]$/,/^#Include/ s/^#//", "/etc/pacman.conf"),
        ],
        calls: ["enable_multilib"],
      });
    }
    repositories.push({
      id: "refresh",
      title: REFRESH_TITLES[manager] ?? "Refresh package lists",
      items: [],
      actions: refresh,
      calls: ["refresh_packages"],
    });
    const epel = needs("epel");
    if (epel) {
      repositories.push({
        id: "epel",
        title: `Enable ${EXTRA_REPOS.epel.name}`,
        condition: "Only if it is off",
        items: epel.requiredBy,
        actions: [
          asRoot("dnf", "install", "-y", "epel-release"),
          asRoot("dnf", "install", "-y", "dnf-plugins-core"),
          asRoot("/usr/bin/crb", "enable"),
        ],
        calls: ["enable_epel"],
      });
    }
    const rpmfusion = needs("rpmfusion");
    if (rpmfusion) {
      const release = (kind: string) => `https://mirrors.rpmfusion.org/${kind}/fedora/rpmfusion-${kind}-release-VERSION.noarch.rpm`;
      repositories.push({
        id: "rpmfusion",
        title: `Enable ${EXTRA_REPOS.rpmfusion.name}`,
        condition: "Only if it is off",
        items: rpmfusion.requiredBy,
        actions: [asRoot("dnf", "install", "-y", release("free"), release("nonfree"))],
        calls: ["enable_rpmfusion"],
      });
    }
    if (usesCurl) {
      repositories.push({
        id: "curl",
        title: "Install curl for the downloads",
        condition: "Only if it is missing",
        items: keys([...(manager === "apt" ? vendorItems : []), ...scripts]),
        actions: ensure("curl", "curl", "ca-certificates"),
        calls: ['need_command curl curl ca-certificates || record failed prerequisite curl "could not install it"'],
      });
    }
    for (const id of vendorRepos) repositories.push(vendorTask(id, plan, vendorItems));
    if (vendorRepos.length > 0) {
      repositories.push({
        id: "refresh-vendor",
        title: "Read the new repositories",
        items: keys(vendorItems),
        actions: [asRoot(...REFRESH[manager])],
        calls: ["refresh_packages"],
      });
    }
  }
  add("repositories", "Prepare the repositories", repositories);

  // ---- Packages

  const group = (type: "native" | "vendor", id: string, label: string): ScriptTask[] => {
    const items = from(type);
    const packages = packagesOf(items);
    return packages.length > 0
      ? [{ id, title: "Install in one transaction", items: keys(items), actions: [install(...packages)], calls: [callWithList(`native_install ${label}`, packages)] }]
      : [];
  };
  add("native", `Install ${distro.shortName} packages`, group("native", "native", manager));
  add("vendor", "Install vendor packages", group("vendor", "vendor", "vendor"));

  const flatpaks = from("flatpak");
  if (flatpaks.length > 0) {
    add("flatpak", "Install from Flathub", [
      {
        id: "flathub",
        title: "Set up Flatpak and Flathub",
        items: keys(flatpaks),
        actions: [
          ...ensure("flatpak"),
          asRoot("flatpak", "remote-add", "--system", "--if-not-exists", "flathub", "https://dl.flathub.org/repo/flathub.flatpakrepo"),
          asRoot("flatpak", "remote-modify", "--system", "--enable", "flathub"),
        ],
        calls: ["setup_flatpak"],
      },
      {
        id: "flatpak",
        title: "Install the apps",
        items: keys(flatpaks),
        actions: packagesOf(flatpaks).map((id) => asRoot("flatpak", "install", "--system", "--noninteractive", "-y", "flathub", id)),
        calls: [callWithList("flatpak_install", packagesOf(flatpaks))],
      },
    ]);
  }

  const aur = from("aur");
  const snaps = from("snap");
  const helper = plan.aurHelper === "paru" ? "paru" : "yay";
  const helperTask = (): ScriptTask => ({
    id: "aur-helper",
    title: `Build ${helper}`,
    condition: "Only if you have neither yay nor paru",
    items: needs("aur-helper")?.requiredBy ?? [],
    actions: [
      install("base-devel", "git"),
      run("git", "clone", "--depth", "1", `https://aur.archlinux.org/${helper}-bin.git`),
      run("makepkg", "-si", "--noconfirm"),
    ],
    calls: ["setup_aur_helper"],
  });
  const aurInstall = (name: string) => run(helper, "-S", "--needed", name);
  if (aur.length > 0) {
    add("aur", "Build AUR packages", [
      helperTask(),
      {
        id: "aur",
        title: "Build and install",
        items: keys(aur),
        actions: packagesOf(aur).map(aurInstall),
        calls: [callWithList("aur_install", packagesOf(aur))],
      },
    ]);
  }

  if (snaps.length > 0) {
    const fromAur = distro.snap.supported && distro.snap.via === "aur";
    add("snap", "Install from the Snap Store", [
      ...(fromAur && aur.length === 0 ? [helperTask()] : []),
      {
        id: "snapd",
        title: "Set up snapd",
        items: keys(snaps),
        actions: [
          ...(fromAur ? [aurInstall("snapd")] : ensure("snap", "snapd")),
          asRoot("systemctl", "enable", "--now", "snapd.socket"),
          // The packages of Debian and Ubuntu create it themselves.
          ...(manager === "apt" ? [] : [asRoot("ln", "-s", "/var/lib/snapd/snap", "/snap")]),
          asRoot("snap", "wait", "system", "seed.loaded"),
        ],
        calls: ["setup_snapd"],
      },
      ...snaps.flatMap((item) =>
        item.resolution.packages.map((name) => {
          const flags = item.resolution.classic ? ["--classic"] : [];
          return {
            id: `snap:${name}`,
            title: `Install ${item.name}`,
            items: [item.key],
            actions: [asRoot("snap", "install", name, ...flags)],
            calls: [callInline("snap_install", shellWord(name), ...flags)],
          };
        }),
      ),
    ]);
  }

  add(
    "script",
    "Run official scripts",
    scripts.flatMap((item) => {
      const { installer } = item.resolution;
      if (!installer) return [];
      const args = installer.args ?? [];
      const needed = installer.requires ?? [];
      return {
        id: `script:${item.id}`,
        title: `Install ${item.name}`,
        ...installsFirst(needed),
        items: [item.key],
        actions: [
          ...needed.flatMap((command) => ensure(command, command === "awk" ? "gawk" : command)),
          run("curl", "-fsSL", "--retry", "3", installer.url, "-o", `${item.id}.sh`),
          run(installer.shell, `${item.id}.sh`, ...args.map((arg) => homePath(arg))),
        ],
        calls: [
          call(
            `script_install ${shellWord(item.id)}`,
            shellWord(installer.url),
            `${installer.shell} ${shellPath(installer.creates)} ${shellQuote(needed.join(" "))}`,
            ...(args.length > 0 ? [args.map(shellPath).join(" ")] : []),
          ),
        ],
      };
    }),
  );

  add("setup", "Finish the setup", plan.steps.filter((step) => step.status === "ready").map((step) => stepTask(step, distro, ensure)));
  return stages;
}

/** Things that would end up in root's account when someone starts the script with sudo. */
function accountCheck(plan: PlanDraft): string[] {
  const packages = plan.prerequisites.some(({ id }) => id === "aur-helper") || plan.items.some(({ resolution }) => resolution?.installer?.creates.startsWith("~/"));
  if (packages) return ["check_account packages"];
  const own = plan.steps.some(
    ({ step, status }) => status === "ready" && (step.type === "dotfiles" || (step.type === "service" && isUserService(step)) || (step.type === "command" && !step.root)),
  );
  return own ? ["check_account setup"] : [];
}

const isUserService = (step: { name: string; user?: boolean | undefined }) => step.user ?? findService(step.name)?.scope === "user";

/** Where a signing key waits before root installs it. The script gets a folder of its own for it. */
const KEY_FILE = "/tmp/bootstack.XXXXXX/key";

function vendorTask(id: string, plan: PlanDraft, vendorItems: readonly ReadyItem[]): ScriptTask {
  const repo = VENDOR_REPOS.get(id);
  if (!repo) throw new Error(`Unknown vendor repository "${id}"`);
  const items = vendorItems.filter((item) => item.resolution.vendorRepo === id);
  const packages = unique(items.flatMap((item) => item.resolution.packages));
  const task = { id: `vendor:${id}`, title: `Add the ${repo.name} repository`, items: items.map((item) => item.key) };
  const common = [shellQuote(packages.join(" ")), shellQuote(repo.name)];
  if (plan.distro === "debian" || plan.distro === "ubuntu") {
    const apt = repo.apt?.[plan.distro];
    if (!apt) throw new Error(`${id} has no APT repository for ${plan.distro}`);
    const extension = apt.armored ? "asc" : "gpg";
    const keyring = `/etc/apt/keyrings/${apt.file}.${extension}`;
    const byCodename = apt.suite === "{codename}";
    return {
      ...task,
      actions: [
        run("curl", "-fsSL", "--retry", "3", apt.keyUrl, "-o", KEY_FILE),
        asRoot("install", "-D", "-m", "0644", KEY_FILE, keyring),
        {
          type: "write",
          path: `/etc/apt/sources.list.d/${apt.file}.list`,
          content: `deb [arch=amd64 signed-by=${keyring}] ${apt.uri} ${byCodename ? "CODENAME" : apt.suite}${apt.components ? ` ${apt.components}` : ""}`,
        },
      ],
      calls: [
        call(
          "add_apt_repo",
          ...common,
          shellWord(apt.file),
          shellWord(apt.keyUrl),
          extension,
          shellWord(apt.uri),
          byCodename ? "''" : shellWord(apt.suite),
          ...(apt.components ? [shellWord(apt.components)] : []),
        ),
      ],
    };
  }
  const rpm = plan.distro === "fedora" || plan.distro === "rhel" || plan.distro === "opensuse" ? repo.rpm?.[plan.distro] : undefined;
  if (!rpm) throw new Error(`${id} has no RPM repository for ${plan.distro}`);
  return {
    ...task,
    actions: [
      asRoot("rpm", "--import", rpm.keyUrl),
      {
        type: "write",
        path: `${rpmRepoFolder(plan.distro)}/${rpm.file}.repo`,
        content: `[${rpm.file}]\nname=${repo.name}\nbaseurl=${rpm.baseUrl}\nenabled=1\ngpgcheck=1\ngpgkey=${rpm.keyUrl}`,
      },
    ],
    calls: [call("add_rpm_repo", ...common, shellWord(rpm.file), shellWord(rpm.baseUrl), shellWord(rpm.keyUrl))],
  };
}

export const rpmRepoFolder = (distro: Plan["distro"]) => (distro === "opensuse" ? "/etc/zypp/repos.d" : "/etc/yum.repos.d");

/** Named in the plan because fresh machines rarely have them. */
const installsFirst = (commands: readonly string[]) => (commands.length > 0 ? { condition: `Installs ${commands.join(" and ")} first if missing` } : {});

function stepTask({ key, title, step }: PlanStep, distro: Distro, ensure: Ensure): ScriptTask {
  const task = { id: key, title, items: [key] };
  switch (step.type) {
    case "group": {
      const tools = ensure("usermod", "shadow");
      return {
        ...task,
        ...installsFirst(tools.length > 0 ? ["usermod"] : []),
        actions: [...tools, asRoot("usermod", "-aG", step.name, USER)],
        calls: [callInline("join_group", shellWord(step.name))],
      };
    }
    case "service": {
      const known = findService(step.name);
      const unit = serviceUnit(step, distro.id);
      const user = isUserService(step);
      const init = known?.init?.[distro.id];
      const start = user
        ? [run("systemctl", "--user", "enable", "--now", unit)]
        : distro.id === "alpine"
          ? [asRoot("rc-update", "add", unit, "default"), asRoot("rc-service", unit, "start")]
          : [asRoot("systemctl", "enable", "--now", unit)];
      return {
        ...task,
        actions: [...(init ? [asRoot(...init.command)] : []), ...start],
        calls: [
          ...(init ? [callInline("init_service", shellWord(unit), shellWord(init.done), ...init.command.map(shellWord))] : []),
          callInline("enable_service", shellWord(unit), user ? "user" : "system"),
        ],
      };
    }
    case "shell": {
      const tools = ensure("usermod", "shadow");
      const file = `${distro.id === "alpine" && (step.shell === "zsh" || step.shell === "bash") ? "/bin" : "/usr/bin"}/${step.shell}`;
      return {
        ...task,
        ...installsFirst(tools.length > 0 ? ["usermod"] : []),
        actions: [...tools, asRoot("usermod", "-s", file, USER)],
        calls: [callInline("login_shell", step.shell, file)],
      };
    }
    case "dotfiles": {
      const branchFlags = step.branch ? ["--branch", step.branch] : [];
      const base = [shellQuote(step.repo), shellQuote(step.branch ?? "")];
      if (step.method === "chezmoi") {
        return { ...task, actions: [run("chezmoi", "init", "--apply", ...branchFlags, step.repo)], calls: [callInline("dotfiles_chezmoi", ...base)] };
      }
      const folder = step.directory ?? DEFAULT_DOTFILES_DIRECTORY;
      const git = ensure("git");
      const stow = step.method === "stow" ? ensure("stow") : [];
      const packages = step.packages?.length ? step.packages : ["every folder in the repository"];
      const after: Record<"stow" | "bare" | "clone", Action[]> = {
        clone: [],
        stow: [...stow, run("stow", "--dir", homePath(folder), "--target", HOME, "--restow", ...packages)],
        bare: [
          run("git", homePath(folder, "--git-dir="), new Placeholder("--work-tree=$HOME"), "checkout", ...(step.branch ? [step.branch] : [])),
          run("git", homePath(folder, "--git-dir="), "config", "status.showUntrackedFiles", "no"),
        ],
      };
      return {
        ...task,
        ...installsFirst([...(git.length > 0 ? ["git"] : []), ...(stow.length > 0 ? ["stow"] : [])]),
        actions: [
          ...git,
          run("git", "clone", ...(step.method === "bare" ? ["--bare"] : []), ...branchFlags, step.repo, homePath(folder)),
          ...after[step.method],
        ],
        calls: [callInline(`dotfiles_${step.method}`, ...base, shellPath(folder), ...(step.packages ?? []).map(shellWord))],
      };
    }
    case "command":
      return {
        ...task,
        ...(step.unless ? { condition: `Skipped when this succeeds: ${step.unless}` } : {}),
        actions: [step.root ? asRoot("sh", "-c", step.run) : run("sh", "-c", step.run)],
        calls: [describeCommand(step), callInline("own_command", step.root ? "root" : "user")],
      };
  }
}

/**
 * Commands stay as they were written, so whoever reads the script sees what they
 * know. The labels also keep any of the lines from ending the text early.
 */
function describeCommand(step: Extract<Step, { type: "command" }>): string {
  return [
    "read_step <<'STEP'",
    ...(step.name && step.name !== step.run ? [`name:   ${step.name}`] : []),
    `run:    ${step.run}`,
    ...(step.unless ? [`unless: ${step.unless}`] : []),
    "STEP",
  ].join("\n");
}

/** Stages without the shell lines behind them, for interfaces and JSON. */
export function planStages(plan: PlanDraft): PlanStage[] {
  return buildStages(plan).map((stage) => ({ ...stage, tasks: stage.tasks.map(({ calls: _calls, ...task }) => task) }));
}
