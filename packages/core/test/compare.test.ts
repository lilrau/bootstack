import { describe, expect, it } from "vitest";
import {
  buildScan,
  CATALOG,
  comparePlan,
  createPlan,
  createProfile,
  describeDiff,
  DISTRO_IDS,
  notInPlan,
  packagesToCheck,
  sourcesFor,
  stepKey,
  type DiffItem,
  type DistroId,
  type MachineState,
  type ProfileInput,
} from "../src";
import { randomProfiles } from "./random";

type Machine = Partial<Record<keyof MachineState, readonly string[]>>;
const machine = (parts: Machine = {}): MachineState => ({
  native: new Set(parts.native),
  flatpak: new Set(parts.flatpak),
  snap: new Set(parts.snap),
  script: new Set(parts.script),
  steps: new Set(parts.steps),
});
const compare = (distro: DistroId, setup: Partial<Omit<ProfileInput, "version" | "distro">>, parts?: Machine) => comparePlan(createPlan(createProfile({ distro, ...setup })), machine(parts));
/** The only item of a comparison, without the plan item inside. */
function single(...args: Parameters<typeof compare>): Omit<DiffItem, "item"> {
  const [entry, ...rest] = compare(...args).items;
  if (!entry || rest.length > 0) throw new Error("expected one item");
  const { item: _item, ...status } = entry;
  return status;
}

describe("comparePlan", () => {
  it.each<[string, DistroId, Parameters<typeof compare>[1], Machine]>([
    ["a distro package", "debian", { apps: [{ id: "fd" }] }, { native: ["fd-find"] }],
    ["a vendor package", "debian", { apps: [{ id: "vscode" }] }, { native: ["code"] }],
    ["an AUR package", "arch", { apps: [{ id: "vscode" }] }, { native: ["visual-studio-code-bin"] }],
    ["a Flatpak", "fedora", { apps: [{ id: "spotify" }] }, { flatpak: ["com.spotify.Client"] }],
    ["a snap", "fedora", { apps: [{ id: "vscode", source: "snap" }] }, { snap: ["code"] }],
    ["an official script", "debian", { apps: [{ id: "nvm" }] }, { script: ["nvm"] }],
    ["a custom package", "arch", { custom: [{ manager: "native", name: "cowsay" }] }, { native: ["cowsay"] }],
    ["a custom Flatpak", "arch", { custom: [{ manager: "flatpak", name: "org.example.App" }] }, { flatpak: ["org.example.App"] }],
    ["a custom snap", "ubuntu", { custom: [{ manager: "snap", name: "hello-world" }] }, { snap: ["hello-world"] }],
  ])("tells whether %s is there", (_name, distro, setup, present) => {
    expect(single(distro, setup, present)).toEqual({ status: "present" });
    expect(single(distro, setup)).toEqual({ status: "missing" });
    // The same name in another package system is another copy at best.
    const [names = []] = Object.values(present);
    const wrongPlace: Machine = "native" in present ? { flatpak: names, snap: names } : { native: names };
    expect(single(distro, setup, wrongPlace).status).not.toBe("present");
  });

  it("needs every package, and says what is there when only companions are missing", () => {
    const docker = { apps: [{ id: "docker" }] };
    expect(single("arch", docker, { native: ["docker", "docker-compose", "docker-buildx"] })).toEqual({ status: "present" });
    expect(single("arch", docker, { native: ["docker", "docker-compose"] })).toEqual({ status: "missing", partial: ["docker", "docker-compose"] });
    // A companion alone does not make the app.
    expect(single("arch", docker, { native: ["docker-compose"] })).toEqual({ status: "missing" });
  });

  it("finds the app when it came from somewhere else", () => {
    expect(single("fedora", { apps: [{ id: "vlc" }] }, { flatpak: ["org.videolan.VLC"] })).toEqual({ status: "elsewhere", source: "flatpak", packages: ["org.videolan.VLC"] });
    expect(single("fedora", { apps: [{ id: "vlc", source: "flatpak" }] }, { native: ["vlc"] })).toMatchObject({ status: "elsewhere", source: "native" });
    expect(single("debian", { apps: [{ id: "docker" }] }, { native: ["docker-ce"] })).toMatchObject({ status: "elsewhere", source: "vendor" });
    expect(single("arch", { apps: [{ id: "uv" }] }, { script: ["uv"] })).toEqual({ status: "elsewhere", source: "script", packages: ["uv"] });
    expect(single("arch", { apps: [{ id: "neovim" }] }, { native: ["neovim-git"] })).toEqual({ status: "elsewhere", source: "native", packages: ["neovim-git"] });
  });

  it("prefers the wanted copy when there are two", () => {
    expect(single("fedora", { apps: [{ id: "vlc" }] }, { native: ["vlc"], flatpak: ["org.videolan.VLC"] })).toEqual({ status: "present" });
  });

  it("knows the difference between not available and installed anyway", () => {
    const spotify = { apps: [{ id: "spotify" }], preferences: { sources: ["native" as const] } };
    expect(single("fedora", spotify)).toEqual({ status: "unavailable" });
    expect(single("fedora", spotify, { flatpak: ["com.spotify.Client"] })).toMatchObject({ status: "elsewhere", source: "flatpak" });
    expect(single("debian", { custom: [{ manager: "pacman", name: "cowsay" }] }, { native: ["cowsay"] })).toEqual({ status: "unavailable" });
    expect(single("debian", { apps: [{ id: "from-the-future" }] })).toEqual({ status: "unavailable" });
  });

  it("follows the steps", () => {
    const steps: ProfileInput["steps"] = [
      { type: "group", name: "docker" },
      { type: "shell", shell: "zsh" },
      { type: "service", name: "x", user: true },
    ];
    const diff = compare("alpine", { steps }, { steps: ["shell"] });
    expect(diff.steps.map(({ step, status }) => [step.key, status])).toEqual([
      ["group:docker", "missing"],
      ["service:user:x", "unavailable"],
      ["shell", "present"],
    ]);
    expect(diff.counts).toMatchObject({ stepsPresent: 1, stepsMissing: 1 });
  });

  it("adds up, for any setup on any machine", () => {
    randomProfiles(60, 5).forEach((profile, index) => {
      for (const distro of DISTRO_IDS) {
        const plan = createPlan(profile, distro);
        const names = plan.items.flatMap((item) => item.resolution?.packages ?? []).filter((_, position) => (position + index) % 3 === 0);
        const diff = comparePlan(plan, machine({ native: names, flatpak: names, snap: names, script: names, steps: profile.steps.slice(1).map(stepKey) }));
        const { present, missing, elsewhere, unavailable, stepsPresent, stepsMissing } = diff.counts;
        expect(present + missing + elsewhere + unavailable).toBe(plan.items.length);
        expect(unavailable).toBeLessThanOrEqual(plan.counts.unavailable);
        expect(stepsPresent + stepsMissing).toBe(plan.steps.filter((step) => step.status === "ready").length);
        expect(comparePlan(plan, machine()).counts).toMatchObject({ present: 0, elsewhere: 0, missing: plan.counts.ready, unavailable: plan.counts.unavailable });
        const all = plan.items.flatMap((item) => item.resolution?.packages ?? []);
        expect(comparePlan(plan, machine({ native: all, flatpak: all, snap: all, script: all })).counts.present).toBe(plan.counts.ready);
      }
    });
  });
});

describe("packagesToCheck", () => {
  it("asks for every native name an app may have, and only for those", () => {
    const names = packagesToCheck(createPlan(createProfile({ distro: "debian", apps: [{ id: "docker" }, { id: "spotify" }], custom: [{ manager: "snap", name: "hello-world" }, { manager: "apt", name: "cowsay" }] })));
    expect(names).toEqual(expect.arrayContaining(["docker.io", "docker-ce", "containerd.io", "spotify-client", "cowsay"]));
    expect(names).not.toContain("com.spotify.Client");
    expect(names).not.toContain("hello-world");
    expect(new Set(names).size).toBe(names.length);
  });

  it("is enough to recognize any native app", () => {
    for (const distro of DISTRO_IDS) {
      for (const app of CATALOG) {
        const [source] = sourcesFor(app, distro).filter(({ type }) => type === "native" || type === "vendor" || type === "aur");
        if (!source) continue;
        const plan = createPlan(createProfile({ distro, apps: [{ id: app.id }] }));
        const known = new Set(packagesToCheck(plan));
        const status = comparePlan(plan, machine({ native: source.packages.filter((name) => known.has(name)) })).items[0]?.status;
        expect(["present", "elsewhere"], `${app.id} on ${distro}`).toContain(status);
      }
    }
  });
});

describe("notInPlan", () => {
  const scan = buildScan({ distro: "debian", native: "git\nfd-find\ncowsay\nsl\nlolcat", flatpak: "org.videolan.VLC\norg.example.App" });
  const names = (setup: Partial<Omit<ProfileInput, "version">>) => {
    const left = notInPlan(createPlan(createProfile({ distro: "debian", ...setup })), scan);
    return [...left.matched.map((entry) => entry.id), ...left.custom.map((entry) => entry.name)].sort();
  };

  it("lists what nobody wrote down", () => {
    expect(names({})).toEqual(["cowsay", "fd", "git", "lolcat", "org.example.App", "sl", "vlc"]);
    expect(names({ stacks: ["terminal"], apps: [{ id: "git" }], custom: [{ manager: "native", name: "sl" }, { manager: "apt", name: "cowsay" }] })).toEqual(["lolcat", "org.example.App", "vlc"]);
  });

  it("counts an app as known, wherever the setup wants it from", () => {
    expect(names({ apps: [{ id: "vlc", source: "native" }] })).not.toContain("vlc");
    // Also when this distro cannot install it from there.
    expect(names({ custom: [{ manager: "pacman", name: "lolcat" }] })).not.toContain("lolcat");
  });
});

describe("describeDiff", () => {
  const text = (...args: Parameters<typeof compare>) => compare(...args).items.map(describeDiff);
  it("says what applying does", () => {
    expect(text("fedora", { apps: [{ id: "vlc" }] }, { native: ["vlc"] })).toEqual(["Already installed, will be skipped"]);
    expect(text("fedora", { apps: [{ id: "vlc" }] })).toEqual(["Will be installed"]);
    expect(text("arch", { apps: [{ id: "docker" }] }, { native: ["docker"] })).toEqual(["Completes the installation: docker is already there"]);
    expect(text("arch", { apps: [{ id: "docker" }] }, { native: ["docker", "docker-buildx"] })).toEqual(["Completes the installation: docker, docker-buildx are already there"]);
    expect(text("fedora", { apps: [{ id: "vlc", source: "flatpak" }] }, { native: ["vlc"] })).toEqual(["Installed from the distro repositories (vlc). Applying adds a second copy from Flathub"]);
    // Another package of the same source is no second copy.
    expect(text("debian", { apps: [{ id: "vim" }] }, { native: ["vim-nox"] })).toEqual(["Installed as vim-nox. Applying also installs vim"]);
    expect(text("fedora", { apps: [{ id: "spotify" }], preferences: { sources: ["native"] } }, { flatpak: ["com.spotify.Client"] })).toEqual([
      "Already installed as com.spotify.Client, although the catalog cannot install it here",
    ]);
    expect(text("debian", { custom: [{ manager: "pacman", name: "cowsay" }] })).toEqual(["This is a pacman package, and Debian uses apt"]);
  });
});
