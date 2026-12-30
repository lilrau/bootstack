import { posix } from "node:path";
import { Ajv2020 } from "ajv/dist/2020";
import { deflateSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import {
  completePath,
  completeSetup,
  createPlan,
  createProfile,
  decodeProfile,
  effectiveApps,
  LIMITS,
  mergeProfiles,
  parseProfile,
  parseSetupFile,
  profileJsonSchema,
  readImport,
  serializeProfile,
  stepKey,
  validateProfile,
  type Profile,
  type ProfileInput,
  type StepInput,
} from "../src";
import { appSet, createRandom, deepFreeze, randomProfiles } from "./random";

type Written = Partial<ProfileInput> & { extends?: string | string[] };
type Files = Record<string, Written | string>;

const isWeb = (path: string) => path.startsWith("https://");
const content = (setup: Written | string) => (typeof setup === "string" ? setup : JSON.stringify({ version: 1, ...setup }));

/** Opens the first of these files, which stand for a disk and the web. */
async function open(files: Files) {
  const reads: string[] = [];
  const [start = ""] = Object.keys(files);
  const at = (path: string) => ({ id: path, label: path, downloaded: isWeb(path) });
  const result = await completeSetup(content(files[start] ?? ""), at(start), {
    find: (name, from) => at(isWeb(name) || isWeb(from.id) ? new URL(name, isWeb(from.id) ? from.id : undefined).href : posix.join(posix.dirname(from.id), name)),
    read: async ({ id }) => {
      reads.push(id);
      const file = files[id];
      return file === undefined ? { problem: `${id} does not exist` } : { text: content(file) };
    },
  });
  return { result, reads };
}

async function complete(files: Files): Promise<Profile> {
  const { result } = await open(files);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.profile;
}

async function errors(files: Files): Promise<string[]> {
  const { result } = await open(files);
  return result.ok ? [] : result.errors.map(({ file, path, message }) => [file ?? "", path, message].join("|"));
}

const command = (run: string, more: object = {}): StepInput => ({ type: "command", run, ...more });
const named = (count: number, prefix = "p") => Array.from({ length: count }, (_, index) => ({ manager: "native" as const, name: `${prefix}${index}` }));

describe("a setup that builds on another", () => {
  it("has everything of both, and wins where they differ", async () => {
    const profile = await complete({
      "laptop.json": { extends: "./base.json", name: "Laptop", stacks: ["gaming"], apps: [{ id: "vlc", source: "native" }, { id: "gimp" }], custom: [{ manager: "snap", name: "yazi" }] },
      "base.json": {
        name: "Base",
        description: "For every machine",
        createdAt: "2026-01-31T12:00:00Z",
        distro: "fedora",
        stacks: ["base"],
        apps: [{ id: "vlc", source: "flatpak" }, { id: "gimp", source: "flatpak" }, { id: "docker" }],
        custom: [{ manager: "snap", name: "yazi", classic: true }, { manager: "native", name: "cowsay" }],
      },
    });
    expect(profile).toEqual(
      createProfile({
        name: "Laptop",
        distro: "fedora",
        stacks: ["gaming", "base"],
        apps: [{ id: "vlc", source: "native" }, { id: "gimp", source: "flatpak" }, { id: "docker" }],
        custom: [{ manager: "snap", name: "yazi" }, { manager: "native", name: "cowsay" }],
      }),
    );
  });

  it("keeps its own name and description, also when it has none", async () => {
    const base = { distro: "arch", name: "Base", description: "For every machine" } as const;
    expect(await complete({ "a.json": { extends: "b.json" }, "b.json": base })).toEqual(createProfile({ distro: "arch" }));
  });

  it("takes several bases, the earlier ones first", async () => {
    const profile = await complete({
      "laptop.json": { extends: ["base.json", "work.json"] },
      "base.json": { distro: "debian", apps: [{ id: "vlc", source: "flatpak" }] },
      "work.json": { distro: "fedora", apps: [{ id: "vlc", source: "native" }, { id: "slack" }] },
    });
    expect(profile).toMatchObject({ distro: "debian", apps: [{ id: "vlc", source: "flatpak" }, { id: "slack" }] });
  });

  it("follows the bases of its bases, each from the folder it is in", async () => {
    const { result, reads } = await open({
      "machines/laptop.json": { extends: "../shared/desktop.json", name: "Laptop" },
      "shared/desktop.json": { extends: "parts/shell.json", name: "Desktop", apps: [{ id: "firefox" }] },
      "shared/parts/shell.json": { name: "Shell", distro: "arch", apps: [{ id: "zsh" }] },
    });
    expect(result.ok && result.profile.apps.map((app) => app.id)).toEqual(["firefox", "zsh"]);
    expect(result.ok && result.bases).toEqual([{ file: "shared/desktop.json", name: "Desktop", bases: [{ file: "shared/parts/shell.json", name: "Shell", bases: [] }] }]);
    expect(reads).toEqual(["shared/desktop.json", "shared/parts/shell.json"]);
  });

  it("reads a base that several others share once, and says what is wrong with it once", async () => {
    const { result, reads } = await open({
      "laptop.json": { extends: ["work.json", "games.json"] },
      "work.json": { extends: "common.json", apps: [{ id: "slack" }] },
      "games.json": { extends: "common.json", apps: [{ id: "steam" }] },
      "common.json": { distro: "arch", stacks: ["from-the-future"] },
    });
    expect(reads).toEqual(["work.json", "common.json", "games.json"]);
    expect(result).toMatchObject({ ok: true, warnings: [{ file: "common.json", path: "stacks[0]" }], profile: { apps: [{ id: "slack" }, { id: "steam" }] } });
  });

  it("lists what a shared base builds on once, so a few files cannot fill the memory", async () => {
    const level = (depth: number) => Object.fromEntries(Array.from({ length: 4 }, (_, index) => [`${depth}-${index}.json`, depth === 6 ? { distro: "arch" as const } : { extends: Array.from({ length: 16 }, (_entry, other) => `${depth + 1}-${other % 4}.json`) }]));
    const { result } = await open({ "start.json": { extends: "0-0.json" }, ...Object.assign({}, ...Array.from({ length: 7 }, (_, depth) => level(depth))) });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const count = (bases: typeof result.bases): number => bases.reduce((sum, base) => sum + 1 + count(base.bases), 0);
    // Every file is written out once, with one line for each name in it.
    expect(count(result.bases)).toBe(1 + 21 * 16);
  });
});

describe("what a setup leaves out", () => {
  const base: Written = {
    distro: "debian",
    stacks: ["base", "gaming"],
    apps: [{ id: "vlc", source: "flatpak" }, { id: "docker" }],
    custom: [{ manager: "native", name: "cowsay" }, { manager: "apt", name: "g++" }, { manager: "flatpak", name: "org.example.Tool" }],
  };

  it("is gone, wherever a base has it from", async () => {
    const profile = await complete({ "laptop.json": { extends: "base.json", exclude: ["git", "steam", "vlc", "cowsay", "g++", "org.example.Tool"] }, "base.json": base });
    const items = createPlan(profile).items.map((item) => item.name);
    expect(items).toContain("Docker Engine");
    for (const name of ["Git", "Steam", "VLC", "cowsay", "g++", "org.example.Tool"]) expect(items).not.toContain(name);
    // What no stack brings is not there any more, so there is nothing to remember about it.
    expect(profile.exclude).toEqual(["git", "steam"]);
  });

  it("is worth a warning when nothing brings it, because that is mostly a typo", async () => {
    const { result } = await open({
      "laptop.json": { extends: "middle.json", stacks: ["base"], exclude: ["discrod", "steam", "gaming", "git", "cowsay"] },
      "middle.json": { extends: "base.json", exclude: ["steam"] },
      "base.json": base,
    });
    expect(result).toMatchObject({ ok: true, warnings: [{ path: "exclude[0]", message: 'Nothing this setup builds on has "discrod", so there is nothing to leave out' }, { path: "exclude[2]" }] });
  });

  it("stays out when it comes from a base of a base, or from two of them", async () => {
    const profile = await complete({
      "laptop.json": { extends: ["a.json", "b.json"], exclude: ["steam", "vlc"] },
      "a.json": { extends: "base.json" },
      "b.json": { distro: "arch", apps: [{ id: "steam" }] },
      "base.json": base,
    });
    expect(effectiveApps(profile).map((app) => app.id)).toEqual(expect.not.arrayContaining(["steam", "vlc"]));
  });

  it("comes back when the setup itself asks for it, without the source of the base", async () => {
    const profile = await complete({ "laptop.json": { extends: "base.json", exclude: ["vlc"], apps: [{ id: "vlc" }] }, "base.json": base });
    expect(profile.apps.find((app) => app.id === "vlc")).toEqual({ id: "vlc" });
  });

  it("in a base does not count against the setup", async () => {
    const profile = await complete({
      "laptop.json": { extends: "base.json", apps: [{ id: "steam" }] },
      "base.json": { distro: "debian", stacks: ["gaming"], exclude: ["steam", "discord"] },
    });
    const ids = effectiveApps(profile).map((app) => app.id);
    expect(ids).toContain("steam");
    expect(ids).not.toContain("discord");
  });
});

describe("distro and preferences", () => {
  const files: Files = {
    "laptop.json": { extends: "base.json" },
    "base.json": { extends: "common.json", preferences: { aurHelper: "paru" } },
    "common.json": { distro: "arch", preferences: { aurHelper: "yay", sources: ["native", "aur"] } },
  };

  it("come from the closest setup that names them, one by one", async () => {
    expect(await complete(files)).toMatchObject({ distro: "arch", preferences: { aurHelper: "paru", sources: ["native", "aur"] } });
    const own: Written = { extends: "base.json", distro: "fedora", preferences: { sources: ["flatpak"] } };
    expect(await complete({ ...files, "laptop.json": own })).toMatchObject({ distro: "fedora", preferences: { aurHelper: "paru", sources: ["flatpak"] } });
  });

  it("count as named when they repeat a default", async () => {
    expect(await complete({ ...files, "laptop.json": { extends: "base.json", preferences: { aurHelper: "auto" } } })).toMatchObject({ preferences: { aurHelper: "auto", sources: ["native", "aur"] } });
  });

  it("of an earlier base win, but only the ones it names", async () => {
    const profile = await complete({
      "laptop.json": { extends: ["a.json", "b.json"] },
      "a.json": { distro: "debian" },
      "b.json": { distro: "arch", preferences: { aurHelper: "yay" } },
    });
    expect(profile).toMatchObject({ distro: "debian", preferences: { aurHelper: "yay" } });
  });
});

describe("steps", () => {
  it("of the bases run first, and one that both have is done as the setup says", async () => {
    const profile = await complete({
      "laptop.json": { extends: ["a.json", "b.json"], steps: [command("own"), { type: "shell", shell: "fish" }, command("first", { name: "Mine" })] },
      "a.json": { distro: "debian", steps: [command("first"), { type: "shell", shell: "zsh" }] },
      "b.json": { distro: "debian", steps: [{ type: "shell", shell: "bash" }, command("second")] },
    });
    expect(profile.steps).toEqual([command("first", { name: "Mine" }), { type: "shell", shell: "fish" }, command("second"), command("own")]);
  });
});

describe("the complete setup", () => {
  it("has what a merge has, for any two setups, and needs no other file", async () => {
    const profiles = randomProfiles(240);
    const random = createRandom(7);
    for (const own of profiles.slice(0, 120)) {
      const base = random.pick(profiles.slice(120));
      const { exclude: _exclude, ...rest } = own;
      const profile = deepFreeze(await complete({ "own.json": { ...rest, extends: "base.json" }, "base.json": base }));
      const merged = mergeProfiles({ ...own, exclude: [] }, base);
      expect(appSet(profile)).toEqual(appSet(merged));
      expect(profile.custom).toEqual(merged.custom);
      expect(profile.steps.map(stepKey).sort()).toEqual(merged.steps.map(stepKey).sort());
      expect(profile).toMatchObject({ name: own.name, distro: own.distro, preferences: own.preferences });

      const text = serializeProfile(profile);
      expect(Object.keys(JSON.parse(text) as object)).not.toContain("extends");
      expect(parseProfile(text)).toMatchObject({ ok: true, profile });
    }
  });

  it("never has what the setup leaves out", async () => {
    for (const [index, base] of randomProfiles(120, 3).entries()) {
      const exclude = createRandom(index).sample([...effectiveApps(base).map((app) => app.id), ...base.custom.map((item) => item.name)].filter((name) => /\w$/.test(name)), 4);
      const profile = await complete({ "own.json": { extends: "base.json", exclude: [...new Set(exclude)] }, "base.json": base });
      const left = [...effectiveApps(profile).map((app) => app.id), ...profile.custom.map((item) => item.name)];
      expect(left.filter((name) => exclude.includes(name))).toEqual([]);
    }
  });

  it("is the setup itself when it builds on nothing", async () => {
    const [profile = createProfile()] = randomProfiles(1, 9);
    expect(await open({ "own.json": profile })).toEqual({ result: { ok: true, profile, warnings: [], bases: [] }, reads: [] });
  });
});

describe("problems", () => {
  it("name the file that asks for a base that is not there", async () => {
    expect(await errors({ "a.json": { extends: "b.json" } })).toEqual(["|extends|b.json does not exist"]);
    expect(await errors({ "a.json": { extends: "b.json" }, "b.json": { extends: "c.json" } })).toEqual(["b.json|extends|c.json does not exist"]);
  });

  it("of a base say where they are", async () => {
    const files: Files = { "a.json": { extends: "b.json" }, "b.json": '{"version":1,"distro":"arch","apps":[{"id":"git","source":"brew"}],"color":"red"}' };
    expect(await errors(files)).toEqual(["b.json|apps[0].source|Must be one of: native, vendor, flatpak, aur, snap, script", 'b.json||Unknown field "color"']);
    expect((await errors({ ...files, "b.json": "{" }))[0]).toMatch(/^b\.json\|\|The file is not valid JSON/);
    expect((await errors({ ...files, "b.json": {} }))[0]).toMatch(/^b\.json\|distro\|/);
  });

  it("of the setup itself come before any other file is read", async () => {
    const { result, reads } = await open({ "a.json": '{"version":1,"extends":"b.json","apps":{}}' });
    expect(result).toEqual({ ok: false, errors: [{ path: "apps", message: "Must be a list" }] });
    expect(reads).toEqual([]);
  });

  it("show the whole circle, and nothing that only leads to it", async () => {
    expect(await errors({ "a.json": { extends: "a.json" } })).toEqual(["|extends|Setups cannot build on each other in a circle: a.json > a.json"]);
    const circle: Files = { "start.json": { extends: "a.json" }, "a.json": { extends: "b.json" }, "b.json": { extends: "c/../a.json" } };
    expect(await errors(circle)).toEqual(["b.json|extends|Setups cannot build on each other in a circle: a.json > b.json > a.json"]);
  });

  it("stop a chain that is too long and a setup of too many files", async () => {
    const chain = (length: number): Files => Object.fromEntries(Array.from({ length }, (_, index) => [`${index}.json`, index === length - 1 ? { distro: "arch" } : { extends: `${index + 1}.json` }]));
    expect(await errors(chain(LIMITS.depth))).toEqual([]);
    expect((await errors(chain(LIMITS.depth + 1)))[0]).toMatch(/^7\.json\|extends\|At most 8 setups can build on each other in a row, and these are more: 0\.json > 1\.json .* > 8\.json$/);

    const wide = (count: number): Files => {
      const names = Array.from({ length: count - 3 }, (_, index) => `part-${index}.json`);
      const half = Math.ceil(names.length / 2);
      return {
        "start.json": { extends: ["left.json", "right.json"] },
        "left.json": { extends: names.slice(0, half) },
        "right.json": { extends: names.slice(half) },
        ...Object.fromEntries(names.map((name) => [name, { distro: "arch" }])),
      };
    };
    expect(await errors(wide(LIMITS.bases))).toEqual([]);
    expect(await errors(wide(LIMITS.bases + 1))).toEqual([`right.json|extends|A setup can be made of at most ${LIMITS.bases} files, and part-29.json is one more`]);
  });

  it("refuse more than a setup holds instead of losing some of it", async () => {
    const files = (own: Written, base: Written) => ({ "a.json": { extends: "b.json", ...own }, "b.json": { distro: "arch", ...base } }) as const;
    expect(await errors(files({ custom: named(1500, "a") }, { custom: named(1500, "b") }))).toEqual(["|extends|Together they have 3000 packages, and a setup holds at most 2000"]);
    expect(await errors(files({ custom: named(2000) }, { custom: named(2000) }))).toEqual([]);
    const steps = (prefix: string) => ({ steps: Array.from({ length: 60 }, (_, index) => command(`${prefix}${index}`)) });
    expect(await errors(files(steps("a"), steps("b")))).toEqual(["|extends|Together they have 120 steps, and a setup holds at most 100"]);
    const stacks = (prefix: string) => ({ stacks: Array.from({ length: 20 }, (_, index) => `${prefix}${index}`) });
    expect(await errors(files(stacks("a"), stacks("b")))).toEqual(["|extends|Together they have 40 stacks, and a setup holds at most 32"]);
  });
});

describe("setups from the web", () => {
  const steps = [command("echo hi"), { type: "shell", shell: "zsh" } as const];

  it("bring no commands along, while the ones in the own file stay", async () => {
    const { result } = await open({ "own.json": { extends: "https://example.com/base.json", steps: [command("mine")] }, "https://example.com/base.json": { distro: "arch", steps } });
    expect(result).toMatchObject({
      ok: true,
      profile: { steps: [{ type: "shell" }, { run: "mine" }] },
      warnings: [{ file: "https://example.com/base.json", path: "steps", message: "Left out a command: downloads may not run code. To keep everything, save the file and read it first" }],
    });
  });

  it("find their bases next to them", async () => {
    const { result, reads } = await open({ "https://example.com/a/own.json": { extends: "../base.json", steps }, "https://example.com/base.json": { distro: "arch" } });
    expect(reads).toEqual(["https://example.com/base.json"]);
    expect(result).toMatchObject({ ok: true, profile: { distro: "arch", steps: [{ type: "shell" }] } });
  });
});

describe("where there is only one file", () => {
  const text = JSON.stringify({ version: 1, name: "Laptop", extends: ["./base.json", "work.json"] });
  const message =
    'This setup builds on "./base.json" and 1 more, which cannot be opened from here. For a complete setup, run: bootstack merge my-setup.json -o complete.json. For a link, run: bootstack share my-setup.json';

  it("says what is missing and how to get a complete setup or a link", () => {
    const refusal = { ok: false, errors: [{ path: "", message }] };
    expect(parseProfile(text)).toEqual(refusal);
    expect(validateProfile(JSON.parse(text))).toEqual(refusal);
    // What the web app does with a file or a paste.
    expect(readImport(text, "arch")).toEqual({ kind: "setup", result: refusal });
    const token = `1.${Buffer.from(deflateSync(strToU8(text))).toString("base64url")}`;
    expect(decodeProfile(token)).toEqual(refusal);
  });

  it("keeps the commands in sight after a long name, and other problems first", () => {
    const long = parseProfile(JSON.stringify({ version: 1, extends: "x".repeat(400) }));
    expect(!long.ok && long.errors[0]?.message).toMatch(/xxx…", which .* bootstack share my-setup\.json$/);
    expect(parseProfile('{"version":1,"extends":"a.json","apps":{}}')).toEqual({ ok: false, errors: [{ path: "apps", message: "Must be a list" }] });
  });
});

describe("the field in the format", () => {
  it("means the same to an editor and to the parser", () => {
    const check = new Ajv2020({ formats: { "date-time": true } }).compile(profileJsonSchema());
    const cases: [object, boolean][] = [
      [{ extends: "./base.json" }, true],
      [{ extends: ["base.json", "https://example.com/work.json"], distro: "arch" }, true],
      [{ extends: "base.json", exclude: ["git", "g++", "org.example.Tool"] }, true],
      [{}, false],
      [{ extends: [] }, false],
      [{ extends: "" }, false],
      [{ extends: " " }, false],
      [{ extends: null, distro: "arch" }, false],
      [{ extends: [1] }, false],
      [{ extends: "a\nb" }, false],
      [{ extends: Array.from({ length: LIMITS.extends + 1 }, (_, index) => `${index}.json`) }, false],
      [{ extends: "base.json", distro: "windows" }, false],
      [{ extends: "base.json", exclude: ["a b"] }, false],
    ];
    for (const [fields, fine] of cases) {
      const setup = { version: 1, ...fields };
      expect([check(setup), parseSetupFile(JSON.stringify(setup)).ok], JSON.stringify(fields)).toEqual([fine, fine]);
    }
    const wrong = parseSetupFile('{"version":1,"extends":[]}');
    expect(wrong).toEqual({ ok: false, errors: [{ path: "extends", message: "Must be the name of a setup file or its address, or a list of up to 16 of them" }] });
  });
});

it.each([
  ["laptop.json", "laptop-complete.json"],
  ["../my.machines/work.v2.json", "../my.machines/work.v2-complete.json"],
  ["my.machines/laptop", "my.machines/laptop-complete"],
])("puts the complete version of %s next to it", (path, expected) => {
  expect(completePath(path)).toBe(expected);
});
