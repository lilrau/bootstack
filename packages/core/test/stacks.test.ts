import { describe, expect, it } from "vitest";
import { addStack, createPlan, createProfile, DISTRO_IDS, effectiveApps, getApp, getStack, removeStack, STACKS, type DistroId } from "../src";
import { appSet, createRandom, deepFreeze } from "./random";

/**
 * Apps of a stack that a distro has no way to install. Each one is a gap that
 * people will notice, so a new one has to be a decision and not an accident.
 */
const MISSING: Partial<Record<string, Partial<Record<DistroId, readonly string[]>>>> = {
  terminal: { rhel: ["eza"] },
  ai: { alpine: ["claude-code", "nvtop"] },
  devops: { rhel: ["direnv"], opensuse: ["aws-cli", "k9s", "kubectl"] },
  gaming: { rhel: ["gamemode", "mangohud"] },
  sysadmin: { opensuse: ["nmap"] },
};

describe.each(STACKS.map((stack) => [stack.id, stack] as const))("the %s stack", (id, stack) => {
  it("has apps of the catalog, each once", () => {
    expect(stack.apps.length).toBeGreaterThan(1);
    expect(stack.apps.filter((app) => !getApp(app))).toEqual([]);
    expect(new Set(stack.apps).size).toBe(stack.apps.length);
    expect(getStack(id)).toBe(stack);
  });

  it("describes itself in one plain sentence", () => {
    expect(stack.name).toMatch(/^[A-Z][\w &+-]*$/);
    expect(stack.description).toMatch(/^[A-Z][^!\n]{10,120}$/);
    expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  it.each(DISTRO_IDS)("installs everything it can on %s", (distro) => {
    const { items } = createPlan(createProfile({ distro, stacks: [id] }));
    expect(items.map((item) => item.key).sort()).toEqual(stack.apps.map((app) => `app:${app}`).sort());
    expect(items.filter((item) => !item.resolution).map((item) => item.id).sort()).toEqual([...(MISSING[id]?.[distro] ?? [])].sort());
    // A gap needs words that say more than "no".
    for (const item of items) if (!item.resolution) expect(item.reason.text, item.id).toMatch(/^[A-Z].{15,}/);
    expect(items.every((item) => item.stacks?.includes(id))).toBe(true);
  });
});

describe("stacks together", () => {
  it("have different IDs, names and contents", () => {
    for (const key of ["id", "name", "description"] as const) expect(new Set(STACKS.map((stack) => stack[key])).size, key).toBe(STACKS.length);
    expect(new Set(STACKS.map((stack) => [...stack.apps].sort().join())).size).toBe(STACKS.length);
    expect(getStack("no-such-stack")).toBeUndefined();
  });

  it("give the same packages in any order", () => {
    const random = createRandom(5);
    for (let round = 0; round < 40; round += 1) {
      const ids = random.sample(STACKS, 2 + random.below(STACKS.length - 1)).map((stack) => stack.id);
      const distro = random.pick(DISTRO_IDS);
      const exclude = random.sample([...new Set(ids.flatMap((id) => getStack(id)?.apps ?? []))], random.below(4));
      const build = (stacks: readonly string[]) => deepFreeze(createProfile({ distro, stacks: [...stacks], exclude }));
      const first = build(ids);
      const second = build(random.sample(ids, ids.length));
      expect(appSet(second), ids.join()).toEqual(appSet(first));
      const packages = (profile: typeof first) =>
        createPlan(profile)
          .items.flatMap((item) => item.resolution?.packages.map((name) => `${item.resolution?.source} ${name}`) ?? [])
          .sort();
      expect(packages(second), ids.join()).toEqual(packages(first));
      expect(effectiveApps(first)).toHaveLength(Object.keys(appSet(first)).length);
    }
  });

  it("come and go without a trace", () => {
    for (const { id } of STACKS) {
      const before = deepFreeze(createProfile({ apps: [{ id: "vlc", source: "flatpak" }] }));
      const after = removeStack(addStack(before, id), id);
      expect({ ...after, name: before.name }, id).toEqual(before);
    }
  });
});
