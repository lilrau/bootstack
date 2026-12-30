import { describe, expect, it } from "vitest";
import { coverage, createPlan, createProfile, DISTRO_IDS, getApp } from "../src";
import { randomProfiles } from "./random";

const by = (profile: Parameters<typeof coverage>[0]) => Object.fromEntries(coverage(profile).map(({ distro, ...rest }) => [distro, rest]));

describe("coverage", () => {
  it("covers every distro, in the usual order", () => {
    expect(coverage(createProfile()).map((entry) => entry.distro)).toEqual(DISTRO_IDS);
    expect(by(createProfile()).arch).toEqual({ ready: 0, total: 0, missing: [] });
  });

  it("names what each distro cannot install", () => {
    const result = by(createProfile({ distro: "arch", apps: [{ id: "git" }, { id: "yazi" }], custom: [{ manager: "aur", name: "downgrade" }, { manager: "native", name: "cowsay" }] }));
    expect(result.arch).toEqual({ ready: 4, total: 4, missing: [] });
    expect(result.debian?.missing).toContain("downgrade");
    expect(result.debian?.missing).not.toContain("cowsay");
  });

  it("says the same as the plan of each distro", () => {
    for (const profile of randomProfiles(60, 6)) {
      for (const { distro, ready, total, missing } of coverage(profile)) {
        const { counts, items } = createPlan(profile, distro);
        expect([ready, total, missing.length]).toEqual([counts.ready, items.length, counts.unavailable]);
        for (const name of missing) expect(items.some((item) => item.name === name && !item.resolution)).toBe(true);
      }
    }
  });

  it("keeps pins that a distro does not offer from counting as missing", () => {
    expect(getApp("chrome")?.aur).toBeDefined();
    expect(by(createProfile({ distro: "arch", apps: [{ id: "chrome", source: "aur" }] })).fedora).toEqual({ ready: 1, total: 1, missing: [] });
  });
});
