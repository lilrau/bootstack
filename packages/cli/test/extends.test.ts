import { createPlan, createProfile, decodeProfile, mergeProfiles, parseProfile, shareTokenFrom, type Profile, type ProfileInput } from "@bootstack/core";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileWriter } from "../src/tui/run";
import { initialState, type Effect, type Event, type State } from "../src/tui/state";
import { update } from "../src/tui/update";
import { render } from "../src/tui/view";
import { json, Lab, serve } from "./lab";

const lab = new Lab();
const { bootstack } = lab;
afterAll(() => lab.remove());

type Written = Partial<ProfileInput> & { extends?: string | string[] };
const write = (name: string, setup: Written) => lab.write(name, { version: 1, ...setup });

const BASE: Written = {
  name: "Every machine",
  distro: "debian",
  stacks: ["base"],
  apps: [{ id: "vlc", source: "flatpak" }],
  custom: [{ manager: "native", name: "cowsay" }],
  steps: [{ type: "command", run: "echo from-base" }, { type: "shell", shell: "zsh" }],
};
const LAPTOP: Written = { name: "Laptop", extends: "../base.json", exclude: ["git", "cowsay"], apps: [{ id: "jq" }], steps: [{ type: "shell", shell: "fish" }] };
/** What the two are together. */
const COMPLETE = createProfile({
  name: "Laptop",
  distro: "debian",
  stacks: ["base"],
  exclude: ["git"],
  apps: [{ id: "jq" }, { id: "vlc", source: "flatpak" }],
  steps: [{ type: "command", run: "echo from-base" }, { type: "shell", shell: "fish" }],
});

const parsed = (text: string): Profile => {
  const result = parseProfile(text);
  if (!result.ok) throw new Error(`${JSON.stringify(result.errors)}\n${text}`);
  const { $schema: _schema, ...profile } = result.profile;
  return profile;
};
const names = (profile: Profile) => createPlan(profile).items.map((item) => item.name);

beforeAll(() => {
  mkdirSync(lab.path("machines"));
  write("base.json", BASE);
  write("machines/laptop.json", LAPTOP);
  lab.write("complete.json", COMPLETE);
});

describe("setups joined with a plus sign", () => {
  const profileOf = async (input: string, options: string[] = []) => parsed((await bootstack(["merge", input, "minimal", ...options])).stdout);
  const plan = async (input: string, options: string[] = []) => json<{ profileName: string; distro: string; items: { name: string }[] }>(await bootstack(["plan", input, "--json", ...options]));

  it("are merged, and the first one wins", async () => {
    write("work.json", { name: "Work", distro: "fedora", apps: [{ id: "vlc", source: "native" }, { id: "slack" }], steps: [{ type: "shell", shell: "bash" }] });
    const [base, work] = [parsed(lab.read("base.json")), parsed(lab.read("work.json"))];
    const joined = await plan("base.json+work.json");
    expect(joined).toMatchObject({ profileName: "Every machine", distro: "debian" });
    expect(joined.items.map((item) => item.name)).toEqual(names(mergeProfiles(base, work)));
    expect(await plan("work.json+base.json")).toMatchObject({ profileName: "Work", distro: "fedora" });
  });

  it("may be files, links, addresses and stacks in any order", async () => {
    const link = (await bootstack(["share", "machines/laptop.json"])).stdout.trim();
    await serve({ "/a+b/tools.json": { type: "application/json", content: JSON.stringify({ version: 1, distro: "arch", apps: [{ id: "htop" }] }) } }, async (origin) => {
      const { items, distro, profileName } = await plan(`gaming+${link}+${origin}/a+b/tools.json+base.json`);
      expect(items.map((item) => item.name)).toEqual(expect.arrayContaining(["Steam", "jq", "htop", "cowsay"]));
      // A stack has no distro of its own, so the first setup that has one decides.
      expect({ distro, profileName }).toEqual({ distro: "debian", profileName: "Gaming" });
    });
  });

  it("keep stacks next to each other together", async () => {
    write("fedora.json", { distro: "fedora" });
    expect(await plan("base+gaming+fedora.json")).toMatchObject({ profileName: "Base + Gaming", distro: "fedora" });
    expect(await profileOf("base+gaming+fedora.json")).toMatchObject({ stacks: ["base", "gaming", "minimal"] });
  });

  it("take the order of sources from the first setup, because a stack has none", async () => {
    write("no-flatpak.json", { distro: "debian", preferences: { sources: ["native", "vendor"] } });
    for (const input of [["gaming+no-flatpak.json"], ["no-flatpak.json+gaming"], ["gaming", "no-flatpak.json"], ["no-flatpak.json", "gaming"]]) {
      const { stdout, stderr } = await bootstack(["merge", ...input], { machine: "fedora" });
      expect(stderr).not.toContain("Kept the source order");
      const profile = parsed(stdout);
      expect(profile.distro).toBe("debian");
      expect(profile).toMatchObject({ stacks: ["gaming"], preferences: { sources: ["native", "vendor"] } });
      expect(new Set(createPlan(profile).items.flatMap((item) => item.resolution?.source ?? []))).not.toContain("flatpak");
    }
  });

  it("may start with stdin, and may be in the home folder", async () => {
    const input = lab.read("base.json");
    expect((await bootstack(["plan", "-+gaming", "--json"], { input })).stdout).toContain('"Every machine"');
    const twice = await bootstack(["plan", "-+-"], { input });
    expect({ status: twice.status, stderr: twice.stderr }).toMatchObject({ status: 2, stderr: expect.stringContaining("Only one setup can come from stdin") });
    const option = await bootstack(["plan", "-g"]);
    expect({ status: option.status, stderr: option.stderr }).toMatchObject({ status: 2, stderr: expect.stringContaining("Unknown option") });

    const env = { HOME: lab.path("machines") };
    expect((await bootstack(["plan", "no-flatpak.json+~/laptop.json", "--json"], { env })).stdout).toContain('"jq"');
    expect((await bootstack(["plan", "no-flatpak.json+~/nope.json"], { env })).stderr).toContain("machines/nope.json does not exist");
  });

  it("do not get in the way of a plus sign in a name", async () => {
    write("c++.json", { name: "C++", distro: "arch", apps: [{ id: "cmake" }] });
    write("base+gaming", { name: "A file", distro: "arch" });
    expect(await plan("c++.json")).toMatchObject({ profileName: "C++" });
    expect((await plan("base.json+c++.json")).items.map((item) => item.name)).toContain("CMake");
    expect(await plan("c++.json+gaming")).toMatchObject({ profileName: "C++" });
    expect(await plan("base+gaming")).toMatchObject({ profileName: "A file" });
    expect(await plan("#stacks=base+gaming&distro=fedora")).toMatchObject({ profileName: "Base + Gaming", distro: "fedora" });
    const afterLink = await plan("#stacks=base&distro=fedora+c++.json");
    expect(afterLink.distro).toBe("fedora");
    expect(afterLink.items.map((item) => item.name)).toContain("CMake");
  });

  it.each([
    ["base.json+gamign", 'There is no stack called "gamign"', "Did you mean: gaming"],
    ["base.json+nope.json", "nope.json does not exist", ""],
    ["nope.json+base.json", "nope.json does not exist", ""],
    ["one.json+two.json", "one.json does not exist", ""],
    ["my+setup.json", "my+setup.json does not exist", ""],
    ["base.json+", "nothing next to a plus sign in base.json+", ""],
    ["base.json+machines", "machines is a folder, not a file", ""],
  ])("name the part that is wrong in %s", async (input, message, hint) => {
    const { status, stderr } = await bootstack(["plan", input]);
    expect(status).toBe(4);
    expect(stderr).toContain(message);
    expect(stderr).toContain(hint);
  });

  it("say which of them a problem is in", async () => {
    write("future.json", { distro: "arch", stacks: ["from-the-future"] });
    lab.write("broken.json", "{");
    expect((await bootstack(["plan", "base.json+future.json"])).stderr).toContain('warning: future.json: stacks[0]: "from-the-future"');
    const broken = await bootstack(["plan", "base.json+broken.json"]);
    expect(broken.status).toBe(4);
    expect(broken.stderr).toContain("The setup from broken.json is not valid");
  });
});

describe("a setup that builds on another", () => {
  const laptop = "machines/laptop.json";

  it("is complete wherever it is read", async () => {
    expect(parsed((await bootstack(["merge", laptop])).stdout)).toEqual(COMPLETE);
    // Hints repeat the name of the file, the summary has the time it took, and some say what the setup builds on. Nothing else may differ.
    const outcome = async (args: string[], setup: string) => {
      const { status, stdout, stderr } = await bootstack(args);
      const said = stderr.replace(/^.* builds on .* The result is complete, .*\n/m, "");
      return JSON.stringify({ status, stdout, stderr: said }).replaceAll(setup, "<setup>").replace(/Summary \d+m \d+s/, "Summary");
    };
    const same = async (args: (setup: string) => string[]) => expect(await outcome(args(laptop), laptop)).toBe(await outcome(args("complete.json"), "complete.json"));
    await same((setup) => ["plan", setup, "--json"]);
    await same((setup) => ["generate", setup]);
    await same((setup) => ["share", setup]);
    await same((setup) => ["readme", setup]);
    await same((setup) => ["diff", setup, "--json"]);
    await same((setup) => ["diff", setup, "base.json", "--json"]);
    await same((setup) => ["apply", setup, "--dry-run", "--no-log"]);
    await same((setup) => ["doctor", setup, "--json"]);
  });

  it("leaves home without its bases", async () => {
    const link = shareTokenFrom((await bootstack(["share", laptop])).stdout) ?? "";
    expect(decodeProfile(link)).toMatchObject({ ok: true, profile: { name: "Laptop", stacks: ["base"], exclude: ["git"], apps: COMPLETE.apps } });
    expect((await bootstack(["bundle", laptop, "-o", lab.path("bundle")])).status).toBe(0);
    expect(parsed(lab.read("bundle/setup.json"))).toEqual(COMPLETE);
  });

  it("finds its bases from its own folder, from stdin from the current one, and from home with ~", async () => {
    write("on-stdin.json", { extends: "base.json" });
    expect((await bootstack(["plan", "-"], { input: lab.read("on-stdin.json") })).stdout).toContain("cowsay");
    lab.write("debian/home/mine.json", { version: 1, distro: "debian", apps: [{ id: "htop" }] });
    write("machines/home.json", { extends: "~/mine.json" });
    expect((await bootstack(["plan", "machines/home.json"])).stdout).toContain("htop");
  });

  it("is checked with everything it builds on", async () => {
    write("desktop.json", { name: "Desktop", extends: ["machines/laptop.json", "work.json"] });
    write("work.json", { name: "Work", distro: "fedora" });
    const { status, stdout } = await bootstack(["validate", "desktop.json"]);
    expect(status).toBe(0);
    expect(stdout).toContain("desktop.json: valid setup");
    expect(stdout).toMatch(/\nBuilds on\n {2}machines\/laptop\.json +Laptop\n {4}base\.json +Every machine\n {2}work\.json +Work\n/);
    expect(json(await bootstack(["validate", "desktop.json", "--json"]))).toMatchObject({
      valid: true,
      bases: [{ file: "machines/laptop.json", bases: [{ file: "base.json", name: "Every machine", bases: [] }] }, { file: "work.json" }],
    });
    expect((await bootstack(["validate", "base.json"])).stdout).not.toContain("Builds on");
  });

  it("says what is wrong with a base and who asked for it", async () => {
    write("a.json", { extends: "b.json" });
    write("b.json", { extends: "missing.json" });
    const missing = `b.json: extends: ${lab.path("missing.json")} does not exist`;
    const planned = await bootstack(["plan", "a.json"]);
    expect(planned.status).toBe(4);
    expect(planned.stderr).toBe(`error: The setup from a.json is not valid\n  ${missing}\n`);
    expect((await bootstack(["doctor", "a.json"])).stdout.replace(/\s+/g, " ")).toContain(missing);
    expect(json(await bootstack(["validate", "a.json", "--json"]))).toEqual({ valid: false, errors: [{ file: "b.json", path: "extends", message: `${lab.path("missing.json")} does not exist` }] });

    write("b.json", { extends: "a.json" });
    expect((await bootstack(["validate", "a.json"])).stdout).toContain("b.json: extends: Setups cannot build on each other in a circle: a.json > b.json > a.json");
    write("b.json", { extends: "gaming" });
    expect((await bootstack(["validate", "a.json"])).stdout).toContain('To use the stack, put "gaming" under "stacks"');
    write("b.json", { extends: "#apps=git" });
    expect((await bootstack(["validate", "a.json"])).stdout).toContain("A share link never changes, so nothing can build on it. Save it as a file first: ");
  });
});

describe("bases on the web", () => {
  const file = (setup: Written) => ({ type: "application/json", content: JSON.stringify({ version: 1, ...setup }) });

  it("work for a file, without their commands", async () => {
    await serve({ "/base.json": file(BASE) }, async (origin) => {
      write("web.json", { extends: `${origin}/base.json`, steps: [{ type: "command", run: "echo mine" }] });
      const { stdout, stderr } = await bootstack(["generate", "web.json"]);
      expect(stdout).toContain("cowsay");
      expect(stdout).toContain("echo mine");
      expect(stdout).not.toContain("from-base");
      expect(stderr).toContain(`warning: ${origin}/base.json: steps: Left out a command`);
    });
  });

  it("are found from where the setup really is, after a redirect", async () => {
    const files = { "/s/short": { redirect: "/setups/v2/laptop.json" }, "/setups/v2/laptop.json": file({ extends: "./common.json" }), "/setups/v2/common.json": file(BASE) };
    await serve(files, async (origin) => {
      write("short.json", { extends: `${origin}/s/short` });
      for (const input of [`${origin}/s/short`, "short.json"]) expect((await bootstack(["plan", input])).stdout).toContain("cowsay");
    });
  });

  it("that break off half way are named, like any other that cannot be read", async () => {
    await serve({ "/half.json": { broken: '{"version":1,' } }, async (origin) => {
      write("half.json", { extends: `${origin}/half.json` });
      for (const input of [`${origin}/half.json`, "half.json"]) {
        const { status, stderr, stdout } = await bootstack(["plan", input]);
        expect({ status, stdout }).toEqual({ status: 4, stdout: "" });
        expect(stderr).toContain(`Could not download ${origin}/half.json`);
        expect(stderr).not.toContain("node:internal");
      }
    });
  });

  it("are the only ones a downloaded setup can have", async () => {
    const secret = write("secret.json", { distro: "debian", custom: [{ manager: "native", name: "secret" }] });
    const files = {
      "/setups/laptop.json": file({ extends: "../base.json" }),
      "/base.json": file(BASE),
      "/path.json": file({ extends: secret }),
      "/file.json": file({ extends: `file://${secret}` }),
    };
    await serve(files, async (origin) => {
      expect((await bootstack(["plan", `${origin}/setups/laptop.json`])).stdout).toContain("cowsay");
      for (const [name, message] of [["path", "HTTP 404"], ["file", "is not a web address"]]) {
        const { status, stdout, stderr } = await bootstack(["plan", `${origin}/${name}.json`]);
        expect({ status, stdout }).toEqual({ status: 4, stdout: "" });
        expect(stderr).toContain(message);
      }
    });
    const link = `https://example.com/dashboard#setup=1.${Buffer.from("not a setup").toString("base64url")}`;
    expect((await bootstack(["plan", link])).status).toBe(4);
  });
});

describe("writing a setup", () => {
  it("puts everything into one file with merge, and says so", async () => {
    const { status, stderr } = await bootstack(["merge", "machines/laptop.json", "-o", "all.json"]);
    expect(status).toBe(0);
    expect(parsed(lab.read("all.json"))).toEqual(COMPLETE);
    expect(stderr).toContain("machines/laptop.json builds on base.json. The result is complete, so later changes to that file do not reach it.\n");
    const nothing = await bootstack(["merge", "all.json"]);
    expect(nothing.status).toBe(2);
    expect(nothing.stderr).toContain("There is nothing to merge: all.json is complete already");
    expect((await bootstack(["merge", "all.json+gaming"])).status).toBe(0);
  });

  it.each([
    ["merge", ["merge", "own.json", "gaming"]],
    ["import", ["import", "--into", "own.json", "-"]],
    ["scan", ["scan"]],
  ])("with %s does not replace one that builds on others without their word", async (_name, args) => {
    const path = write("own.json", { name: "Own", extends: "base.json" });
    const before = readFileSync(path, "utf8");
    const refused = await bootstack([...args, "-o", "own.json"], { input: "htop\n" });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("own.json builds on base.json, and the new one would not\n  Choose another name, such as own-complete.json\n  Pass --force to replace it anyway\n");
    expect(readFileSync(path, "utf8")).toBe(before);

    const forced = await bootstack([...args, "-o", "own.json", "--force"], { input: "htop\n" });
    expect(forced.status).toBe(0);
    expect(forced.stderr).toContain("warning: own.json does not build on base.json any more. It is complete now\n");
    expect(parsed(readFileSync(path, "utf8")).distro).toBe("debian");
  });
});

describe("commands that make something else of a setup", () => {
  const COMPLETE_NOTE = "machines/laptop.json builds on base.json. The result is complete, so later changes to that file do not reach it.";

  it("say that the bases are copied", async () => {
    lab.write("list.txt", "git\n");
    expect((await bootstack(["import", "list.txt", "--into", "machines/laptop.json"])).stderr).toContain(COMPLETE_NOTE);
    expect((await bootstack(["share", "machines/laptop.json"])).stderr).toContain(COMPLETE_NOTE);
    expect((await bootstack(["share", "complete.json"])).stderr).not.toContain("builds on");
  });

  it("say when a bundle replaces a setup that builds on another", async () => {
    mkdirSync(lab.path("published"));
    write("published/setup.json", { ...LAPTOP });
    expect((await bootstack(["bundle", "complete.json", "-o", "published"])).status).toBe(1);
    expect(readFileSync(lab.path("published/setup.json"), "utf8")).toContain("extends");
    const { status, stderr } = await bootstack(["bundle", "complete.json", "-o", "published", "--force"]);
    expect(status).toBe(0);
    expect(stderr).toContain("published/setup.json does not build on ../base.json any more. It is complete now");
  });

  it("are suggested for setups joined with a plus sign", async () => {
    expect((await bootstack(["base.json+gaming"])).stderr).toContain("This is a setup. To see what it does:");
    expect((await bootstack(["base.json+nope"])).stderr).not.toContain("This is a setup");
  });
});

describe("the full-screen app", () => {
  const WHY = "own.json builds on base.json and stays as it is. Saving makes a complete setup";

  class App {
    state: State;
    effects: readonly Effect[] = [];
    constructor(options: Partial<Parameters<typeof initialState>[0]> = {}) {
      this.state = initialState({ profile: COMPLETE, path: null, apart: { path: "own-complete.json", why: WHY }, machine: null, webUrl: "https://bootstack.test", size: { columns: 100, rows: 30 }, ...options });
    }
    send(event: Event): this {
      ({ state: this.state, effects: this.effects } = update(this.state, event));
      return this;
    }
    press(keys: string): this {
      for (const key of keys.split(" ")) this.send({ type: "key", key, text: key.length === 1 ? key : "" });
      return this;
    }
    get text(): string {
      return render(this.state, { ...this.state.size, depth: 0, unicode: true }).join("\n");
    }
    /** What the open dialog says, without its frame and the screen behind it. */
    get dialog(): string {
      const lines = this.text.split("\n");
      const top = lines.findIndex((line) => line.includes("┌─ "));
      const left = lines[top]?.indexOf("┌─ ") ?? 0;
      const right = lines[top]?.indexOf("┐", left) ?? 0;
      const height = lines.slice(top).findIndex((line) => line[left] === "└");
      return lines.slice(top, top + height).map((line) => line.slice(left + 1, right).trim()).join(" ");
    }
    get writing(): Extract<Effect, { type: "write" }> {
      const [effect] = this.effects;
      if (effect?.type !== "write") throw new Error("Nothing to write");
      return effect;
    }
  }

  it("saves the complete setup next to the file, and says why", () => {
    const app = new App().press("w");
    expect(app.dialog).toContain("own-complete.json");
    expect(app.dialog).toContain(WHY);
    const { writing } = app.press("enter");
    expect(writing.files).toMatchObject([{ path: "own-complete.json" }]);
    expect(parsed(writing.files[0]?.content ?? "")).toEqual(COMPLETE);
    // From here on that is its file.
    expect(app.send({ type: "written", request: writing.request }).press("w").dialog).not.toContain("stays as it is");
    expect(app.state.path).toBe("own-complete.json");
  });

  it("asks before it replaces a file that builds on others, and offers another name first", () => {
    const path = write("own.json", { extends: ["base.json", "work.json"] });
    const before = readFileSync(path, "utf8");
    const writeFiles = fileWriter(null);
    const app = new App({ apart: { path, why: WHY } }).press("w enter");
    app.send(writeFiles(app.writing));
    expect(app.dialog).toContain("The setup there builds on base.json, work.json. This one has everything in it, so later changes to those would not reach it.");
    expect(readFileSync(path, "utf8")).toBe(before);
    app.press("enter");
    expect(app.state.dialog).toMatchObject({ kind: "path", input: { value: lab.path("own-complete.json") } });

    app.press("enter").send(writeFiles(app.writing));
    expect(existsSync(lab.path("own-complete.json"))).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(before);
  });
});
