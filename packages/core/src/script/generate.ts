import { sourceName, SOURCE_TYPES, type SourceType } from "../catalog";
import { DISTRO_LIST, DISTROS, type DistroId } from "../distros";
import type { Plan, PlanItem, Resolution } from "../resolver";
import type { StepType } from "../schema";
import { findService, serviceOf } from "../services";
import { buildStages, isReady, quoteForDisplay, rpmRepoFolder, shellQuote, unique } from "../stages";
import { pruneFunctions } from "./prune";
import { RUNTIME, type RuntimeSection } from "./runtime.generated";

export const GENERATOR_VERSION = "1.0.0";

/** Reached before installing, to tell "offline" apart from "package missing". */
const NETWORK_URLS: Record<DistroId, string> = {
  debian: "https://deb.debian.org",
  ubuntu: "http://archive.ubuntu.com",
  arch: "https://geo.mirror.pkgbuild.com",
  fedora: "https://mirrors.fedoraproject.org",
  rhel: "https://dl.fedoraproject.org",
  opensuse: "https://download.opensuse.org",
  alpine: "https://dl-cdn.alpinelinux.org",
};

/** Free text inside a comment: it must never be able to start a new line. */
function commentText(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
}

/** Fits names into lines of a readable width, however many there are. */
function wrapWords(words: readonly string[], width: number): string[] {
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

function describeItem(item: PlanItem & { resolution: Resolution }): string {
  const names = item.resolution.packages.join(" ");
  return item.kind === "custom" || names === item.id ? names : `${item.name} (${names})`;
}

function distroFamilyFunction(): string {
  const cases = DISTRO_LIST.map(
    (distro) => `    ${[distro.id, ...distro.derivatives].join(" | ")}) printf '${distro.id}' ;;`,
  );
  return `# Maps an os-release ID to the distro family whose packages it uses.
distro_family() {
  case $1 in
${cases.join("\n")}
  esac
}`;
}

export function scriptFilename(plan: Pick<Plan, "distro">): string {
  return `bootstack-${plan.distro}.sh`;
}

/** Apps that start games, which then see only what the sandbox of the app has. */
const LAUNCHERS: ReadonlySet<string> = new Set(["steam", "lutris", "heroic", "bottles"]);
const listNames = (names: readonly string[]) => [names.slice(0, -1).join(", "), ...names.slice(-1)].filter(Boolean).join(" and ");

/** Manual steps that are left for the user once everything ran. */
export function nextSteps(plan: Plan): { name: string; text: string }[] {
  const steps = plan.steps.map(({ step }) => step);
  const started = new Set(steps.flatMap((step) => (step.type === "service" ? [findService(step.name)?.app ?? step.name] : [])));
  const groups = new Set(steps.flatMap((step) => (step.type === "group" ? [step.name] : [])));
  const alpine = plan.distro === "alpine";
  const items = plan.items.filter(isReady);
  // An app in a sandbox does not see an overlay from the system.
  const sandboxed = items.filter(({ id, resolution }) => LAUNCHERS.has(id) && resolution.source === "flatpak");
  return items.flatMap((item) => {
    const texts = [item.note];
    const { source } = item.resolution;
    const service = item.kind === "app" && (source === "native" || source === "vendor") ? serviceOf(item.id) : undefined;
    const unit = service?.units[plan.distro];
    if (service && unit && !service.automatic.includes(plan.distro) && !started.has(item.id)) {
      const init = service.init?.[plan.distro]?.command;
      if (init) texts.push(`Before its first start: sudo ${init.map(quoteForDisplay).join(" ")}`);
      const systemctl = service.scope === "user" ? "systemctl --user" : "sudo systemctl";
      texts.push(`Start it with: ${alpine ? `sudo rc-update add ${unit} default && sudo rc-service ${unit} start` : `${systemctl} enable --now ${unit}`}`);
    }
    if (service?.group && unit && !groups.has(service.group)) {
      const join = alpine ? `sudo addgroup $USER ${service.group}` : `sudo usermod -aG ${service.group} $USER`;
      texts.push(`To use it without sudo: ${join}, then log in again. Members of the group can become root`);
    }
    if (source === "native" && (item.id === "zsh" || item.id === "fish") && !steps.some((step) => step.type === "shell")) {
      const change = alpine ? "sudo apk add shadow && sudo usermod -s" : "chsh -s";
      texts.push(`Make it your login shell with: ${change} "$(command -v ${item.id})"${alpine ? " $USER" : ""}`);
    }
    if (item.id === "mangohud" && source === "native" && sandboxed.length > 0) {
      texts.push(`Games started by ${listNames(sandboxed.map(({ name }) => name))} need the copy from Flathub: flatpak install flathub org.freedesktop.Platform.VulkanLayer.MangoHud. It asks for a version: 'flatpak info' shows the one each app runs on`);
      if (sandboxed.some(({ id }) => id === "steam")) texts.push("Turn it on for Steam from Flathub with: flatpak override --user --env=MANGOHUD=1 com.valvesoftware.Steam");
    }
    return texts.flatMap((text) => (text ? [{ name: item.name, text }] : []));
  });
}

/** Runtime sections a stage or step depends on. */
function requiredSections(plan: Plan): RuntimeSection[] {
  const { manager } = DISTROS[plan.distro];
  const has = (type: SourceType) => plan.counts[type] > 0;
  const needs = (id: string) => plan.prerequisites.some((entry) => entry.id === id);
  const steps = new Set(plan.steps.filter((step) => step.status === "ready").map(({ step }) => step.type));
  const dotfiles = plan.steps.flatMap(({ step, status }) => (step.type === "dotfiles" && status === "ready" ? step.method : []));
  const initializes = plan.steps.some(({ step }) => step.type === "service" && findService(step.name)?.init?.[plan.distro]);
  const anyStep = (...types: StepType[]) => types.some((type) => steps.has(type));
  // Steps that bring the tools they need, such as git and stow.
  const equips = anyStep("group", "shell") || dotfiles.some((method) => method !== "chezmoi");

  const wanted: [boolean, ...RuntimeSection[]][] = [
    [true, "base"],
    [has("vendor") || steps.has("shell"), "write-file"],
    [plan.items.some(isReady) || equips, manager, "native"],
    [has("script") || has("flatpak") || has("snap") || (has("vendor") && manager === "apt") || equips, "need-command"],
    [true, "account"],
    [has("script") || needs("aur-helper") || (has("vendor") && manager === "apt"), "work-dir"],
    [needs("epel"), "epel"],
    [needs("rpmfusion"), "rpmfusion"],
    [needs("multilib"), "multilib"],
    [has("vendor"), "vendor", manager === "apt" ? "apt-repo" : "rpm-repo"],
    [has("flatpak"), "flatpak"],
    [needs("aur-helper"), "aur"],
    [has("snap"), "snap"],
    [has("script"), "script"],
    [steps.has("group"), "group"],
    [steps.has("service"), plan.distro === "alpine" ? "openrc" : "systemd"],
    [initializes, "service-init"],
    [steps.has("shell"), "shell"],
    [steps.has("dotfiles"), "dotfiles"],
    [dotfiles.includes("clone"), "dotfiles-clone"],
    [dotfiles.includes("stow"), "dotfiles-stow"],
    [dotfiles.includes("bare"), "dotfiles-bare"],
    [dotfiles.includes("chezmoi"), "dotfiles-chezmoi"],
    [steps.has("command"), "command"],
  ];
  return wanted.flatMap(([needed, ...sections]) => (needed ? sections : []));
}

/**
 * Writes the install script for a plan. The output depends only on the plan:
 * no dates and no machine details, so two people generating the same setup can
 * compare the files byte by byte.
 */
export function generateScript(plan: Plan): string {
  const distro = DISTROS[plan.distro];
  const ready = plan.items.filter(isReady);
  const steps = plan.steps.filter((step) => step.status === "ready");
  const unavailable = [
    ...plan.items.flatMap((item) => (item.status === "unavailable" ? [{ name: item.name, reason: item.reason.text }] : [])),
    ...plan.steps.flatMap((step) => (step.status === "unavailable" ? [{ name: step.title, reason: step.reason ?? "" }] : [])),
  ];
  const bySource = (type: SourceType) => ready.filter((item) => item.resolution.source === type);

  // ---- Header

  const filename = scriptFilename(plan);
  const nothing = ready.length === 0 && steps.length === 0;
  const header = [
    "#!/bin/sh",
    "#",
    `# BootStack setup: ${commentText(plan.profileName)}`,
    `# Target: ${distro.name} (${distro.manager}), also ${distro.derivativesLabel}`,
    "#",
    `# Preview:  sh ${filename} --dry-run`,
    `# Install:  sh ${filename}`,
    "#",
    `# Generated by BootStack ${GENERATOR_VERSION} (https://github.com/lilrau/bootstack).`,
    "# Safe to run more than once: anything already installed is skipped.",
    ...(nothing ? [] : ["# What this setup does starts at main(), near the end. What comes before are the tools it uses."]),
  ];
  for (const type of SOURCE_TYPES) {
    const items = bySource(type);
    if (items.length === 0) continue;
    header.push("#", `# ${sourceName(type, distro.id)}:`);
    header.push(...items.map((item) => `#   - ${commentText(describeItem(item))}`));
  }
  if (steps.length > 0) header.push("#", "# After the packages:", ...steps.map((step) => `#   - ${commentText(step.title)}`));
  if (unavailable.length > 0) {
    header.push("#", "# Not installed by this script:");
    header.push(...unavailable.map((item) => `#   - ${commentText(item.name)}: ${commentText(item.reason)}`));
  }

  if (nothing) {
    const messages = [
      "This setup has nothing to install.",
      ...unavailable.map((item) => `  ${commentText(item.name)}: ${commentText(item.reason)}`),
    ];
    return [
      header.join("\n"),
      "",
      `cat <<'MESSAGE'\n${messages.join("\n")}\nMESSAGE`,
      `exit ${unavailable.length > 0 ? 1 : 0}`,
      "",
    ].join("\n");
  }

  // ---- What the confirmation screen lists

  const names = (type: SourceType) => wrapWords(unique(bySource(type).flatMap((item) => item.resolution.packages)), 64);
  const packageOverview: [string, readonly string[]][] = [
    [distro.manager, names("native")],
    ["vendor", names("vendor")],
    ["flathub", names("flatpak")],
    ["aur", names("aur")],
    ["snap", names("snap")],
    ["installers", names("script")],
  ];
  // Commands are listed as they are, whatever the setup calls them.
  const stepText = ({ step, title }: Plan["steps"][number]) => {
    if (step.type === "command") return `${step.root ? "(root) " : ""}${step.run}`;
    return step.type === "dotfiles" && step.method === "chezmoi" ? `${title}, and run the scripts in it` : title;
  };
  const stepOverview = steps.map((step): [string, readonly string[]] => ["then", [commentText(stepText(step))]]);
  const overviewLines = (overview: readonly [string, readonly string[]][]) =>
    overview.flatMap(([label, texts]) => texts.map((text, index) => `    ${(index === 0 ? label : "").padEnd(11)}${text}`));

  // ---- main()

  const stages = buildStages(plan);
  const setupStages = stages.filter((stage) => stage.id === "setup").length;
  const sections = requiredSections(plan);
  const settings = [
    `TARGET='${distro.id}'`,
    `TARGET_NAME=${shellQuote(distro.name)}`,
    `TARGET_MIN_VERSION='${distro.minVersion ?? ""}'`,
    `TARGET_OLD_CODENAMES='${distro.oldCodenames?.join(" ") ?? ""}'`,
    `NETWORK_URL='${NETWORK_URLS[distro.id]}'`,
    `UNAVAILABLE_COUNT=${unavailable.length}`,
    `UNAVAILABLE=${shellQuote(unavailable.map((item) => commentText(item.name)).join(", "))}`,
    `STAGES=${stages.length}`,
    `SETUP_STAGES=${setupStages}`,
    "PACKAGES_ONLY=0",
  ];
  if (sections.includes("apt-repo")) settings.push(`TARGET_CODENAME='${distro.codename ?? ""}'`);
  if (sections.includes("rpm-repo")) settings.push(`RPM_REPO_DIR='${rpmRepoFolder(plan.distro)}'`);
  if (sections.includes("aur")) settings.push(`AUR_PREFERENCE='${plan.aurHelper === "paru" ? "paru yay" : "yay paru"}'`);
  if (sections.includes("snap")) {
    settings.push(`SNAPD_SOURCE='${distro.snap.supported && distro.snap.via === "aur" ? "aur" : "native"}'`);
  }

  const lines: string[] = ['  parse_args "$@"', "  start_log"];
  for (const stage of stages) {
    const indent = stage.id === "setup" ? "    " : "  ";
    lines.push("");
    if (stage.id === "setup") lines.push('  if [ "$PACKAGES_ONLY" -eq 0 ]; then');
    lines.push(`${indent}stage ${stage.id === "machine" || stage.id === "repositories" ? "setup" : stage.id} "${stage.title}"`);
    // Continuation lines of a call keep their own indent.
    for (const task of stage.tasks) for (const text of task.calls) lines.push(`${indent}${text}`);
    if (stage.id === "setup") lines.push("  fi");
    if (stage.id === "machine") {
      lines.push("", "  cat <<'PLAN'", "", ...overviewLines(packageOverview), "PLAN");
      if (stepOverview.length > 0) lines.push(`  if [ "$PACKAGES_ONLY" -eq 0 ]; then`, "    cat <<'PLAN'", ...overviewLines(stepOverview), "PLAN", "  fi");
      lines.push("  confirm", "  start_privileges");
    }
  }
  const notes = nextSteps(plan);
  if (notes.length > 0) {
    lines.push("", "  finish", "  print_notes <<'NOTES'", ...notes.map((note) => `${note.name}: ${commentText(note.text)}`), "NOTES");
  } else lines.push("", "  finish");

  const main = `# Everything runs from main, so an interrupted download never runs half a script.
main() {
${lines.join("\n")}
  # The script's exit status: 0 when nothing failed, 1 otherwise.
  [ "$N_FAILED" -eq 0 ]
}

main "$@"`;

  const parts = [
    header.join("\n"),
    `set -u\n\n${settings.join("\n")}`,
    distroFamilyFunction(),
    pruneFunctions(sections.map((name) => RUNTIME[name]).join("\n\n"), main),
    main,
  ];
  return `${parts.join("\n\n")}\n`;
}
