import { describe, expect, it } from "vitest";
import {
  CATALOG,
  createPlan,
  createProfile,
  customKey,
  DISTRO_IDS,
  effectiveApps,
  getStack,
  resolveApp,
  resolveCustom,
  retarget,
  SOURCE_TYPES,
  sourcesFor,
  type DistroId,
  type SourceType,
} from "../src";
import { deepFreeze, randomProfiles } from "./random";

const defaults = createProfile().preferences;
const prefer = (...sources: SourceType[]) => ({ ...defaults, sources });
const resolve = (id: string, distro: DistroId, preferences = defaults, source?: SourceType) =>
  resolveApp(source ? { id, source } : { id }, distro, preferences);

describe("resolveApp", () => {
  it("uses the distro's own name for a package", () => {
    expect(resolve("fd", "arch").resolution?.packages).toEqual(["fd"]);
    expect(resolve("fd", "debian").resolution?.packages).toEqual(["fd-find"]);
    expect(resolve("firefox", "debian").resolution?.packages).toEqual(["firefox-esr"]);
    expect(resolve("firefox", "opensuse").resolution?.packages).toEqual(["MozillaFirefox"]);
  });

  it("falls back in order and says why", () => {
    const item = resolve("spotify", "fedora");
    expect(item.resolution?.source).toBe("flatpak");
    expect(item.reason.code).toBe("fallback");
    expect(item.reason.text).toBe("Flathub: no verified Fedora package, no vendor repository");
  });

  it("follows the user's order", () => {
    expect(resolve("vlc", "arch").resolution?.source).toBe("native");
    expect(resolve("vlc", "arch", prefer("flatpak", "native")).resolution?.source).toBe("flatpak");
    expect(resolve("chrome", "arch", prefer("aur", "flatpak")).resolution?.source).toBe("aur");
  });

  it("avoids a source with a known drawback while there is another", () => {
    const item = resolve("firefox", "ubuntu");
    expect(item.resolution?.source).toBe("flatpak");
    expect(item.reason.code).toBe("avoids-caveat");
    expect(item.reason.text).toContain("only installs the snap");
    // VS Code's Flatpak is sandboxed: Arch gets the AUR package, Alpine has nothing else.
    expect(resolve("vscode", "arch").resolution?.source).toBe("aur");
    const alpine = resolve("vscode", "alpine");
    expect(alpine.resolution?.source).toBe("flatpak");
    expect(alpine.notices.join(" ")).toContain("Sandboxed");
  });

  it("honors a pinned source, even one that is turned off", () => {
    const item = resolve("vlc", "fedora", prefer("native"), "flatpak");
    expect(item.resolution?.source).toBe("flatpak");
    expect(item.reason.code).toBe("override");
  });

  it("explains when a pinned source does not exist on the distro", () => {
    const item = resolve("chrome", "fedora", defaults, "aur");
    expect(item.resolution?.source).toBe("vendor");
    expect(item.reason.code).toBe("override-unavailable");
    expect(item.reason.text).toContain("the AUR only serves Arch");
  });

  it("names the sources that would work when they are turned off", () => {
    const item = resolve("spotify", "debian", prefer("native", "vendor"));
    expect(item.status).toBe("unavailable");
    expect(item.reason.text).toBe("Only available from Flathub, Snap Store, which you turned off");
  });

  it("reports extra repositories and third parties", () => {
    expect(resolve("steam", "arch").notices.join()).toContain("multilib");
    expect(resolve("htop", "rhel").notices.join()).toContain("EPEL");
    expect(resolve("chrome", "debian").notices.join()).toContain("Google");
    expect(resolve("nvm", "debian").notices.join()).toContain("nvm-sh/nvm");
  });

  it("does not crash on unknown apps", () => {
    const item = resolve("not-an-app", "arch");
    expect(item.status).toBe("unavailable");
    expect(item.reason.code).toBe("unknown-app");
  });

  it("is complete and consistent for every app, distro and single source", () => {
    for (const distro of DISTRO_IDS) {
      for (const app of CATALOG) {
        const sources = sourcesFor(app, distro);
        const automatic = resolveApp({ id: app.id }, distro, defaults);
        expect(automatic.status === "ready", `${app.id} on ${distro}`).toBe(sources.length > 0);
        expect(automatic.reason.text.length).toBeGreaterThan(0);
        for (const type of SOURCE_TYPES) {
          const item = resolveApp({ id: app.id }, distro, prefer(type));
          const source = sources.find((entry) => entry.type === type);
          expect(item.resolution?.packages).toEqual(source?.packages);
        }
      }
    }
  });
});

describe("resolveCustom", () => {
  it("installs portable packages anywhere and refuses to translate the rest", () => {
    expect(resolveCustom({ manager: "native", name: "cowsay" }, "alpine").resolution?.source).toBe("native");
    expect(resolveCustom({ manager: "pacman", name: "cowsay" }, "arch").status).toBe("ready");
    const wrong = resolveCustom({ manager: "pacman", name: "cowsay" }, "ubuntu");
    expect(wrong.status).toBe("unavailable");
    expect(wrong.reason.text).toBe("This is a pacman package, and Ubuntu uses apt");
  });

  it("knows where the AUR and snaps work", () => {
    expect(resolveCustom({ manager: "aur", name: "x" }, "debian").status).toBe("unavailable");
    expect(resolveCustom({ manager: "snap", name: "x" }, "alpine").reason.text).toContain("systemd");
    expect(resolveCustom({ manager: "snap", name: "x", classic: true }, "ubuntu").resolution?.classic).toBe(true);
  });
});

describe("createPlan", () => {
  const profile = createProfile({
    distro: "arch",
    apps: [{ id: "steam" }, { id: "vscode" }, { id: "bruno" }, { id: "webstorm" }],
    custom: [{ manager: "apt", name: "cowsay" }],
  });

  it("enables the repository that has stow, for dotfiles that need it", () => {
    const repo = "https://example.com/you/dotfiles";
    const plan = (distro: DistroId, method: "stow" | "bare") => createPlan(createProfile({ distro, steps: [{ type: "dotfiles", repo, method }] }));
    expect(plan("rhel", "stow").prerequisites).toMatchObject([{ id: "epel", requiredBy: [expect.stringMatching(/^dotfiles:/)] }]);
    expect(plan("rhel", "bare").prerequisites).toEqual([]);
    expect(plan("fedora", "stow").prerequisites).toEqual([]);
  });

  it("collects prerequisites once, with who needs them", () => {
    const plan = createPlan(profile);
    expect(plan.prerequisites.map((entry) => entry.id)).toEqual(["multilib", "aur-helper", "flathub", "snapd"]);
    expect(plan.prerequisites.find((entry) => entry.id === "aur-helper")?.requiredBy).toEqual([
      "app:vscode",
      "app:webstorm",
    ]);
    expect(plan.counts).toMatchObject({ ready: 4, unavailable: 1, native: 1, aur: 1, flatpak: 1, snap: 1 });
  });

  it("can target another distro and always gives the same answer", () => {
    expect(createPlan(profile, "debian").distro).toBe("debian");
    expect(createPlan(profile, "debian")).toEqual(createPlan(profile, "debian"));
  });
});

describe("createPlan with stacks and steps", () => {
  it("says which stacks bring an app, and not when it was added by hand", () => {
    const plan = createPlan(createProfile({ distro: "arch", stacks: ["base", "full-stack"], exclude: ["wget"], apps: [{ id: "git", source: "native" }, { id: "vlc" }] }));
    const stacksOf = (id: string) => plan.items.find((item) => item.key === `app:${id}`)?.stacks;
    expect(stacksOf("curl")).toEqual(["base"]);
    expect(stacksOf("git")).toEqual(["base", "full-stack"]);
    expect(stacksOf("vlc")).toBeUndefined();
    expect(plan.items.filter((item) => item.id === "git")).toHaveLength(1);
    expect(plan.items.find((item) => item.id === "git")?.reason.code).toBe("override");
    expect(plan.items.some((item) => item.id === "wget")).toBe(false);
  });

  it("ignores stacks it does not know and keeps the rest", () => {
    const plan = createPlan(createProfile({ distro: "arch", stacks: ["from-the-future", "base"] }));
    expect(plan.items).toHaveLength(getStack("base")?.apps.length ?? 0);
  });

  it("is consistent for any setup on any distro", () => {
    for (const profile of randomProfiles(60, 41)) {
      deepFreeze(profile);
      for (const distro of DISTRO_IDS) {
        const plan = createPlan(profile, distro);
        const label = `${JSON.stringify(profile)} on ${distro}`;
        const keys = plan.items.map((item) => item.key);
        expect(new Set(keys).size, label).toBe(keys.length);
        expect(keys, label).toEqual([...effectiveApps(profile).map((app) => `app:${app.id}`), ...profile.custom.map(customKey)]);

        const ready = plan.items.filter((item) => item.resolution);
        expect(plan.counts.ready + plan.counts.unavailable, label).toBe(plan.items.length);
        expect(plan.counts.ready, label).toBe(ready.length);
        expect(SOURCE_TYPES.reduce((sum, type) => sum + plan.counts[type], 0), label).toBe(ready.length);
        for (const item of plan.items) {
          expect(item.status === "ready", label).toBe(item.resolution !== null);
          expect(item.resolution?.packages.length ?? 1, label).toBeGreaterThan(0);
          if (item.resolution) expect(item.available, label).toContain(item.resolution.source);
        }

        // Every prerequisite is there because of something that gets installed, and once.
        const prerequisites = plan.prerequisites.map((entry) => entry.id);
        expect(new Set(prerequisites).size, label).toBe(prerequisites.length);
        for (const { requiredBy } of plan.prerequisites) {
          expect(requiredBy.length, label).toBeGreaterThan(0);
          for (const key of requiredBy) expect([...ready, ...plan.steps.filter((step) => step.status === "ready")].some((entry) => entry.key === key), `${key}: ${label}`).toBe(true);
        }
        expect(prerequisites.includes("flathub"), label).toBe(ready.some((item) => item.resolution?.source === "flatpak"));
        expect(prerequisites.includes("snapd"), label).toBe(ready.some((item) => item.resolution?.source === "snap"));

        expect(plan.steps, label).toHaveLength(profile.steps.length);
        expect(createPlan(retarget(profile, distro)), label).toEqual(plan);
      }
    }
  });

  it("puts every package and every step that can run in exactly one stage", () => {
    for (const profile of randomProfiles(60, 42)) {
      const plan = createPlan(profile);
      const tasks = plan.stages.flatMap((stage) => stage.tasks);
      const text = JSON.stringify(plan.stages);
      for (const { resolution } of plan.items) for (const name of resolution?.packages ?? []) expect(text).toContain(JSON.stringify(name).slice(1, -1));
      const ids = tasks.map((task) => task.id);
      expect(new Set(ids).size, ids.join()).toBe(ids.length);
      expect(plan.stages.every((stage) => stage.tasks.length > 0)).toBe(true);
    }
  });
});

describe("words of the plan", () => {
  it("gives a reason and notices that read as sentences", () => {
    for (const distro of DISTRO_IDS) {
      for (const app of CATALOG) {
        for (const source of [undefined, ...SOURCE_TYPES]) {
          const item = resolve(app.id, distro, defaults, source);
          for (const text of [item.reason.text, ...item.notices]) {
            expect(text, `${app.id} on ${distro}`).toMatch(/^(?:[A-Z]|snapd |openSUSE )/);
            expect(text, `${app.id} on ${distro}`).not.toMatch(/undefined|null|\s{2}|!|\.$/);
          }
        }
      }
    }
    for (const manager of ["native", "apt", "pacman", "dnf", "zypper", "apk", "aur", "snap"] as const) {
      for (const distro of DISTRO_IDS) expect(resolveCustom({ manager, name: "x" }, distro).reason.text).toMatch(/^[A-Z][^!]*[^.!]$/);
    }
    expect(resolveCustom({ manager: "apt", name: "x" }, "arch").reason.text).toBe("This is an apt package, and Arch Linux uses pacman");
  });
});
