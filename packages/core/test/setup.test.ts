import { describe, expect, it } from "vitest";
import {
  addApp,
  addCustom,
  addCustoms,
  addStack,
  CATALOG,
  createPlan,
  createProfile,
  DISTRO_IDS,
  effectiveApps,
  getStack,
  hasApp,
  isEmptySetup,
  LIMITS,
  mergeProfiles,
  parseProfile,
  previewStack,
  putStep,
  removeApp,
  removeCustom,
  removeStack,
  removeStep,
  retarget,
  serializeProfile,
  setAppSource,
  SOURCE_TYPES,
  STACKS,
  stacksName,
  stepKey,
  toggleApp,
  type Profile,
} from "../src";
import { appSet, createRandom, deepFreeze, randomProfiles } from "./random";

const PROFILES = randomProfiles(250, 2).map(deepFreeze);
const ids = (profile: Profile) => effectiveApps(profile).map((app) => app.id);
const inAnyStack = (profile: Profile, id: string) => profile.stacks.some((stack) => getStack(stack)?.apps.includes(id));

/** Whatever happens, the setup can be saved and opened, and `exclude` only has apps that a stack would bring. */
function expectSound(profile: Profile) {
  const result = parseProfile(serializeProfile(profile));
  expect(result.ok ? [] : result.errors).toEqual([]);
  expect(new Set(profile.exclude).size).toBe(profile.exclude.length);
  for (const id of profile.exclude) {
    expect(inAnyStack(profile, id), `${id} is a leftover`).toBe(true);
    expect(hasApp(profile, id), `${id} is both in and out`).toBe(false);
  }
  expect(new Set(ids(profile)).size).toBe(ids(profile).length);
}

/** Runs `check` on every random setup with a few random apps, some of them in the setup. */
function forEachCase(check: (profile: Profile, id: string) => void) {
  PROFILES.forEach((profile, index) => {
    const random = createRandom(index);
    const candidates = [...random.sample(CATALOG, 3).map((app) => app.id), ...random.sample(ids(profile), 3), ...random.sample(profile.exclude, 1)];
    for (const id of candidates) check(profile, id);
  });
}

describe("apps", () => {
  it("adding and removing always does what it says", () => {
    forEachCase((profile, id) => {
      const added = addApp(profile, id);
      const removed = removeApp(profile, id);
      expect(hasApp(added, id)).toBe(true);
      expect(hasApp(removed, id)).toBe(false);
      expect(ids(added)).toContain(id);
      expect(ids(removed)).not.toContain(id);
      expectSound(added);
      expectSound(removed);
      // Nothing else moves.
      const others = (list: Profile) => ids(list).filter((other) => other !== id);
      expect(others(added)).toEqual(others(profile));
      expect(others(removed)).toEqual(others(profile));
    });
  });

  it("returns the same object when there is nothing to change", () => {
    forEachCase((profile, id) => {
      if (hasApp(profile, id)) expect(addApp(profile, id)).toBe(profile);
      else expect(removeApp(profile, id)).toBe(profile);
      const pin = profile.apps.find((app) => app.id === id)?.source;
      if (pin) expect(setAppSource(profile, id, pin)).toBe(profile);
      else if (hasApp(profile, id)) expect(setAppSource(profile, id, null)).toBe(profile);
    });
  });

  it("toggling twice is as if nothing happened, except for the pin", () => {
    forEachCase((profile, id) => {
      const twice = toggleApp(toggleApp(profile, id), id);
      expect(ids(twice).sort()).toEqual(ids(profile).sort());
      if (!hasApp(profile, id)) expect({ ...twice, exclude: [...twice.exclude].sort() }).toEqual({ ...profile, exclude: [...profile.exclude].sort() });
    });
  });

  it("removing a pinned app that a stack brings leaves it out for good", () => {
    let profile = setAppSource(addStack(createProfile(), "gaming"), "discord", "flatpak");
    profile = removeApp(profile, "discord");
    expect(profile).toMatchObject({ apps: [], exclude: ["discord"] });
    expect(addApp(profile, "discord")).toMatchObject({ apps: [], exclude: [] });
  });
});

describe("setAppSource", () => {
  it("pins, and going back to automatic restores the exact setup from before", () => {
    forEachCase((profile, id) => {
      for (const source of SOURCE_TYPES) {
        const pinned = setAppSource(profile, id, source);
        expect(appSet(pinned)[id]).toBe(source);
        expectSound(pinned);
        const byHand = profile.apps.find((app) => app.id === id);
        // A pin replaces an older pin, and whether an app was *also* added by hand is not remembered.
        if (!hasApp(profile, id) || byHand?.source || (byHand && inAnyStack(profile, id))) continue;
        expect(setAppSource(pinned, id, null)).toEqual(profile);
      }
    });
  });

  it("keeps the app when the pin goes away, wherever the app came from", () => {
    forEachCase((profile, id) => {
      const back = setAppSource(setAppSource(profile, id, "flatpak"), id, null);
      expect(appSet(back)[id]).toBe("automatic");
      expectSound(back);
    });
  });

  it("adds the app if it is missing", () => {
    expect(setAppSource(createProfile(), "vlc", "flatpak").apps).toEqual([{ id: "vlc", source: "flatpak" }]);
    expect(setAppSource(createProfile(), "vlc", null).apps).toEqual([{ id: "vlc" }]);
  });
});

describe("stacks", () => {
  it("bring an app once, however many of them have it", () => {
    const profile = STACKS.reduce((current, stack) => addStack(current, stack.id), createProfile());
    expect(profile.stacks).toHaveLength(STACKS.length);
    const apps = effectiveApps(profile);
    expect(new Set(apps.map((app) => app.id)).size).toBe(apps.length);
    for (const app of apps) expect(app.stacks).toEqual(STACKS.filter((stack) => stack.apps.includes(app.id)).map((stack) => stack.id));
    const items = createPlan(profile).items;
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
    expect(items.find((item) => item.id === "git")?.stacks?.length).toBeGreaterThan(3);
  });

  it("say what they would add, and then add exactly that", () => {
    for (const profile of PROFILES) {
      for (const stack of STACKS) {
        const { added, shared, leftOut } = previewStack(profile, stack.id);
        expect([...added, ...shared, ...leftOut].sort()).toEqual([...stack.apps].sort());
        const next = addStack(profile, stack.id);
        const before = new Set(ids(profile));
        expect(ids(next).filter((id) => !before.has(id)).sort()).toEqual(profile.stacks.includes(stack.id) ? [] : [...added].sort());
        expect(shared.every((id) => before.has(id))).toBe(true);
        expectSound(next);
      }
    }
  });

  it("can be taken out again without a trace", () => {
    for (const profile of PROFILES) {
      for (const stack of STACKS) {
        const added = addStack(profile, stack.id);
        if (added === profile) continue;
        expect(removeStack(added, stack.id)).toEqual(profile);
      }
    }
  });

  it("take only their own apps with them", () => {
    for (const profile of PROFILES) {
      for (const stack of profile.stacks) {
        const next = removeStack(profile, stack);
        expectSound(next);
        for (const app of profile.apps) expect(ids(next)).toContain(app.id);
        for (const app of effectiveApps(profile)) {
          if (app.stacks.some((other) => other !== stack)) expect(ids(next)).toContain(app.id);
        }
        expect(ids(next).filter((id) => !hasApp(profile, id))).toEqual([]);
      }
      expect(removeStack(profile, "not-there")).toBe(profile);
      expect(addStack(profile, "not-a-stack")).toBe(profile);
      for (const stack of profile.stacks) expect(addStack(profile, stack)).toBe(profile);
    }
  });

  it("do not bring back an app that was left out, as long as one of them has it", () => {
    let profile = removeApp(addStack(createProfile(), "full-stack"), "firefox");
    expect(previewStack(profile, "gaming").leftOut).toEqual(["firefox"]);
    profile = addStack(profile, "gaming");
    expect(hasApp(profile, "firefox")).toBe(false);
    profile = removeStack(profile, "full-stack");
    expect(profile.exclude).toEqual(["firefox"]);
    // Without any stack that has it there is nothing left to exclude it from.
    profile = removeStack(profile, "gaming");
    expect(profile.exclude).toEqual([]);
    expect(hasApp(addStack(profile, "gaming"), "firefox")).toBe(true);
  });

  it("result in the same packages in any order", () => {
    const random = createRandom(7);
    for (let round = 0; round < 40; round += 1) {
      const chosen = random.sample(STACKS, 4).map((stack) => stack.id);
      const packages = (order: readonly string[]) =>
        createPlan(createProfile({ distro: "fedora", stacks: [...order] }))
          .items.flatMap((item) => item.resolution?.packages ?? [])
          .sort();
      expect(packages(random.sample(chosen, 4))).toEqual(packages(chosen));
    }
  });
});

describe("the name of a setup", () => {
  it("follows the stacks until somebody gives it one", () => {
    let profile = addStack(createProfile(), "base");
    expect(profile.name).toBe("Base");
    profile = addStack(addApp(profile, "vlc"), "gaming");
    expect(profile.name).toBe("Base + Gaming");
    profile = removeStack(profile, "base");
    expect(profile.name).toBe("Gaming");
    expect(removeStack(profile, "gaming").name).toBe("My setup");
    const named = addStack({ ...profile, name: "Laptop" }, "base");
    expect(named.name).toBe("Laptop");
    expect(removeStack(named, "gaming").name).toBe("Laptop");
  });

  it("stays when the setup already has something in it", () => {
    expect(addStack(addApp(createProfile(), "vlc"), "base").name).toBe("My setup");
  });

  it("always fits, and still follows after it got long", () => {
    const all = STACKS.map((stack) => stack.id);
    let profile = createProfile();
    for (const id of all) {
      profile = addStack(profile, id);
      expect(profile.name.length).toBeLessThanOrEqual(LIMITS.name);
      expectSound(profile);
    }
    expect(profile.name).toMatch(/^Base \+ Terminal \+ .* and \d more$/);
    for (const id of all.slice(0, -1)) profile = removeStack(profile, id);
    expect(profile.name).toBe(STACKS.at(-1)?.name);
    expect(stacksName(Array.from({ length: LIMITS.stacks }, (_, index) => `s${index}`.padEnd(64, "x"))).length).toBeLessThanOrEqual(LIMITS.name);
  });
});

describe("custom packages and steps", () => {
  it("can be added once and removed without a trace", () => {
    for (const profile of PROFILES) {
      const item = { manager: "snap" as const, name: "one-more", classic: true };
      const added = addCustom(profile, item);
      expect(addCustom(added, { manager: "snap", name: "one-more" })).toBe(added);
      expect(removeCustom(added, item)).toEqual(profile);
      expect(removeCustom(profile, item)).toBe(profile);
      const step = { type: "service" as const, name: "one-more" };
      const stepped = putStep(profile, step);
      expect(putStep(stepped, { ...step })).toBe(stepped);
      expect(removeStep(stepped, stepKey(step))).toEqual(profile);
      expect(removeStep(profile, stepKey(step))).toBe(profile);
    }
  });

  it("replaces a step that does the same thing, in place", () => {
    let profile = createProfile({ steps: [{ type: "shell", shell: "zsh" }, { type: "group", name: "docker" }] });
    profile = putStep(profile, { type: "shell", shell: "fish" });
    expect(profile.steps).toEqual([{ type: "shell", shell: "fish" }, { type: "group", name: "docker" }]);
  });

  it("keeps an edited step in its place, because commands run in the order they are written", () => {
    const run = (text: string) => ({ type: "command" as const, run: text });
    const profile = createProfile({ steps: [run("mkdir a"), run("cd a"), run("ls")] });
    const texts = (next: Profile) => next.steps.map((step) => (step.type === "command" ? step.run : step.type));
    expect(texts(putStep(profile, run("mkdir -p a"), "command:mkdir a"))).toEqual(["mkdir -p a", "cd a", "ls"]);
    expect(putStep(profile, { ...run("mkdir a"), name: "Make it" }, "command:mkdir a").steps[0]).toEqual({ type: "command", run: "mkdir a", name: "Make it" });
    // Two steps that became the same are one, where the edited one was.
    expect(texts(putStep(profile, run("ls"), "command:mkdir a"))).toEqual(["ls", "cd a"]);
    // The step that was edited may be gone by now.
    expect(texts(putStep(profile, run("pwd"), "command:gone"))).toEqual(["mkdir a", "cd a", "ls", "pwd"]);
  });

  it("stop at the limits of the format", () => {
    const names = Array.from({ length: LIMITS.custom + 5 }, (_, index) => ({ manager: "apt" as const, name: `p${index}` }));
    const full = addCustoms(createProfile(), names);
    expect(full.custom).toHaveLength(LIMITS.custom);
    expect(addCustom(full, { manager: "apt", name: "one-more" })).toBe(full);
    let steps = createProfile();
    for (let index = 0; index < LIMITS.steps + 5; index += 1) steps = putStep(steps, { type: "group", name: `g${index}` });
    expect(steps.steps).toHaveLength(LIMITS.steps);
    // Replacing still works when it is full.
    expect(putStep(steps, { type: "group", name: "g1" })).toBe(steps);
    expectSound(mergeProfiles(full, createProfile({ custom: [{ manager: "apk", name: "x" }] }), steps));
  });
});

describe("mergeProfiles", () => {
  const triples = PROFILES.slice(0, 80).map((first, index): [Profile, Profile, Profile] => [first, PROFILES[(index * 7 + 3) % 250] ?? first, PROFILES[(index * 13 + 5) % 250] ?? first]);

  it("loses nothing and undoes nothing", () => {
    for (const [first, second] of triples) {
      const merged = mergeProfiles(first, second);
      expectSound(merged);
      expect(ids(merged).sort()).toEqual([...new Set([...ids(first), ...ids(second)])].sort());
      const [mine, theirs, both] = [appSet(first), appSet(second), appSet(merged)];
      // An app without a source leaves the choice open.
      for (const app of first.apps) expect(both[app.id]).toBe(app.source ? mine[app.id] : (second.apps.find((other) => other.id === app.id)?.source ?? mine[app.id]));
      for (const app of second.apps) if (!first.apps.some((other) => other.id === app.id)) expect(both[app.id]).toBe(theirs[app.id]);
      const keys = (profile: Profile) => [...profile.custom.map((item) => `${item.manager}:${item.name}`), ...profile.steps.map(stepKey)];
      expect(new Set(keys(merged))).toEqual(new Set([...keys(first), ...keys(second)]));
    }
  });

  it("lets the first setup win where they disagree", () => {
    const first = createProfile({
      name: "Mine",
      distro: "arch",
      apps: [{ id: "vlc", source: "native" }],
      custom: [{ manager: "snap", name: "x" }],
      steps: [{ type: "shell", shell: "zsh" }],
    });
    const second = createProfile({
      name: "Theirs",
      distro: "debian",
      description: "Not mine",
      preferences: { sources: ["snap"] },
      apps: [{ id: "vlc", source: "flatpak" }, { id: "krita", source: "snap" }],
      custom: [{ manager: "snap", name: "x", classic: true }],
      steps: [{ type: "shell", shell: "fish" }, { type: "group", name: "docker" }],
    });
    expect(mergeProfiles(first, second)).toEqual({ ...first, apps: [...first.apps, { id: "krita", source: "snap" }], steps: [{ type: "shell", shell: "zsh" }, { type: "group", name: "docker" }] });
  });

  it("takes the source of another setup for an app that has none", () => {
    const mine = createProfile({ apps: [{ id: "vlc" }], stacks: ["creative"] });
    const theirs = createProfile({ apps: [{ id: "vlc", source: "flatpak" }, { id: "gimp", source: "snap" }] });
    expect(appSet(mergeProfiles(mine, theirs))).toMatchObject({ vlc: "flatpak", gimp: "snap" });
    expect(appSet(mergeProfiles(theirs, mine))).toMatchObject({ vlc: "flatpak", gimp: "snap" });
  });

  it("does not depend on how the merges are grouped", () => {
    for (const [first, second, third] of triples) {
      const left = mergeProfiles(mergeProfiles(first, second), third);
      const right = mergeProfiles(first, mergeProfiles(second, third));
      const flat = mergeProfiles(first, second, third);
      expect(left).toEqual(flat);
      expect(appSet(left)).toEqual(appSet(right));
      expect(left.stacks).toEqual(right.stacks);
      expect([...left.exclude].sort()).toEqual([...right.exclude].sort());
      expect(new Set(left.custom.map((item) => JSON.stringify(item)))).toEqual(new Set(right.custom.map((item) => JSON.stringify(item))));
      expect(left.steps.map(stepKey).sort()).toEqual(right.steps.map(stepKey).sort());
    }
  });

  it("returns the first setup when the others add nothing", () => {
    for (const profile of PROFILES) {
      expect(mergeProfiles(profile)).toBe(profile);
      expect(mergeProfiles(profile, profile, createProfile({ distro: profile.distro }))).toBe(profile);
    }
  });

  it("keeps out what both left out, and lets in what one of them wants", () => {
    const without = (id: string) => removeApp(addStack(createProfile(), "full-stack"), id);
    expect(mergeProfiles(without("firefox"), without("firefox")).exclude).toEqual(["firefox"]);
    expect(mergeProfiles(without("firefox"), without("chromium")).exclude).toEqual([]);
    expect(mergeProfiles(createProfile(), without("firefox")).exclude).toEqual(["firefox"]);
  });
});

describe("retarget", () => {
  it("there and back is the same setup", () => {
    for (const profile of PROFILES) {
      expect(retarget(profile, profile.distro)).toBe(profile);
      for (const distro of DISTRO_IDS) expect(retarget(retarget(profile, distro), profile.distro)).toEqual(profile);
    }
  });
});

describe("isEmptySetup", () => {
  it("only counts what would be done", () => {
    expect(isEmptySetup(createProfile({ name: "Named" }))).toBe(true);
    expect(isEmptySetup(createProfile({ stacks: ["from-the-future"] }))).toBe(true);
    expect(isEmptySetup(createProfile({ stacks: ["base"] }))).toBe(false);
    expect(isEmptySetup(createProfile({ steps: [{ type: "group", name: "x" }] }))).toBe(false);
    const everything = getStack("base")?.apps.reduce(removeApp, createProfile({ stacks: ["base"] })) ?? createProfile();
    expect(isEmptySetup(everything)).toBe(true);
  });
});
