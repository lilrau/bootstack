import { describe, expect, it } from "vitest";
import { buildQuickLink, buildShareUrl, createProfile, readDistroLink, readImport, readLink } from "../src";

const opened = (link: string) => {
  const result = readLink(link, "ubuntu");
  if (!result?.ok) throw new Error(`Not a setup: ${link}`);
  return result;
};

describe("links written by hand", () => {
  it("name stacks, apps and a distro in plain words", () => {
    const link = buildQuickLink({ stacks: ["terminal", "gaming"], apps: ["docker", "vlc"], distro: "fedora" }, "https://example.com");
    expect(link).toBe("https://example.com/dashboard#stacks=terminal,gaming&apps=docker,vlc&distro=fedora");
    expect(opened(link).profile).toMatchObject({ name: "Terminal + Gaming", distro: "fedora", stacks: ["terminal", "gaming"], apps: [{ id: "docker" }, { id: "vlc" }] });
  });

  it("keep the reader's distro when they name none, and say so when they name one that does not exist", () => {
    expect(opened("#apps=git")).toMatchObject({ profile: { name: "My setup", distro: "ubuntu" }, warnings: [] });
    const { profile, warnings } = opened("#apps=git&distro=templeos");
    expect(profile.distro).toBe("ubuntu");
    expect(warnings).toEqual([{ path: "distro", message: '"templeos" is not a distro BootStack knows, so this is for Ubuntu' }]);
  });

  it("know the derivatives too", () => {
    expect(opened("#apps=git&distro=manjaro")).toMatchObject({ profile: { distro: "arch" }, warnings: [] });
    expect(opened("#apps=git&distro=LinuxMint").profile.distro).toBe("ubuntu");
  });

  it("survive being copied with the text around them", () => {
    expect(opened("https://example.com/dashboard#apps=git,VLC,git).").profile.apps).toEqual([{ id: "git" }, { id: "vlc" }]);
  });

  it("warn about what this version does not know instead of failing", () => {
    const { profile, warnings } = opened("#stacks=base,future&apps=git,nope");
    expect(profile.stacks).toContain("base");
    expect(warnings.map((warning) => warning.message).join("\n")).toMatch(/"future".*\n.*"nope"/);
  });

  it("may name only a distro, which is no setup", () => {
    const link = buildQuickLink({ distro: "fedora" }, "https://example.com");
    expect(link).toBe("https://example.com/dashboard#distro=fedora");
    expect(readLink(link, "arch")).toBeNull();
    expect(readDistroLink(link)).toBe("fedora");
    expect(readDistroLink("#distro=Manjaro")).toBe("arch");
    for (const other of ["#distro=templeos", "#distro=", "#apps=git&distro=fedora", "#setup=2.abc", "https://example.com/?distro=fedora", ""]) expect(readDistroLink(other)).toBeNull();
  });

  it("are told apart from links without a setup", () => {
    expect(readLink("https://example.com/dashboard", "arch")).toBeNull();
    expect(readLink("https://example.com/setup.json#top", "arch")).toBeNull();
    expect(readLink("#apps=", "arch")).toBeNull();
  });
});

describe("readLink", () => {
  it("also opens full share links, which win over anything else in the address", () => {
    const profile = createProfile({ distro: "alpine", name: "Router", apps: [{ id: "htop" }] });
    expect(opened(`${buildShareUrl(profile)}&apps=git`).profile).toEqual(profile);
  });

  it("puts a link back together that was broken into lines", () => {
    const profile = createProfile({ distro: "fedora", name: "Desk", apps: ["git", "docker", "vlc", "gimp", "steam"].map((id) => ({ id })), custom: [{ manager: "native", name: "cowsay" }] });
    const link = buildShareUrl(profile);
    for (const width of [50, 72, 79]) {
      const lines = link.match(new RegExp(`.{1,${width}}`, "g")) ?? [];
      expect(lines.length).toBeGreaterThan(1);
      const broken = [lines.join("\n"), lines.join("\n    "), lines.join("\r\n> "), lines.join("%20%20")];
      for (const text of broken) expect(opened(text).profile, text).toEqual(profile);
      const message = `Hi, this is mine:\n\n${lines.join("\n")}\n\nenjoy it with git`;
      for (const text of [...broken, message, message.replace(/^/gm, "> ")]) {
        expect(readImport(text, "arch"), text).toMatchObject({ kind: "setup", result: { ok: true, profile: { name: "Desk" } } });
      }
    }
  });

  it("does not take half a link in a message for packages", () => {
    const link = buildShareUrl(createProfile({ distro: "fedora", stacks: ["gaming"] })).slice(0, -6);
    expect(readImport(`${link}\nenjoy`, "arch")).toMatchObject({ kind: "setup", result: { ok: false } });
    // With a real list around it, the list is what somebody wants.
    expect(readImport(`# ${link}\nsudo pacman -S git vlc`, "arch")).toMatchObject({ kind: "packages" });
  });

  it("is what the import uses for pasted links of both kinds", () => {
    expect(readImport(" https://example.com/dashboard#apps=git ", "arch")).toMatchObject({ kind: "setup", result: { ok: true, profile: { distro: "arch" } } });
    expect(readImport("#setup=2.broken", "arch")).toMatchObject({ kind: "setup", result: { ok: false } });
  });
});
