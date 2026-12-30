import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addApp,
  analyze,
  applyFix,
  CATALOG,
  createPlan,
  createProfile,
  DISTRO_IDS,
  getApp,
  hasApp,
  parseProfile,
  putStep,
  removeStack,
  serializeProfile,
  SERVICES,
  STACKS,
  type DistroId,
  type Fix,
  type Insight,
  type Profile,
  type ProfileInput,
  type ServiceInfo,
  type Step,
} from "../src";
import { CONFLICTS, type Conflict } from "../src/catalog/conflicts";
import { deepFreeze, randomProfiles } from "./random";

const insightsFor = (profile: Profile, distro: DistroId = profile.distro): Insight[] => analyze(profile, createPlan(profile, distro));
const insights = (distro: DistroId, setup: Partial<Omit<ProfileInput, "version" | "distro">>) => insightsFor(createProfile({ distro, ...setup }));
const find = (list: readonly Insight[], id: string): Insight => {
  const insight = list.find((entry) => entry.id === id);
  if (!insight) throw new Error(`no ${id} among ${list.map((entry) => entry.id).join(", ") || "nothing"}`);
  return insight;
};
const idsOf = (list: readonly Insight[]) => list.map((entry) => entry.id);
const labels = (insight: Insight) => insight.fixes.map((fix) => fix.label);
/** The setup after choosing the fix with this label. */
function fix(profile: Profile, id: string, label: string): Profile {
  const chosen = find(insightsFor(profile), id).fixes.find((entry) => entry.label === label);
  if (!chosen) throw new Error(`${id} has no fix "${label}"`);
  return applyFix(profile, chosen);
}

const everywhere = (unit: string): ServiceInfo["units"] => Object.fromEntries(DISTRO_IDS.map((distro) => [distro, unit]));

/** Stands in for the real tables, so the rules are tested whatever those contain. */
const TEST_SERVICES: ServiceInfo[] = [
  { id: "docker", name: "Docker", app: "docker", scope: "system", units: everywhere("docker"), automatic: ["debian", "ubuntu"], group: "docker" },
  { id: "sshd", name: "SSH server", app: "openssh-server", scope: "system", units: { ...everywhere("sshd"), debian: "ssh", ubuntu: "ssh" }, automatic: ["debian", "ubuntu"] },
  { id: "syncthing", name: "Syncthing", app: "syncthing", scope: "user", units: { ...everywhere("syncthing.service"), alpine: "syncthing" }, automatic: [] },
  { id: "libvirt", name: "libvirt", app: "virt-manager", scope: "system", units: everywhere("libvirtd"), automatic: [], group: "libvirt" },
  { id: "tlp", name: "TLP", app: "tlp", scope: "system", units: { arch: "tlp" }, automatic: [] },
];
const TEST_CONFLICTS: Conflict[] = [
  { a: "docker", b: "podman", distros: ["fedora", "rhel", "arch"], why: "Both want the docker command" },
  { a: "virt-manager", b: "gnome-boxes", distros: DISTRO_IDS, why: "Both manage the same machines" },
  { a: "docker", b: "ufw", distros: ["debian"], title: "Docker opens ports that UFW does not block", why: "Containers go around it", mild: true },
];

/** The tables are read when an insight is computed, so replacing their content is enough. */
function useTestTables() {
  const services = SERVICES as ServiceInfo[];
  const conflicts = CONFLICTS as Conflict[];
  const real = { services: [...services], conflicts: [...conflicts] };
  beforeAll(() => {
    services.splice(0, services.length, ...TEST_SERVICES);
    conflicts.splice(0, conflicts.length, ...TEST_CONFLICTS);
  });
  afterAll(() => {
    services.splice(0, services.length, ...real.services);
    conflicts.splice(0, conflicts.length, ...real.conflicts);
  });
}

describe("rules", () => {
  useTestTables();

  describe("apps that do not go together", () => {
    const both = { apps: [{ id: "docker" }, { id: "podman" }] };

    it("only on the distros where they clash, and only as packages of the system", () => {
      expect(idsOf(insights("fedora", both))).toContain("conflict:docker:podman");
      expect(idsOf(insights("debian", both))).not.toContain("conflict:docker:podman");
      expect(idsOf(insights("fedora", { apps: [{ id: "docker" }] }))).not.toContain("conflict:docker:podman");
      expect(idsOf(insights("arch", { apps: [{ id: "virt-manager" }, { id: "gnome-boxes", source: "flatpak" }] }))).toEqual(["service:virt-manager"]);
    });

    it("sees a package typed by hand too, and removes every copy", () => {
      const profile = createProfile({ distro: "fedora", apps: [{ id: "docker" }], custom: [{ manager: "dnf", name: "podman" }, { manager: "native", name: "moby-engine" }] });
      expect(find(insightsFor(profile), "conflict:docker:podman").items).toEqual(["app:docker", "custom:native:moby-engine", "custom:dnf:podman"]);
      expect(fix(profile, "conflict:docker:podman", "Keep Docker Engine")).toMatchObject({ apps: [{ id: "docker" }], custom: [{ name: "moby-engine" }] });
      expect(fix(profile, "conflict:docker:podman", "Keep Podman")).toMatchObject({ apps: [], custom: [{ name: "podman" }] });
    });

    it("suggests no way out where both work, only what to know", () => {
      const [insight] = insights("debian", { apps: [{ id: "docker" }, { id: "ufw" }], steps: [{ type: "group", name: "docker" }] });
      expect(insight).toMatchObject({ id: "conflict:docker:ufw", kind: "improve", title: "Docker opens ports that UFW does not block", fixes: [] });
    });

    it("takes the steps of the app that goes along with it", () => {
      const steps: Step[] = [{ type: "group", name: "docker" }, { type: "service", name: "docker" }, { type: "group", name: "wheel" }];
      const next = fix(createProfile({ distro: "fedora", ...both, steps }), "conflict:docker:podman", "Keep Podman");
      expect(next.steps).toEqual([{ type: "group", name: "wheel" }]);
      expect(insightsFor(next).filter((insight) => insight.kind === "conflict")).toEqual([]);
    });
  });

  describe("services that stay off", () => {
    it("offers to start a service where the distro does not", () => {
      const insight = find(insights("arch", { apps: [{ id: "docker" }] }), "service:docker");
      expect(insight).toMatchObject({ kind: "finish", title: "Docker Engine is installed but not started" });
      expect(insight.why).toBe("Arch Linux leaves its service off until you enable it, and only root can use it. Members of docker can become root without a password");
      expect(labels(insight)).toEqual(["Start it and give me access", "Only start it"]);
      const next = fix(createProfile({ distro: "arch", apps: [{ id: "docker" }] }), "service:docker", "Start it and give me access");
      expect(next.steps).toEqual([{ type: "group", name: "docker" }, { type: "service", name: "docker" }]);
      expect(insightsFor(next)).toEqual([]);
    });

    it("counts several services in one card, and leaves the groups for later", () => {
      const profile = createProfile({ distro: "arch", apps: [{ id: "docker" }, { id: "openssh-server" }, { id: "syncthing" }] });
      const [insight, ...others] = insightsFor(profile);
      expect(others).toEqual([]);
      expect(insight).toMatchObject({
        id: "service:docker+openssh-server+syncthing",
        kind: "finish",
        title: "3 services are installed but not started",
        items: ["app:docker", "app:openssh-server", "app:syncthing"],
      });
      expect(insight?.why).toMatch(/^Arch Linux leaves them off until you enable them: Docker Engine, .+, Syncthing$/);
      expect(insight?.fixes).toHaveLength(4);
      const started = applyFix(profile, insight?.fixes[0] as Fix);
      expect(started.steps.map((step) => step.type)).toEqual(["service", "service", "service"]);
      expect(idsOf(insightsFor(started))).toEqual(["group:docker"]);
      expect(idsOf(insightsFor(applyFix(profile, insight?.fixes[3] as Fix)))).toEqual(["service:docker+openssh-server"]);
    });

    it("only mentions the group where the package starts the service", () => {
      const insight = find(insights("debian", { apps: [{ id: "docker" }] }), "group:docker");
      expect(insight).toMatchObject({ title: "Docker Engine needs root until you join its group", why: "Members of docker can become root without a password" });
      expect(insights("debian", { apps: [{ id: "openssh-server" }] })).toEqual([]);
      expect(insights("debian", { apps: [{ id: "docker" }], steps: [{ type: "group", name: "docker" }] })).toEqual([]);
    });

    it.each<[DistroId, Step]>([
      ["arch", { type: "service", name: "ssh" }],
      ["arch", { type: "service", name: "sshd" }],
      ["arch", { type: "service", name: "sshd.service" }],
    ])("knows on %s that %j already starts it", (distro, step) => {
      expect(insights(distro, { apps: [{ id: "openssh-server" }], steps: [step] })).toEqual([]);
    });

    it("counts a step for a service of the user, written with or without `user`", () => {
      expect(find(insights("arch", { apps: [{ id: "syncthing" }] }), "service:syncthing").fixes[0]?.actions).toEqual([{ type: "put-step", step: { type: "service", name: "syncthing", user: true } }]);
      expect(insights("arch", { apps: [{ id: "syncthing" }], steps: [{ type: "service", name: "syncthing" }] })).toEqual([]);
      expect(insights("arch", { apps: [{ id: "syncthing" }], steps: [{ type: "service", name: "syncthing", user: true }] })).toEqual([]);
    });

    it("does not propose what the distro cannot do", () => {
      // Alpine has no services of a user, Fedora no unit for TLP in the table, and Flathub brings no service.
      expect(insights("alpine", { apps: [{ id: "syncthing" }] })).toEqual([]);
      expect(idsOf(insights("fedora", { apps: [{ id: "tlp" }] }))).toEqual(["preinstalled:tlp"]);
      expect(insights("fedora", { apps: [{ id: "virt-manager", source: "flatpak" }] })).toEqual([]);
    });
  });

  describe("steps without their app", () => {
    it("offers to add it, or to drop everything that depends on it", () => {
      const steps: Step[] = [{ type: "service", name: "docker" }, { type: "group", name: "docker" }];
      const profile = createProfile({ distro: "arch", steps });
      expect(insightsFor(profile)).toMatchObject([
        { id: "orphan:docker", kind: "conflict", title: "Nothing installs Docker Engine, but a step starts it", items: ["group:docker", "service:docker"] },
      ]);
      expect(insightsFor(fix(profile, "orphan:docker", "Add Docker Engine"))).toEqual([]);
      expect(fix(profile, "orphan:docker", "Drop the steps").steps).toEqual([]);
      expect(find(insights("arch", { steps: [{ type: "group", name: "docker" }] }), "orphan:docker").title).toBe("Nothing installs Docker Engine, but a step adds you to its group");
    });

    it("is happy with the package typed by hand", () => {
      const custom = [{ manager: "apt" as const, name: "docker.io" }];
      expect(idsOf(insights("debian", { custom, steps: [{ type: "service", name: "docker" }] }))).toEqual(["known:custom:apt:docker.io"]);
    });

    it("leaves unknown services and groups alone", () => {
      expect(insights("arch", { steps: [{ type: "service", name: "my-own" }, { type: "group", name: "wheel" }] })).toEqual([]);
    });

    it("says nothing about a step that cannot run here anyway", () => {
      expect(insights("alpine", { steps: [{ type: "service", name: "syncthing", user: true }] })).toEqual([]);
      expect(insights("fedora", { steps: [{ type: "service", name: "tlp" }] })).toEqual([]);
    });

    it("notices an app from a sandbox, which has no service", () => {
      const profile = createProfile({ distro: "fedora", apps: [{ id: "virt-manager", source: "flatpak" }], steps: [{ type: "service", name: "libvirt" }] });
      const insight = find(insightsFor(profile), "orphan:virt-manager");
      expect(insight.title).toBe("Virtual Machine Manager from Flathub brings no service to start");
      expect(labels(insight)).toEqual(["Use the Fedora repositories", "Drop the step"]);
      expect(idsOf(insightsFor(fix(profile, "orphan:virt-manager", "Use the Fedora repositories")))).toEqual(["group:virt-manager"]);
    });

    it("does not offer an app that would start another conflict", () => {
      const insight = find(insights("fedora", { apps: [{ id: "podman" }], steps: [{ type: "service", name: "docker" }] }), "orphan:docker");
      expect(labels(insight)).toEqual(["Drop the step"]);
      // Nothing on RHEL has a Syncthing package.
      expect(labels(find(insights("rhel", { steps: [{ type: "service", name: "syncthing" }] }), "orphan:syncthing"))).toEqual(["Drop the step"]);
    });
  });

  describe("login shell", () => {
    it("asks once a shell is installed, unless there is a choice to make", () => {
      const insight = find(insights("fedora", { apps: [{ id: "fish" }] }), "shell:fish");
      expect(insight).toMatchObject({ kind: "finish", items: ["app:fish"] });
      expect(labels(insight)).toEqual(["Make fish my login shell"]);
      expect(insights("fedora", { apps: [{ id: "fish" }, { id: "zsh" }] })).toEqual([]);
      expect(insights("fedora", { apps: [{ id: "fish" }], steps: [{ type: "shell", shell: "bash" }] })).toEqual([]);
    });

    it("warns when nothing installs the shell of the step", () => {
      const profile = createProfile({ distro: "arch", steps: [{ type: "shell", shell: "nu" }] });
      expect(labels(find(insightsFor(profile), "shell-missing:nu"))).toEqual(["Add Nushell", "Drop the step"]);
      expect(insightsFor(fix(profile, "shell-missing:nu", "Add Nushell"))).toEqual([]);
      expect(labels(find(insights("debian", { steps: [{ type: "shell", shell: "nu" }] }), "shell-missing:nu"))).toEqual(["Drop the step"]);
      expect(insights("arch", { steps: [{ type: "shell", shell: "bash" }] })).toEqual([]);
      expect(idsOf(insights("arch", { custom: [{ manager: "native", name: "zsh" }], steps: [{ type: "shell", shell: "zsh" }] }))).toEqual(["known:custom:native:zsh"]);
    });
  });

  it("dotfiles that need chezmoi", () => {
    const steps: ProfileInput["steps"] = [{ type: "dotfiles", repo: "https://github.com/you/dotfiles", method: "chezmoi" }];
    const profile = createProfile({ distro: "arch", steps });
    expect(labels(find(insightsFor(profile), "dotfiles:chezmoi"))).toEqual(["Add chezmoi", "Drop the step"]);
    expect(insightsFor(fix(profile, "dotfiles:chezmoi", "Add chezmoi"))).toEqual([]);
    expect(insights("arch", { steps: [{ type: "dotfiles", repo: "https://github.com/you/dotfiles", method: "stow" }] })).toEqual([]);
  });

  describe("packages the catalog knows", () => {
    it("offers the catalog app, from the same source as before", () => {
      const profile = createProfile({ distro: "debian", custom: [{ manager: "apt", name: "fd-find" }, { manager: "flatpak", name: "org.videolan.VLC" }, { manager: "apt", name: "cowsay" }] });
      expect(idsOf(insightsFor(profile))).toEqual(["known:custom:apt:fd-find", "known:custom:flatpak:org.videolan.VLC"]);
      expect(find(insightsFor(profile), "known:custom:apt:fd-find")).toMatchObject({ kind: "improve", title: "fd-find is fd in the catalog" });
      const next = fix(fix(profile, "known:custom:apt:fd-find", "Use fd"), "known:custom:flatpak:org.videolan.VLC", "Use VLC");
      expect(next).toMatchObject({ apps: [{ id: "fd" }, { id: "vlc", source: "flatpak" }], custom: [{ name: "cowsay" }] });
      const packages = (setup: Profile) => createPlan(setup).items.map((item) => `${item.resolution?.source} ${item.resolution?.packages.join(" ")}`).sort();
      expect(packages(next)).toEqual(packages(profile));
    });

    it("does not carry a known drawback over", () => {
      const profile = createProfile({ distro: "ubuntu", custom: [{ manager: "apt", name: "firefox" }] });
      expect(fix(profile, "known:custom:apt:firefox", "Use Firefox").apps).toEqual([{ id: "firefox" }]);
    });

    it("removes the second copy of an app that is there already", () => {
      const profile = createProfile({ distro: "debian", stacks: ["base"], custom: [{ manager: "native", name: "git" }] });
      const insight = find(insightsFor(profile), "known:custom:native:git");
      expect(insight).toMatchObject({ title: "git is in your setup twice", why: "This package already comes with Git", items: ["custom:native:git", "app:git"] });
      expect(fix(profile, insight.id, "Remove the duplicate")).toEqual({ ...profile, custom: [] });
    });

    it("translates a package of another distro", () => {
      const profile = createProfile({ distro: "arch", custom: [{ manager: "apt", name: "fd-find" }] });
      expect(insightsFor(profile)).toMatchObject([
        { id: "known:custom:apt:fd-find", why: "This is an apt package, and Arch Linux uses pacman. As fd it can be installed", fixes: [{ label: "Use fd" }] },
      ]);
      expect(insightsFor(fix(profile, "known:custom:apt:fd-find", "Use fd"))).toEqual([]);
      expect(idsOf(insights("debian", { custom: [{ manager: "aur", name: "google-chrome" }] }))).toEqual(["known:custom:aur:google-chrome"]);
    });

    it("offers to try the names of another distro, without promising anything", () => {
      const custom: ProfileInput["custom"] = [{ manager: "pacman", name: "cowsay" }, { manager: "native", name: "sl" }, { manager: "aur", name: "some-tool" }, { manager: "apt", name: "libfoo-dev" }];
      const profile = createProfile({ distro: "fedora", custom });
      expect(insightsFor(profile)).toEqual([
        {
          id: "foreign-names",
          kind: "improve",
          title: "2 packages were added for another distro",
          why: "Names from Debian, Ubuntu or Arch, which may differ on Fedora. The script reports those that dnf cannot find",
          items: ["custom:pacman:cowsay", "custom:apt:libfoo-dev"],
          fixes: [{ label: "Try the same names with dnf", actions: expect.any(Array) }],
        },
      ]);
      const next = fix(profile, "foreign-names", "Try the same names with dnf");
      expect(next.custom).toEqual([{ manager: "native", name: "sl" }, { manager: "aur", name: "some-tool" }, { manager: "dnf", name: "cowsay" }, { manager: "dnf", name: "libfoo-dev" }]);
      expect(insightsFor(next)).toEqual([]);
      // On the distro they were written for, there is nothing to say.
      expect(insights("arch", { custom: [{ manager: "pacman", name: "cowsay" }] })).toEqual([]);
      expect(insights("alpine", { custom: [{ manager: "pacman", name: "cowsay" }] })).toMatchObject([{ title: "cowsay was added for another distro", fixes: [{ label: "Try the same name with apk" }] }]);
    });

    it("notices a name that is not in the distro's own repositories", () => {
      expect(find(insights("arch", { custom: [{ manager: "pacman", name: "google-chrome" }] }), "known:custom:pacman:google-chrome").why).toContain("in the AUR");
      const vendor = createProfile({ distro: "debian", custom: [{ manager: "apt", name: "docker-ce" }] });
      expect(find(insightsFor(vendor), "known:custom:apt:docker-ce").why).toContain("vendor repository");
      expect(fix(vendor, "known:custom:apt:docker-ce", "Use Docker Engine").apps).toEqual([{ id: "docker", source: "vendor" }]);
    });
  });

  describe("sources", () => {
    it("explains the drawback of a pinned source", () => {
      const profile = createProfile({ distro: "arch", apps: [{ id: "vscode", source: "flatpak" }] });
      const insight = find(insightsFor(profile), "caveat:vscode");
      expect(insight.title).toBe("Visual Studio Code works better from the AUR");
      expect(insight.why).toMatch(/^Sandboxed: /);
      expect(fix(profile, "caveat:vscode", "Use the AUR").apps).toEqual([{ id: "vscode" }]);
      // On Alpine there is nothing better, and without a pin there is nothing to say.
      expect(insights("alpine", { apps: [{ id: "vscode", source: "flatpak" }] })).toEqual([]);
      expect(insights("alpine", { apps: [{ id: "vscode" }] })).toEqual([]);
    });

    it("questions snapd for a single app that comes from elsewhere too", () => {
      const pinned = createProfile({ distro: "fedora", apps: [{ id: "vlc", source: "snap" }, { id: "git" }] });
      expect(find(insightsFor(pinned), "snap:vlc")).toMatchObject({
        title: "snapd is set up only for VLC",
        why: "The Fedora repositories have it too, and that saves a background service and a second update system",
      });
      expect(insights("fedora", { apps: [{ id: "vlc", source: "snap" }, { id: "gimp", source: "snap" }] })).toEqual([]);
    });

    it("questions a whole package system for one app", () => {
      const insight = find(insights("arch", { apps: [{ id: "bruno" }, { id: "vscode" }] }), "lone:flatpak:bruno");
      expect(insight).toMatchObject({ kind: "improve", title: "Flathub is set up only for Bruno", why: "The AUR has it too, and your setup uses it anyway" });
      expect(labels(insight)).toEqual(["Use the AUR"]);
      // Nothing else uses the AUR, there are two of them, or somebody chose it.
      expect(insights("arch", { apps: [{ id: "bruno" }, { id: "git" }] })).toEqual([]);
      // Fedora has Yazi only as a snap, which is no reason to move Obsidian away from Flathub.
      expect(insights("fedora", { apps: [{ id: "yazi" }, { id: "obsidian" }] })).toEqual([]);
      expect(insights("arch", { apps: [{ id: "bruno" }, { id: "spotify" }, { id: "vscode" }] })).toEqual([]);
      expect(insights("arch", { apps: [{ id: "bruno", source: "flatpak" }, { id: "vscode" }] })).toEqual([]);
    });

    it("does not send an app back to what the resolver went around", () => {
      // Ubuntu's firefox package only installs the snap, so the Snap Store is no improvement.
      const found = insights("ubuntu", { apps: [{ id: "firefox" }, { id: "btop", source: "snap" }, { id: "yazi", source: "snap" }] });
      expect(idsOf(found)).not.toContain("lone:flatpak:firefox");
    });

    it("respects an order that somebody changed", () => {
      expect(insights("arch", { apps: [{ id: "vlc" }, { id: "git" }], preferences: { sources: ["flatpak", "native"] } })).toEqual([]);
      expect(insights("arch", { apps: [{ id: "bruno" }, { id: "vscode", source: "aur" }], preferences: { sources: ["native", "flatpak"] } })).toEqual([]);
    });
  });
});

/** Everything that must hold for any setup on any distro. */
function expectGood(profile: Profile, distro: DistroId) {
  const found = insightsFor(profile, distro);
  const where = `${distro}: ${JSON.stringify(profile)}`;
  expect(new Set(idsOf(found)).size, where).toBe(found.length);
  expect(insightsFor(profile, distro)).toEqual(found);
  const target = { ...profile, distro };
  const plan = createPlan(target);
  const keys = new Set([...plan.items, ...plan.steps].map((entry) => entry.key));
  for (const insight of found) {
    // Only advice about apps that work may come without a way out.
    if (insight.kind !== "improve") expect(insight.fixes.length, insight.id).toBeGreaterThan(0);
    // The logo on a button is the one of the app its label names.
    for (const { app, label } of insight.fixes) if (app) expect(label.toLowerCase(), insight.id).toContain(getApp(app)?.name.toLowerCase());
    for (const key of insight.items) expect(keys, insight.id).toContain(key);
    for (const text of [insight.title, insight.why, ...labels(insight)]) {
      expect(text, insight.id).toMatch(/^\S.*[^.\s!]$/);
      expect(text, insight.id).not.toMatch(/undefined|\[object|null|\. ?\.|\s{2}|!/);
      expect(text.length, text).toBeLessThan(260);
    }
    // Package names keep their case; sentences and labels start like sentences.
    for (const label of labels(insight)) expect(label).toMatch(/^[A-Z]/);
    expect(insight.why).toMatch(/^(?:[A-Z]|openSUSE )/);
    for (const [index, choice] of insight.fixes.entries()) {
      const next = applyFix(target, choice);
      expect(parseProfile(serializeProfile(next)).ok, insight.id).toBe(true);
      const after = insightsFor(next);
      expect(idsOf(after), `${insight.id} after "${choice.label}" on ${where}`).not.toContain(insight.id);
      if (index > 0) continue;
      const before = new Set(idsOf(found));
      expect(idsOf(after.filter((entry) => entry.kind === "conflict" && !before.has(entry.id))), `${insight.id} after "${choice.label}" on ${where}`).toEqual([]);
    }
  }
}

/** Mixes in what the rules look at, which random setups rarely combine. */
const busy = (profile: Profile, index: number): Profile => {
  let next = profile;
  for (const id of ["docker", "podman", "virt-manager", "gnome-boxes"].filter((_, bit) => (index >> bit) % 2 === 1)) next = addApp(next, id);
  if (index % 3 === 0) next = putStep(next, { type: "service", name: "docker" });
  if (index % 5 === 0) next = putStep(next, { type: "group", name: "libvirt" });
  return deepFreeze(next);
};

describe("any setup", () => {
  describe("with full tables", () => {
    useTestTables();
    it("gets fixes that work, everywhere", () => {
      randomProfiles(80, 3).map(busy).forEach((profile) => DISTRO_IDS.forEach((distro) => expectGood(profile, distro)));
    });
  });

  it("gets fixes that work with the real tables", () => {
    randomProfiles(40, 4).map(busy).forEach((profile) => DISTRO_IDS.forEach((distro) => expectGood(profile, distro)));
  });
});

describe("what a distro comes with", () => {
  it("is named before the install fails on it, with a way out", () => {
    const [insight, ...others] = insights("fedora", { apps: [{ id: "tlp" }, { id: "git" }], steps: [{ type: "service", name: "tlp" }] });
    expect(others).toEqual([]);
    expect(insight).toMatchObject({ id: "preinstalled:tlp", kind: "conflict", items: ["app:tlp"] });
    expect(insight?.why).toContain("sudo dnf remove tuned tuned-ppd");
    const fixed = applyFix(createProfile({ distro: "fedora", apps: [{ id: "tlp" }, { id: "git" }], steps: [{ type: "service", name: "tlp" }] }), insight?.fixes[0] ?? { label: "", actions: [] });
    expect(fixed).toMatchObject({ apps: [{ id: "git" }], steps: [] });
    expect(insights("debian", { apps: [{ id: "tlp" }] })).toEqual([]);
  });

  it("is the only word about an app that may not install at all", () => {
    for (const distro of ["fedora", "opensuse"] as const) {
      expect(insights(distro, { apps: [{ id: "tlp" }] })).toMatchObject([{ id: "preinstalled:tlp", kind: "conflict", maybe: true }]);
    }
  });
});

describe("the real tables", () => {
  it("know each other", () => {
    expect(new Set(SERVICES.map((service) => service.id)).size).toBe(SERVICES.length);
    for (const service of SERVICES) {
      expect(CATALOG.some((app) => app.id === service.app), service.id).toBe(true);
      for (const distro of service.automatic) expect(service.units[distro], `${service.id} on ${distro}`).toBeDefined();
      expect(parseProfile(JSON.stringify({ version: 1, distro: "arch", steps: [{ type: "service", name: service.id }] })).ok).toBe(true);
    }
    for (const { a, b, distros, why } of CONFLICTS) {
      expect(a).not.toBe(b);
      for (const id of [a, b]) expect(CATALOG.some((app) => app.id === id), id).toBe(true);
      expect(distros.length).toBeGreaterThan(0);
      expect(why).toMatch(/^[A-Z].*[^.]$/);
    }
  });

  it("never make a stack conflict with itself", () => {
    for (const stack of STACKS) {
      for (const distro of DISTRO_IDS) {
        expect(insights(distro, { stacks: [stack.id] }).filter((insight) => insight.kind === "conflict"), `${stack.id} on ${distro}`).toEqual([]);
      }
    }
  });
});

describe("a stack as it comes", () => {
  /**
   * Advice about a setup nobody touched yet. Everything here has to earn its
   * place: an expert who sees it on a fresh stack should agree.
   */
  it("only gets advice about finishing the job, and rarely about sources", () => {
    const improvements = STACKS.flatMap((stack) =>
      DISTRO_IDS.flatMap((distro) => insights(distro, { stacks: [stack.id] }).flatMap((insight) => (insight.kind === "improve" ? [`${stack.id} on ${distro}: ${insight.id}`] : []))),
    );
    expect(improvements).toEqual(["full-stack on arch: lone:flatpak:bruno"]);
  });

  it("is quiet once its advice was followed", () => {
    for (const stack of STACKS) {
      for (const distro of DISTRO_IDS) {
        let profile = createProfile({ distro, stacks: [stack.id] });
        for (let round = 0; round < 20; round += 1) {
          const [choice] = insightsFor(profile)[0]?.fixes ?? [];
          if (!choice) break;
          profile = applyFix(profile, choice);
        }
        expect(insightsFor(profile), `${stack.id} on ${distro}`).toEqual([]);
        // Following advice never throws out what the stack is about.
        for (const id of stack.apps) expect(hasApp(profile, id)).toBe(true);
        expect(hasApp(removeStack(profile, stack.id), "not-an-app")).toBe(false);
      }
    }
  });
});
