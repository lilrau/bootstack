import { addStack, buildShareUrl, createPlan, createProfile, decodeProfile, DISTRO_IDS, encodeProfile, parseProfile, SERVICES, shareTokenFrom, STACKS, type DistroId, type Profile, type ProfileInput } from "@bootstack/core";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, Lab, serve } from "./lab";

const lab = new Lab();
const { bootstack } = lab;
afterAll(() => lab.remove());

type Setup = Partial<ProfileInput>;
const text = (setup: Setup) => JSON.stringify({ version: 1, distro: "debian", ...setup });
const ESCAPE = "\u001b[";

/** Four packages, one of them only on Flathub. */
const TEST: Setup = { name: "Test", apps: [{ id: "git" }, { id: "jq" }, { id: "spotify" }], custom: [{ manager: "native", name: "cowsay" }] };
/** One step of every kind that works everywhere. */
const STEPS: Setup["steps"] = [
  { type: "group", name: "docker" },
  { type: "service", name: "my-daemon" },
  { type: "shell", shell: "zsh" },
  { type: "command", name: "Say hello", run: "echo hello" },
];

let setup: string;
let withSteps: string;
beforeAll(() => {
  setup = lab.write("setup.json", text(TEST));
  withSteps = lab.write("steps.json", text({ name: "With steps", apps: [{ id: "git" }], steps: STEPS }));
});

const parsed = (content: string): Profile => {
  const result = parseProfile(content);
  if (!result.ok) throw new Error(`${JSON.stringify(result.errors)}\n${content}`);
  return result.profile;
};

describe("help and usage", () => {
  const commands = ["ui", "plan", "generate", "import", "merge", "validate", "diff", "apply", "scan", "doctor", "share", "readme", "bundle", "stacks", "search", "info", "schema", "completion"];

  it("explains itself, by purpose", async () => {
    const help = await bootstack(["--help"]);
    expect(help.status).toBe(0);
    for (const group of ["Build", "This machine", "Share", "Catalog", "Other", "A setup can be"]) expect(help.stdout).toContain(`\n${group}\n`);
    for (const name of commands) expect(help.stdout).toMatch(new RegExp(`^  ${name} +\\S`, "m"));
    expect((await bootstack(["help"])).stdout).toBe(help.stdout);
    expect((await bootstack(["--version"])).stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
  });

  it.each(commands)("documents %s", async (name) => {
    const command = await bootstack([name, "--help"]);
    expect(command.status).toBe(0);
    expect(command.stdout).toContain(`Usage: bootstack ${name}`);
    expect(command.stdout).toContain("Examples\n");
    expect((await bootstack(["help", name])).stdout).toBe(command.stdout);
  });

  it.each([
    [[]],
    [["nope"]],
    [["help", "nope"]],
    [["ui"]],
    [["plan"]],
    [["plan", "a", "b"]],
    [["plan", "gaming", "--nope"]],
    [["plan", "gaming", "--distro", "windows"]],
    [["apply", "gaming", "--json"]],
    [["apply", "gaming", "--log", "a", "--no-log"]],
    [["search", "--category", "nope"]],
    [["diff", "-", "-"]],
    [["merge", "gaming"]],
    [["bundle", "gaming"]],
    [["import", "--replace", "-"]],
    [["completion"]],
    [["completion", "powershell"]],
    [["scan", "--name", "a\nb"]],
  ])("exits with 2 on wrong usage: %j", async (args) => {
    expect((await bootstack(args)).status).toBe(2);
  });

  it("guesses what was meant", async () => {
    expect((await bootstack(["pln"])).stderr).toContain("Did you mean: plan");
    expect((await bootstack(["aplpy"])).stderr).toContain("Did you mean: apply");
    expect((await bootstack(["plan", "gamign"])).stderr).toContain("Did you mean: gaming");
    expect((await bootstack(["plan", "base+gamign"])).stderr).toContain('no stack called "gamign"');
    expect((await bootstack(["plan", "gaming", "--distor", "arch"])).stderr).toContain("Did you mean: --distro");
    expect((await bootstack(["plan", "gaming", "--distro", "manjro"])).stderr).toContain("Did you mean: manjaro");
    expect((await bootstack(["setup.json"])).stderr).toContain("bootstack plan setup.json");
    expect((await bootstack(["info", "vscodee"])).stderr).toContain("Did you mean: vscode");
  });

  it("says that the full-screen app needs a terminal", async () => {
    const { stderr } = await bootstack(["ui", setup]);
    expect(stderr).toContain("needs a terminal");
  });
});

describe("setup inputs", () => {
  const plan = async (input: string, options: string[] = [], stdin = "") => json<{ profileName: string; distro: string; items: { id: string }[]; steps: unknown[] }>(await bootstack(["plan", input, "--json", ...options], { input: stdin }));

  it("reads the same setup from a file, stdin, a share link and an address", async () => {
    const direct = (await bootstack(["generate", setup])).stdout;
    expect(direct).toContain("# BootStack setup: Test\n");
    expect((await bootstack(["generate", "-"], { input: text(TEST) })).stdout).toBe(direct);

    const link = (await bootstack(["share", setup])).stdout.trim();
    expect(link).toMatch(/^https:\/\/bootstack\.vercel\.app\/dashboard#setup=2\./);
    expect((await bootstack(["generate", link])).stdout).toBe(direct);
    expect((await bootstack(["generate", link.slice(link.indexOf("#"))])).stdout).toBe(direct);

    const files = { "/setup.json": { type: "application/json", content: text(TEST) }, "/page": { type: "text/html; charset=utf-8", content: "<html>" } };
    await serve(files, async (origin) => {
      expect((await bootstack(["generate", `${origin}/setup.json`])).stdout).toBe(direct);
      const missing = await bootstack(["generate", `${origin}/other.json`]);
      expect(missing.status).toBe(4);
      expect(missing.stderr).toContain("HTTP 404");
      const page = await bootstack(["generate", `${origin}/page`]);
      expect(page.status).toBe(4);
      expect(page.stderr).toContain("is a web page");
    });
  });

  it.each(["gaming", "preset:gaming", "stack:gaming"])("accepts the stack %s", async (input) => {
    const result = await plan(input);
    expect(result).toMatchObject({ profileName: "Gaming", distro: "debian" });
    expect(result.items).toHaveLength(STACKS.find((stack) => stack.id === "gaming")?.apps.length ?? 0);
  });

  it("combines stacks, names the setup after them and installs shared apps once", async () => {
    const { profileName, items } = await plan("base+full-stack+gaming", ["--distro", "arch"]);
    expect(profileName).toBe("Base + Full-stack dev + Gaming");
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["wget", "docker", "steam"]));
    const shared = decodeProfile(shareTokenFrom((await bootstack(["share", "base+full-stack+gaming"])).stdout) ?? "");
    expect(shared).toMatchObject({ ok: true, profile: { stacks: ["base", "full-stack", "gaming"], apps: [] } });
  });

  it("finds a name for any number of stacks", async () => {
    const { profileName } = await plan(STACKS.map((stack) => stack.id).join("+"));
    expect(profileName.length).toBeLessThanOrEqual(80);
    expect(profileName).toMatch(/ and \d+ more$/);
  });

  it("prefers a file over a stack of the same name, unless it has the prefix", async () => {
    lab.write("minimal", text({ name: "My own" }));
    expect((await plan("minimal")).profileName).toBe("My own");
    expect((await plan("stack:minimal")).profileName).toBe("Minimal");
  });

  it("keeps commands from files and stdin, and drops those from links and downloads", async () => {
    const content = text({ name: "With steps", steps: STEPS });
    expect((await plan(withSteps)).steps).toHaveLength(4);
    expect((await plan("-", [], content)).steps).toHaveLength(4);

    const shared = await bootstack(["share", withSteps]);
    expect(shared.stderr).toContain("Left out a command");
    expect((await plan(shared.stdout.trim())).steps).toHaveLength(3);

    // A link made by somebody else's tool may still contain one.
    await serve({ "/setup.json": { type: "application/json", content } }, async (origin) => {
      const downloaded = await bootstack(["plan", `${origin}/setup.json`, "--json"]);
      expect(json<{ steps: unknown[] }>(downloaded).steps).toHaveLength(3);
      expect(downloaded.stderr).toContain("Left out a command: downloads may not run code");
      expect(downloaded.stdout).not.toContain("echo hello");
      const script = await bootstack(["generate", `${origin}/setup.json`]);
      expect(script.stdout).not.toContain("echo hello");
    });
  });

  it("explains what is wrong with an input", async () => {
    expect((await bootstack(["plan", "no-such-file.json"])).stderr).toContain("no-such-file.json does not exist");
    expect((await bootstack(["plan", lab.directory])).stderr).toContain("is a folder");
    expect((await bootstack(["plan", "-"], { input: "{" })).stderr).toContain("not valid JSON");
    expect((await bootstack(["plan", "#nothing"])).status).toBe(4);
    const unknown = await bootstack(["plan", "gaming"], { machine: "nowhere" });
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain("--distro");
  });
});

describe("plan", () => {
  it("shows totals, one cell per app or package, the stages and the reasons", async () => {
    const { status, stdout } = await bootstack(["plan", setup]);
    expect(status).toBe(0);
    const lines = stdout.split("\n");
    expect(lines[0]).toBe("Test  Debian, 3 apps and 1 package");
    expect(lines[1]).toBe("■■■ ■");
    expect(lines[2]).toBe("■ Debian repositories 3   ■ Flathub 1");
    expect(stdout).toContain("\n3  Install Debian packages\n");
    expect(stdout).toMatch(/^ {3}■ Git +git$/m);
    expect(stdout).toContain("Flathub: no verified Debian package");
    expect(stdout).toContain("cowsay");
  });

  it("gives the whole address of a script", async () => {
    const { stdout } = await bootstack(["plan", "-"], { input: text({ apps: [{ id: "nvm" }] }) });
    expect(stdout).toMatch(/■ Official script 1\n/);
    expect(stdout).toMatch(/■ nvm +https:\/\/raw\.githubusercontent\.com\/.+\/install\.sh\n/);
  });

  it("follows the stages of the core, in order", async () => {
    const { stdout } = await bootstack(["plan", withSteps]);
    const { stages } = createPlan(createProfile({ distro: "debian", apps: [{ id: "git" }], steps: STEPS }));
    expect([...stdout.matchAll(/^(\d) {2}(.+)$/gm)].map((match) => match[2])).toEqual(stages.map((stage) => stage.title));
    // The name of a command says nothing about what it runs.
    expect(stdout).toMatch(/■ Say hello\n +\$ echo hello/);
    expect(stdout).toContain("Members of docker can become root");
  });

  it("prints every exact command, condition and file with --commands", async () => {
    const input = text({ apps: [{ id: "git" }, { id: "vscode" }, { id: "spotify" }, { id: "uv", source: "script" }], steps: STEPS });
    const { stdout } = await bootstack(["plan", "-", "--commands"], { input });
    const plan = createPlan(parsed(input));
    for (const task of plan.stages.flatMap((stage) => stage.tasks)) {
      expect(stdout).toContain(task.title);
      if (task.condition) expect(stdout).toContain(task.condition);
      for (const action of task.actions) {
        if (action.type === "run") expect(stdout).toContain(`$ ${action.command}\n`);
        else {
          expect(stdout).toContain(`write ${action.path}\n`);
          for (const line of action.content.split("\n")) expect(stdout).toContain(`│ ${line}\n`);
        }
      }
    }
  });

  it("lists what is not available and what is worth a look", async () => {
    const input = text({
      apps: [{ id: "zsh" }, { id: "git", source: "script" }],
      custom: [{ manager: "pacman", name: "only-arch" }, { manager: "native", name: "jq" }],
      steps: [{ type: "shell", shell: "fish" }],
    });
    const { stdout } = await bootstack(["plan", "-"], { input });
    expect(stdout).toMatch(/Not available on Debian\n +□ only-arch +This is a pacman package/);
    const insights = stdout.slice(stdout.indexOf("Worth a look"));
    // The conflict comes before the improvement.
    expect(insights.indexOf("fish is your login shell")).toBeGreaterThan(0);
    expect(insights.indexOf("jq is jq in the catalog")).toBeGreaterThan(insights.indexOf("fish is your login shell"));
    expect(insights).toContain("Fix: Add ");
    expect(insights).toContain("bootstack ui <setup>");
  });

  it("prints a plan as JSON, with the insights", async () => {
    const { stdout } = await bootstack(["plan", setup, "--json", "--distro", "arch"]);
    expect(JSON.parse(stdout)).toMatchObject({ distro: "arch", counts: { ready: 4 }, stages: expect.any(Array) as unknown, insights: expect.any(Array) as unknown });
  });

  it("says so when a setup is empty", async () => {
    expect((await bootstack(["plan", "-"], { input: text({}) })).stdout).toContain("This setup is empty");
  });
});

describe("colors", () => {
  it("appear only when asked for or on a terminal, and never in JSON", async () => {
    expect((await bootstack(["plan", setup])).stdout).not.toContain(ESCAPE);
    expect((await bootstack(["plan", setup], { env: { FORCE_COLOR: "1" } })).stdout).toContain(`${ESCAPE}34m■■■`);
    expect((await bootstack(["plan", setup], { env: { FORCE_COLOR: "1", NO_COLOR: "1" } })).stdout).not.toContain(ESCAPE);
    expect((await bootstack(["plan", setup], { env: { FORCE_COLOR: "0", TERM: "xterm-256color" } })).stdout).not.toContain(ESCAPE);
    for (const args of [["plan", setup, "--json"], ["diff", setup, "--json"], ["scan", "--json"], ["doctor", "--json"], ["generate", setup]]) {
      expect((await bootstack(args, { env: { FORCE_COLOR: "1" } })).stdout).not.toContain(ESCAPE);
    }
  });

  it("fall back to ASCII without UTF-8", async () => {
    const { stdout } = await bootstack(["diff", setup], { env: { LANG: "C" } });
    expect(stdout).toMatch(/^[\x20-\x7e\n]*$/);
    expect(stdout).toMatch(/^\.+ #/m);
  });
});

describe("generate", () => {
  it.each(DISTRO_IDS)("writes a %s script from a stack, and only the script goes to stdout", async (distro) => {
    const { status, stdout } = await bootstack(["generate", "full-stack", "--distro", distro]);
    expect(status).toBe(0);
    expect(stdout.startsWith("#!/bin/sh\n")).toBe(true);
    expect(stdout.trimEnd().split("\n").at(-1)).toBe('main "$@"');
  });

  it("writes an executable file and never replaces one silently", async () => {
    const output = lab.path("out.sh");
    const preview = await bootstack(["generate", setup, "-o", output, "--dry-run"]);
    expect(preview.stdout).toContain("Nothing was written");
    expect(existsSync(output)).toBe(false);

    expect((await bootstack(["generate", setup, "-o", output])).status).toBe(0);
    expect(statSync(output).mode & 0o111).not.toBe(0);
    const again = await bootstack(["generate", setup, "-o", output]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("--force");
    expect((await bootstack(["generate", setup, "-o", output, "--force"])).status).toBe(0);
    expect((await bootstack(["generate", setup, "-o", join(setup, "dir.sh")])).status).toBe(1);
  });
});

describe("validate", () => {
  it("accepts a good setup and counts what is in it", async () => {
    const { status, stdout } = await bootstack(["validate", setup]);
    expect(status).toBe(0);
    expect(stdout).toContain("4 of 4 can be installed on Debian");
    const input = text({ stacks: ["base", "gaming"], steps: STEPS });
    const result = json<{ counts: Record<string, number> }>(await bootstack(["validate", "-", "--json"], { input }));
    expect(result.counts).toEqual({ stacks: 2, packages: createPlan(parsed(input)).items.length, steps: 4 });
    expect((await bootstack(["validate", "-"], { input })).stdout).toContain("using 2 stacks, 4 steps");
  });

  it("points at what is wrong and exits with 4", async () => {
    const input = JSON.stringify({ version: 1, distro: "arch", apps: [{ id: "git", source: "brew" }] });
    const plain = await bootstack(["validate", "-"], { input });
    expect(plain.status).toBe(4);
    expect(plain.stdout).toContain("apps[0].source");
    const report = await bootstack(["validate", "-", "--json"], { input });
    expect(report.status).toBe(4);
    expect(JSON.parse(report.stdout)).toMatchObject({ valid: false, errors: [{ path: "apps[0].source" }] });
    expect((await bootstack(["validate", "no-such-file.json"])).status).toBe(4);
    expect((await bootstack(["validate", lab.directory])).status).toBe(4);
    expect((await bootstack(["validate", "https://example.com/dashboard#setup=1.broken"])).status).toBe(4);
  });

  it("fails on unavailable items, steps and unknown stacks only with --strict", async () => {
    const cases: [Setup, string][] = [
      [{ custom: [{ manager: "apt", name: "cowsay" }] }, "This is an apt package, and Alpine Linux uses apk"],
      [{ steps: [{ type: "service", name: "my-daemon", user: true }] }, "Alpine has no services that belong to a user"],
      [{ stacks: ["from-the-future"] }, '"from-the-future" is not a stack'],
    ];
    for (const [change, message] of cases) {
      const input = text({ distro: "alpine", ...change });
      expect((await bootstack(["validate", "-"], { input })).status).toBe(0);
      const strict = await bootstack(["validate", "-", "--strict"], { input });
      expect(strict.status).toBe(1);
      expect(strict.stdout).toContain(message);
    }
  });
});

describe("diff with this machine", () => {
  interface MachineDiff {
    counts: Record<string, number>;
    items: { id: string; status: string; source: string | null; installed?: { source: string } }[];
    steps: { key: string; status: string }[];
    extras: { apps: { id: string }[]; packages: { name: string }[] };
  }
  const statuses = (diff: MachineDiff) => Object.fromEntries(diff.items.map((item) => [item.id, item.status]));

  it.each(DISTRO_IDS.filter((distro) => distro !== "ubuntu"))("asks the package manager of %s", async (distro) => {
    const packagesOf = (id: string) => createPlan(createProfile({ distro, apps: [{ id }] })).items[0]?.resolution?.packages ?? [];
    lab.state(distro, "installed", null);
    lab.install(distro, ...packagesOf("git"), "cowsay");
    const input = text({ distro, apps: [{ id: "git" }, { id: "tree" }], custom: [{ manager: "native", name: "cowsay" }, { manager: "native", name: "not-there" }] });
    const result = await bootstack(["diff", "-", "--json"], { machine: distro, input });
    expect(result.status, result.stderr).toBe(0);
    expect(statuses(json(result))).toEqual({ git: "present", tree: "missing", cowsay: "present", "not-there": "missing" });
    lab.state(distro, "installed", null);
  });

  it("tells apart what is missing, elsewhere and impossible", async () => {
    lab.install("debian", "git");
    const input = text({
      name: "Mixed",
      apps: [{ id: "git" }, { id: "jq" }, { id: "spotify", source: "snap" }],
      custom: [{ manager: "pacman", name: "only-arch" }],
    });
    const result = json<MachineDiff>(await bootstack(["diff", "-", "--json"], { input }));
    expect(statuses(result)).toEqual({ git: "present", jq: "missing", spotify: "elsewhere", "only-arch": "unavailable" });
    expect(result.items.find((item) => item.id === "spotify")).toMatchObject({ source: "snap", installed: { source: "flatpak" } });
    expect(result.extras.packages.map((item) => item.name)).toContain("io.github.example.Tool");

    const { stdout } = await bootstack(["diff", "-"], { input });
    expect(stdout.split("\n")[1]).toBe("■□ □");
    expect(stdout).toMatch(/To install \(1\)\n +□ jq +Debian repositories +jq/);
    expect(stdout).toMatch(/Installed in another way \(1\)\n +■ Spotify +Installed from Flathub/);
    expect(stdout).toMatch(/Not available on Debian \(1\)\n +□ only-arch/);
    expect(stdout).toContain("On this machine, not in this setup");
    expect(stdout.trimEnd().split("\n").at(-1)).toBe("Next: bootstack apply <setup> --dry-run");
    lab.state("debian", "installed", null);
  });

  it("counts apps and packages apart", async () => {
    const headline = async (...parts: Partial<ProfileInput>[]) => {
      const { stdout } = await bootstack(["diff", "-"], { input: text(Object.assign({ name: "Counted" }, ...parts) as Partial<ProfileInput>) });
      return stdout.split("\n")[0];
    };
    const apps = { apps: [{ id: "git" }, { id: "jq" }] };
    const custom = (...names: string[]) => ({ custom: names.map((name) => ({ manager: "native" as const, name })) });
    lab.install("debian", "cowsay", "sl");
    expect(await headline(apps, custom("cowsay", "sl"))).toMatch(/, 0 of 2 apps and 2 of 2 packages there$/);
    lab.install("debian", "git", "jq");
    expect(await headline(apps, custom("cowsay", "not-there"))).toMatch(/, 2 of 2 apps and 1 of 2 packages there$/);
    expect(await headline({ apps: [{ id: "git" }] })).toMatch(/, 1 of 1 app there$/);
    expect(await headline(custom("not-there"))).toMatch(/, 0 of 1 package there$/);
    expect(await headline({ steps: [{ type: "group", name: "docker" }] })).toMatch(/^Counted and this machine {2}[^,]+, 0 of 1 step done$/);
    lab.state("debian", "installed", null);
  });

  it("does not call another package of the same source a second copy", async () => {
    lab.install("debian", "vim-nox");
    const { stdout } = await bootstack(["diff", "-"], { input: text({ apps: [{ id: "vim" }] }) });
    expect(stdout).toMatch(/Installed in another way \(1\)\n +■ Vim +Installed as vim-nox\. Applying also installs vim/);
    lab.state("debian", "installed", null);
  });

  it("knows which steps are done, and does not guess about commands", async () => {
    lab.install("debian", "git");
    lab.state("debian", "groups", "tester docker\n");
    lab.state("debian", "services", "my-daemon\n");
    const before = json<MachineDiff>(await bootstack(["diff", withSteps, "--json"]));
    expect(before.steps.map((step) => step.status)).toEqual(["present", "present", "missing", "unchecked"]);
    expect(before.counts).toMatchObject({ stepsPresent: 2, stepsMissing: 1, stepsUnchecked: 1 });
    expect((await bootstack(["diff", withSteps, "--exit-code"])).status).toBe(1);

    lab.state("debian", "root/etc/passwd", "root:x:0:0::/root:/bin/bash\ntester:x:1000:1000::/home/tester:/usr/bin/zsh\n");
    lab.write("debian/bin/zsh", "#!/bin/sh\n");
    chmodSync(lab.path("debian/bin/zsh"), 0o755);
    // Only the command is left, and nobody can tell whether it ran.
    const after = await bootstack(["diff", withSteps, "--exit-code"]);
    expect(after.status).toBe(0);
    expect(after.stdout).toContain("Only running it can tell");
    for (const file of ["groups", "services", "root/etc/passwd", "bin/zsh", "installed"]) lab.state("debian", file, null);
  });

  it("exits with 1 only with --exit-code", async () => {
    expect((await bootstack(["diff", setup])).status).toBe(0);
    expect((await bootstack(["diff", setup, "--exit-code"])).status).toBe(1);
    lab.install("debian", "git");
    const input = text({ apps: [{ id: "git" }] });
    const same = await bootstack(["diff", "-", "--exit-code"], { input });
    expect(same.status).toBe(0);
    expect(same.stdout).toContain("Everything in this setup is here.");
    lab.state("debian", "installed", null);
  });

  it("shortens a long list of extras unless --all is given", async () => {
    const names = Array.from({ length: 40 }, (_, index) => `extra-tool-${index}`);
    lab.write("debian/bin/apt-mark", `#!/bin/sh\nprintf '%s\\n' ${names.join(" ")}\n`);
    const short = await bootstack(["diff", setup]);
    expect(short.stdout).toContain("and 28 more");
    expect(short.stdout).toContain("--all");
    const all = await bootstack(["diff", setup, "--all"]);
    for (const name of names) expect(all.stdout).toContain(name);
    lab.state("debian", "bin/apt-mark", `#!/bin/sh\nprintf 'cowsay\\nfd-find\\ngit\\nripgrep\\n'\n`);
  });

  it("changes nothing", async () => {
    expect(lab.read("debian/calls")).toBe("");
    expect(existsSync(lab.path("debian/home/.local"))).toBe(false);
  });
});

describe("diff between setups", () => {
  it("shows what only one of them has", async () => {
    const other = lab.write("other.json", text({ name: "Other", apps: [{ id: "git", source: "script" }, { id: "jq", source: "native" }, { id: "htop" }] }));
    const { status, stdout } = await bootstack(["diff", setup, other]);
    expect(status).toBe(0);
    expect(stdout).toContain("Test   ");
    expect(stdout).toMatch(/Only in Test \(2\)\n +■ Spotify +Flathub +com\.spotify\.Client\n +■ cowsay/);
    expect(stdout).toMatch(/Only in Other \(1\)\n +■ htop/);
    expect(stdout).toMatch(/Different \(2\)\n +■ Git/);
    expect(stdout).toContain("bootstack merge ");
    expect((await bootstack(["diff", setup, other, "--exit-code"])).status).toBe(1);
    expect(json(await bootstack(["diff", setup, other, "--json"]))).toMatchObject({ from: { name: "Test" }, to: { name: "Other" }, changes: expect.arrayContaining([expect.objectContaining({ key: "app:htop", change: "added" })]) as unknown });
  });

  it("finds no differences between equal setups, and compares with a stack on the same distro", async () => {
    const same = await bootstack(["diff", setup, setup, "--exit-code"]);
    expect(same.status).toBe(0);
    expect(same.stdout).toContain("no differences");
    const arch = lab.write("arch.json", text({ distro: "arch", name: "Gaming", stacks: ["gaming"] }));
    expect((await bootstack(["diff", arch, "gaming", "--exit-code"])).status).toBe(0);
  });
});

describe("apply", () => {
  const calls = () => lab.read("debian/calls");

  it("dry run changes nothing and leaves no temporary files", async () => {
    const { status, stdout, stderr } = await bootstack(["apply", setup, "--dry-run", "--force"]);
    expect(status).toBe(0);
    expect(stdout).toContain("[dry-run]");
    expect(stdout).toContain("nothing was changed");
    expect(stderr).toContain("Test on Debian  2 apps and 1 package to install, 1 app already there\n□□□ ■\n");
    expect(calls()).toBe("");
    expect(existsSync(lab.path("debian/installed"))).toBe(false);
  });

  it("resolves again when the setup was made for another distro", async () => {
    const input = JSON.stringify({ version: 1, distro: "arch", apps: [{ id: "fd" }] });
    const { stderr, stdout } = await bootstack(["apply", "-", "--dry-run", "--force"], { input });
    expect(stderr).toContain("made for Arch Linux");
    expect(stdout).toContain("fd-find");
  });

  it("warns before it runs: conflicts, second copies and what is not available", async () => {
    const input = text({
      apps: [{ id: "git" }, { id: "spotify", source: "snap" }],
      custom: [{ manager: "pacman", name: "only-arch" }],
      steps: [{ type: "shell", shell: "fish" }],
    });
    const { stderr } = await bootstack(["apply", "-", "--dry-run", "--force"], { input });
    expect(stderr).toContain("warning: fish is your login shell, but nothing installs it.");
    expect(stderr).toContain("Apply these fixes in the full-screen app: bootstack ui <setup>\n");
    expect(stderr).toContain("adds a second copy: Spotify (Flathub)");
    expect(stderr).toMatch(/1 not available on Debian:\n +only-arch/);
    expect(stderr).toContain("2 apps to install, 1 step to do");
  });

  it("does not call another package of the same source a second copy, and says who did not answer", async () => {
    lab.install("debian", "vim-nox");
    const working = lab.read("debian/bin/snap");
    lab.write("debian/bin/snap", "#!/bin/sh\necho 'cannot communicate with server' >&2\nexit 1\n");
    try {
      const { stderr } = await bootstack(["apply", "-", "--dry-run", "--force"], { input: text({ apps: [{ id: "vim" }] }) });
      expect(stderr).toContain("Installed as another package, so this adds the usual one too: Vim (vim-nox)");
      expect(stderr).not.toContain("second copy");
      expect(stderr).toContain("warning: snap: snap failed (cannot communicate with server)");
    } finally {
      lab.write("debian/bin/snap", working);
      lab.state("debian", "installed", null);
    }
  });

  it("installs and reports as JSON, passing the exit code through", async () => {
    const input = JSON.stringify({
      version: 1,
      distro: "debian",
      apps: [{ id: "git" }],
      custom: [{ manager: "native", name: "broken" }, { manager: "pacman", name: "other" }],
    });
    const { status, stdout } = await bootstack(["install", "-", "--yes", "--force", "--json"], { input });
    expect(status).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({
      distro: "debian",
      dryRun: false,
      exitCode: 1,
      results: [
        { status: "installed", source: "apt", package: "git" },
        { status: "failed", source: "apt", package: "broken" },
      ],
      unavailable: [{ name: "other" }],
    });
    expect(calls()).toContain("install -y git");
  });

  it("does not run anything when everything is there, unless forced", async () => {
    lab.state("debian", "installed", "git\n");
    lab.state("debian", "calls", null);
    lab.state("debian", "groups", "tester docker\n");
    const input = text({ apps: [{ id: "git" }], steps: [{ type: "group", name: "docker" }] });
    const done = await bootstack(["apply", "-", "--yes"], { input });
    expect(done.status).toBe(0);
    expect(done.stderr).toContain("0 apps to install, 1 app already there, 0 steps to do");
    expect(done.stderr).toContain("Nothing to do");
    expect(done.stdout).toBe("");
    const report = await bootstack(["apply", "-", "--yes", "--json"], { input });
    expect(json(report)).toMatchObject({ exitCode: 0, results: [{ status: "present", source: "apt", package: "git" }, { status: "present", source: "setup" }] });
    expect(calls()).toBe("");
    const forced = await bootstack(["apply", "-", "--dry-run", "--force"], { input });
    expect(forced.stdout).toContain("nothing was changed");
  });

  it("keeps quiet about what this machine has settled already", async () => {
    const input = text({ apps: [{ id: "git" }], steps: [{ type: "shell", shell: "zsh" }] });
    const about = "zsh is your login shell, but nothing installs it";
    const run = async (command: string[]) => {
      const { stdout, stderr } = await bootstack(command, { input });
      return stdout + stderr;
    };
    const commands = [["apply", "-", "--dry-run", "--force"], ["doctor", "-"]];
    for (const command of commands) expect(await run(command)).toContain(about);
    const zsh = lab.path("debian/bin/zsh");
    writeFileSync(zsh, "#!/bin/sh\n");
    chmodSync(zsh, 0o755);
    // First installed without being the login shell, where the step works. Then with nothing left to do.
    for (const shell of ["bash", "zsh"]) {
      lab.state("debian", "root/etc/passwd", `tester:x:1000:1000::/home/tester:/usr/bin/${shell}\n`);
      for (const command of commands) expect(await run(command)).not.toContain(about);
    }
    for (const file of ["bin/zsh", "root/etc/passwd"]) lab.state("debian", file, null);
  });

  it("leaves the steps out with --packages-only", async () => {
    lab.state("debian", "installed", "git\n");
    lab.state("debian", "groups", null);
    const done = await bootstack(["apply", withSteps, "--yes", "--packages-only"]);
    expect(done.stderr).toContain("Nothing to do");
    const only = await bootstack(["apply", "-", "--yes", "--packages-only"], { input: text({ steps: STEPS }) });
    expect(only.stderr).toContain("this setup has no packages, only steps");
    lab.state("debian", "installed", null);
    const preview = await bootstack(["apply", withSteps, "--dry-run", "--force", "--packages-only"]);
    expect(preview.stderr).toContain("1 app to install\n");
    expect(preview.stdout).toContain("install -y git");
    expect(preview.stdout).not.toContain("usermod");
  });

  it("passes the log options on", async () => {
    const input = text({ apps: [{ id: "git" }] });
    lab.state("debian", "installed", null);
    expect((await bootstack(["apply", "-", "-y", "-f", "-v", "--log", "my.log"], { input })).status).toBe(0);
    expect(lab.read("my.log")).toContain("install -y git");
    const home = lab.path("debian/home/.local/state/bootstack");
    const before = existsSync(home) ? statSync(home).mtimeMs : 0;
    lab.state("debian", "installed", null);
    const quiet = await bootstack(["apply", "-", "-y", "-f", "--no-log"], { input });
    expect(quiet.stdout).not.toContain("Log:");
    expect(existsSync(home) ? statSync(home).mtimeMs : 0).toBe(before);
    lab.state("debian", "installed", null);
  });

  it("refuses unsupported machines", async () => {
    mkdirSync(lab.path("nixos/root/etc"), { recursive: true });
    writeFileSync(lab.path("nixos/root/etc/os-release"), 'ID=nixos\nPRETTY_NAME="NixOS"\n');
    for (const command of ["apply", "diff"]) {
      const nixos = await bootstack([command, setup], { machine: "nixos" });
      expect(nixos.status).toBe(3);
      expect(nixos.stderr).toContain("NixOS is not supported");
    }
  });
});

describe("scan", () => {
  /** A machine of its own, so that what is wrong with it stays there. */
  const machineWith = (name: string, distro: DistroId, commands: Record<string, string>) => {
    for (const folder of ["bin", "home", "root/etc"]) mkdirSync(lab.path(name, folder), { recursive: true });
    writeFileSync(lab.path(name, "root/etc/os-release"), lab.read(distro, "root/etc/os-release"));
    for (const [command, body] of Object.entries(commands)) {
      writeFileSync(lab.path(name, "bin", command), `#!/bin/sh\n${body}\n`);
      chmodSync(lab.path(name, "bin", command), 0o755);
    }
    return name;
  };
  const say = (...lines: string[]) => lines.map((line) => `echo '${line}' >&2`).join("\n");

  it.each([
    ["debian", ["fd", "git", "ripgrep", "spotify", "vscode"]],
    ["fedora", ["fd", "git", "ripgrep"]],
    ["rhel", ["git", "tree"]],
    ["opensuse", ["fd", "git", "ripgrep"]],
    ["alpine", ["fd", "git", "ripgrep", "tree"]],
    ["arch", ["chrome", "fd", "git", "ripgrep", "tree"]],
  ])("captures a %s machine", async (name, apps) => {
    const { status, stdout, stderr } = await bootstack(["scan"], { machine: name });
    expect(status, stderr).toBe(0);
    const profile = parsed(stdout);
    expect(profile.distro).toBe(name);
    expect(profile.apps.map((app) => app.id)).toEqual(expect.arrayContaining(apps));
    expect(profile.steps).toEqual([]);
  });

  it("restores what it saved", async () => {
    const file = lab.path("scan.json");
    const saved = await bootstack(["snapshot", "-o", file, "--name", "Laptop"]);
    expect(saved.status).toBe(0);
    expect(saved.stderr).toContain("bootstack plan ");
    expect(saved.stderr).toMatch(/On the next machine, run:\s+bootstack apply /);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ name: "Laptop" });
    expect((await bootstack(["validate", file, "--strict"])).status).toBe(0);
    expect((await bootstack(["scan", "-o", file])).status).toBe(1);
  });

  it("captures the shell, services and groups only with --with-steps", async () => {
    lab.state("debian", "root/etc/passwd", "tester:x:1000:1000::/home/tester:/usr/bin/zsh\n");
    const units = SERVICES.filter((service) => service.scope === "system").flatMap((service) => service.units.debian ?? []);
    lab.state("debian", "services", units.map((unit) => `${unit}\n`).join(""));
    lab.state("debian", "groups", `tester ${SERVICES.flatMap((service) => service.group ?? []).join(" ")}\n`);
    expect(parsed((await bootstack(["scan"])).stdout).steps).toEqual([]);

    const { stdout, stderr } = await bootstack(["scan", "--with-steps"]);
    const { steps } = parsed(stdout);
    const started = SERVICES.filter((service) => service.scope === "system" && service.units.debian && !service.automatic.includes("debian"));
    expect(steps.filter((step) => step.type === "shell")).toEqual([{ type: "shell", shell: "zsh" }]);
    expect(steps.flatMap((step) => (step.type === "service" && !step.user ? [step.name] : [])).sort()).toEqual(started.map((service) => service.id).sort());
    const joined = new Set(SERVICES.filter((service) => service.scope === "system" && service.units.debian).flatMap((service) => service.group ?? []));
    expect(new Set(steps.flatMap((step) => (step.type === "group" ? [step.name] : [])))).toEqual(joined);
    expect(stderr).toContain("Make zsh your login shell");

    for (const file of ["root/etc/passwd", "services", "groups"]) lab.state("debian", file, null);
    expect((await bootstack(["scan", "--with-steps"])).stderr).toContain("Found no steps");
  });

  it("makes a link that opens the same setup, for any site", async () => {
    const { stdout } = await bootstack(["scan", "--catalog-only", "--link", "--web-url", "http://localhost:3000"]);
    expect(stdout).toMatch(/^http:\/\/localhost:3000\/dashboard#setup=/);
    const plan = json<{ items: { name: string }[] }>(await bootstack(["plan", stdout.trim(), "--json"]));
    expect(plan.items.map((item) => item.name)).toContain("Spotify");
    expect((await bootstack(["scan", "--link", "--web-url", "nope"])).status).toBe(2);
  });

  it("reports ignored packages in JSON and warns when a query fails", async () => {
    const report = await bootstack(["scan", "--json"], { machine: "opensuse" });
    const { ignored } = json<{ ignored: string[] }>(report);
    expect(ignored).toContain("bash");
    // Nobody who already has the report needs to hear how to get it.
    expect(report.stderr).toMatch(/Ignored \d+ system packages: .+ and \d+ more\.\n/);
    expect(report.stderr).not.toContain("--json");
    expect((await bootstack(["scan"], { machine: "opensuse" })).stderr).toContain("See them all with --json.");
    // An Alpine machine has no apt-mark, so forcing Debian must say so.
    const wrong = await bootstack(["scan", "--distro", "debian"], { machine: "alpine", env: { PATH: "/nonexistent" } });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("apt-mark command was not found");
  });

  it.each<[string, DistroId, Record<string, string>, string]>([
    ["zypper is locked", "opensuse", { zypper: `${say("System management is locked by the application with pid 12 (zypper).", "Close this application before trying again.")}\nexit 7` }, "locked by the application with pid 12"],
    ["apt-mark fails", "debian", { "apt-mark": `${say("E: Could not open lock file")}\nexit 100`, "dpkg-query": "exit 0" }, "E: Could not open lock file"],
    ["pacman cannot read its database", "arch", { pacman: `${say("error: failed to initialize alpm library:", "(could not find or read directory: /var/lib/pacman)")}\nexit 255` }, "failed to initialize alpm library"],
  ])("saves nothing when %s", async (name, distro, commands, reason) => {
    const machine = machineWith(name.replaceAll(" ", "-"), distro, commands);
    const file = lab.path(`${machine}.json`);
    for (const args of [["-o", file], ["--json"], ["--link"], []]) {
      const { status, stdout, stderr } = await bootstack(["scan", ...args], { machine });
      expect(status).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("no setup to save");
      expect(stderr).toContain(reason);
    }
    expect(existsSync(file)).toBe(false);
  });

  it("keeps a list that is complete in spite of an error, and asks zypper without its repositories", async () => {
    const list = "cat \"$STATE/list\"";
    const machine = machineWith("offline", "opensuse", { zypper: `case "$*" in *--disable-repositories*) ${list} ;; *) exit 9 ;; esac\n${say("Repositories without metadata were skipped")}\nexit 106` });
    lab.state(machine, "list", "i+ | git | x | package\ni+ | cowsay | x | package\n");
    const { status, stdout, stderr } = await bootstack(["scan"], { machine });
    expect(status, stderr).toBe(0);
    expect(parsed(stdout)).toMatchObject({ apps: [{ id: "git" }], custom: [{ name: "cowsay" }] });
    expect(stderr).toContain("Repositories without metadata were skipped");
  });

  it("does not take an empty list of pacman for a failure", async () => {
    const machine = machineWith("no-aur", "arch", { pacman: 'case "$1" in -Qqen) echo git ;; *) exit 1 ;; esac' });
    const { status, stderr } = await bootstack(["scan"], { machine });
    expect(status).toBe(0);
    expect(stderr).not.toContain("warning");
  });

  it("does not wait a minute for a snapd that is not running", async () => {
    const machine = machineWith("no-snapd", "debian", { "apt-mark": "echo git", "dpkg-query": "exit 0", snap: "exec sleep 50" });
    const start = Date.now();
    const [scanned, compared] = await Promise.all([bootstack(["scan"], { machine }), bootstack(["diff", setup], { machine })]);
    expect(Date.now() - start).toBeLessThan(30_000);
    expect(parsed(scanned.stdout).apps).toEqual([{ id: "git" }]);
    for (const { status, stderr } of [scanned, compared]) {
      expect(status).toBe(0);
      expect(stderr.match(/snap: no answer after 10 seconds/g)).toHaveLength(1);
    }
  });

  it("says which packages it saves as another one", async () => {
    const machine = machineWith("variants", "arch", { pacman: "case \"$1\" in -Qqen) printf 'git\\ngvim\\njdk17-openjdk\\n' ;; *) exit 1 ;; esac" });
    const { stderr } = await bootstack(["scan"], { machine });
    expect(stderr).toContain("Saved as the usual package of the app: jdk17-openjdk → jdk-openjdk, gvim → vim.");
    expect((await bootstack(["scan"], { machine: "opensuse" })).stderr).not.toContain("Saved as");
  });

  it("names what it ignores, and says when a setup is full", async () => {
    const machine = machineWith("full", "debian", { "apt-mark": "echo libc6; echo libpq-dev; i=1; while [ $i -le 2004 ]; do echo tool-$i; i=$((i + 1)); done", "dpkg-query": "exit 0" });
    const { stdout, stderr } = await bootstack(["scan"], { machine });
    expect(parsed(stdout).custom).toHaveLength(2000);
    expect(parsed(stdout).custom[0]).toEqual({ manager: "apt", name: "libpq-dev" });
    expect(stderr).toContain("Kept 2000 other packages by name.");
    expect(stderr).toContain("A setup holds 2000 packages, so 5 were left out");
    expect(stderr).toMatch(/Ignored 1 system package: libc6\.\n/);
  });

  it("writes the setup to a file next to the JSON report, and takes no link with it", async () => {
    const file = lab.path("with-report.json");
    const { status, stdout } = await bootstack(["scan", "--json", "-o", file]);
    expect(status).toBe(0);
    expect(parsed(readFileSync(file, "utf8"))).toMatchObject((JSON.parse(stdout) as { profile: Profile }).profile);
    const both = await bootstack(["scan", "--json", "--link"]);
    expect(both.status).toBe(2);
    expect(both.stderr).toContain("exclude each other");
  });
});

describe("import", () => {
  const PACMAN = "git\nfd\ntree\ndocker\nlinux-firmware\nmy-own-tool\nwhat is this line\n";

  it("translates a list to this machine and explains what it did", async () => {
    const { status, stdout, stderr } = await bootstack(["import"], { input: `pacman -Qqe\n${PACMAN}` });
    expect(status).toBe(0);
    const profile = parsed(stdout);
    expect(profile.distro).toBe("debian");
    expect(profile.apps.map((app) => app.id).sort()).toEqual(["docker", "fd", "git", "tree"]);
    expect(profile.custom).toEqual([]);
    expect(stderr).toMatch(/package names +pacman +\d+ packages/);
    expect(stderr).toMatch(/■ fd +Debian repositories +fd → fd-find/);
    expect(stderr).toMatch(/1 other package left out: not in the catalog, not checked on Debian\n +my-own-tool\n +Names from Arch, which may differ on Debian\..*\n +To add such packages .* --same-names\n/);
    expect(stderr).not.toContain("Not available");
    expect(stderr).toMatch(/1 system package left out\n +linux-firmware/);
    expect(stderr).toMatch(/1 line not understood\n +what is this line/);
  });

  it("adds names that nobody checked only when asked to, and refuses only what cannot come", async () => {
    const input = "pacman -Qqe\ngit\nunzip\nhyprland\ncups\nmy-tool-bin\n";
    const run = (...args: string[]) => bootstack(["import", "--distro", "fedora", ...args], { input });
    const { status, stdout, stderr } = await run("--same-names");
    expect(status, stderr).toBe(0);
    expect(parsed(stdout).custom).toEqual(["unzip", "hyprland", "cups"].map((name) => ({ manager: "dnf", name })));
    expect(stderr).toMatch(/2 other packages added under the same name: not in the catalog, not checked on Fedora\n +hyprland, cups\n/);
    expect(stderr).toMatch(/1 other package kept by name\n +unzip\n/);
    expect(stderr).toMatch(/Not available on Fedora \(1\)\n +An AUR package cannot be installed on Fedora\n +my-tool-bin/);

    const report = async (...args: string[]) => json<{ packages: { custom: { name: string }; from?: string; added: boolean }[] }>(await run("--json", ...args)).packages.map((entry) => [entry.custom.name, entry.from, entry.added]);
    expect(await report()).toEqual([["unzip", undefined, true], ["hyprland", "pacman", false], ["cups", "pacman", false], ["my-tool-bin", undefined, false]]);
    expect(await report("--same-names")).toEqual([["unzip", undefined, true], ["hyprland", "pacman", true], ["cups", "pacman", true], ["my-tool-bin", undefined, false]]);

    const only = await run("--catalog-only");
    expect(parsed(only.stdout).custom).toEqual([]);
    expect(only.stderr).not.toContain("--same-names");
    const both = await run("--catalog-only", "--same-names");
    expect(both.status).toBe(2);
    expect(both.stderr).toContain("exclude each other");
  });

  it("tells scripts with --exit-code that something was left out", async () => {
    const codes = async (input: string, ...args: string[]) => (await bootstack(["import", "--distro", "fedora", "--exit-code", ...args], { input })).status;
    const list = "pacman -Qqe\ngit\nlinux\nhyprland\n";
    expect(await codes(list)).toBe(1);
    expect(await codes(list, "--same-names")).toBe(0);
    expect(await codes(list, "--catalog-only")).toBe(0);
    expect(await codes("pacman -Qqe\ngit\nmy-tool-bin\n", "--same-names")).toBe(1);
    // What a list only has as dependencies is nobody's loss.
    expect(await codes("ii  git  1:2.47  amd64  version control\nii  some-library  1.0  amd64  library\n")).toBe(0);
    expect((await bootstack(["import", "--distro", "fedora"], { input: list })).status).toBe(0);
  });

  it("names what a setup loses on another distro, although it stays in the file", async () => {
    const input = text({ distro: "arch", apps: [{ id: "git" }, { id: "warp" }], custom: [{ manager: "aur", name: "my-tool-bin" }, { manager: "pacman", name: "cowsay" }] });
    const { status, stdout, stderr } = await bootstack(["import", "--distro", "alpine", "--same-names", "--exit-code"], { input });
    expect(status).toBe(1);
    expect(stderr).toContain("2 items in it are not available on Alpine Linux, and stay in the file: Warp, my-tool-bin.");
    expect(stdout).toContain("my-tool-bin");
    const same = await bootstack(["import", "--distro", "arch", "--exit-code"], { input });
    expect({ status: same.status, stderr: same.stderr }).toMatchObject({ status: 0, stderr: expect.not.stringContaining("not available") });
  });

  it("takes the packages of a setup from another distro along in the same way", async () => {
    const input = JSON.stringify({ version: 1, name: "Old", distro: "arch", apps: [{ id: "git" }], custom: [{ manager: "pacman", name: "fd" }, { manager: "pacman", name: "hyprland" }] });
    const left = await bootstack(["import", "--distro", "fedora", "--exit-code"], { input });
    expect(left.status).toBe(1);
    expect(parsed(left.stdout).custom).toHaveLength(2);
    expect(left.stderr).toMatch(/2 packages in it are for another distro, so Fedora does not get them\. To add such packages .* --same-names/);
    const moved = await bootstack(["import", "--distro", "fedora", "--exit-code", "--same-names"], { input });
    expect(moved.status, moved.stderr).toBe(0);
    expect(parsed(moved.stdout)).toMatchObject({ name: "Old", distro: "fedora", apps: [{ id: "git" }, { id: "fd" }], custom: [{ manager: "dnf", name: "hyprland" }] });
  });

  it("reads files, several managers at once and install scripts", async () => {
    const list = lab.write("list.txt", `apt-mark showmanual\ngit\nripgrep\nmy-own-tool\n\nflatpak list\nSpotify\tcom.spotify.Client\t1.2\tstable\n\n${readFileSync(join(import.meta.dirname, "../../core/test/fixtures/snap.txt"), "utf8")}`);
    const output = lab.path("imported.json");
    const result = await bootstack(["import", list, "-o", output, "--name", "Old laptop"]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
    const profile = parsed(readFileSync(output, "utf8"));
    expect(profile.name).toBe("Old laptop");
    expect(profile.apps.map((app) => app.id)).toEqual(expect.arrayContaining(["git", "ripgrep", "spotify", "vscode"]));
    expect(profile.custom).toContainEqual({ manager: "apt", name: "my-own-tool" });
    expect((await bootstack(["import", list, "-o", output])).status).toBe(1);

    const script = lab.write("install.sh", "#!/bin/bash\nPKGS=(git tree)\nsudo pacman -S --needed \"${PKGS[@]}\"\nyay -S google-chrome\n");
    const imported = parsed((await bootstack(["import", script, "--distro", "fedora", "--catalog-only"])).stdout);
    expect(imported.distro).toBe("fedora");
    expect(imported.apps.map((app) => app.id)).toEqual(expect.arrayContaining(["git", "tree", "chrome"]));
  });

  it("takes the distro from the list when the machine has none", async () => {
    const machine = "nowhere";
    expect(parsed((await bootstack(["import"], { machine, input: `pacman -Qqe\n${PACMAN}` })).stdout).distro).toBe("arch");
    const flatpaks = await bootstack(["import"], { machine, input: "com.spotify.Client\n" });
    expect(flatpaks.status).toBe(2);
    expect(flatpaks.stderr).toContain("--distro");
  });

  it("adds to a setup, or replaces its packages and keeps its steps", async () => {
    const input = "apt-mark showmanual\ntree\n";
    const added = parsed((await bootstack(["import", "--into", withSteps], { input })).stdout);
    expect(added.name).toBe("With steps");
    expect(added.apps.map((app) => app.id)).toEqual(["git", "tree"]);
    const replaced = parsed((await bootstack(["import", "--into", withSteps, "--replace"], { input })).stdout);
    expect(replaced.apps.map((app) => app.id)).toEqual(["tree"]);
    expect(replaced.steps).toHaveLength(4);
  });

  it("leaves packages out that a list only has as dependencies", async () => {
    const input = "ii  git  1:2.47  amd64  version control\nii  some-library  1.0  amd64  library\n";
    const { stdout, stderr } = await bootstack(["import"], { input });
    expect(parsed(stdout)).toMatchObject({ apps: [{ id: "git" }], custom: [] });
    expect(stderr).toContain("also lists dependencies");
    expect(stderr).toContain("apt-mark showmanual");
  });

  it("recognizes a setup or a link, and treats it as one", async () => {
    const { stdout, stderr } = await bootstack(["import", setup]);
    expect(stderr).toContain("This is already a setup");
    expect(parsed(stdout)).toMatchObject(parsed(text(TEST)));
    const link = (await bootstack(["share", setup])).stdout.trim();
    for (const [args, input] of [[["import", link], ""], [["import", "-"], link]] as const) {
      expect(parsed((await bootstack([...args], { input })).stdout).name).toBe("Test");
    }
    const merged = parsed((await bootstack(["import", setup, "--into", withSteps])).stdout);
    expect(merged.apps.map((app) => app.id)).toEqual(["git", "jq", "spotify"]);
    await serve({ "/setup.json": { type: "application/json", content: text({ steps: STEPS }) }, "/install.sh": { type: "text/plain", content: "apt-get install -y git\n" } }, async (origin) => {
      expect(parsed((await bootstack(["import", `${origin}/setup.json`])).stdout).steps).toHaveLength(3);
      expect(parsed((await bootstack(["import", `${origin}/install.sh`])).stdout).apps).toEqual([{ id: "git" }]);
    });
  });

  it("prints everything it recognized as JSON, and refuses what it cannot read", async () => {
    const result = json<{ lists: { manager: string }[]; apps: { id: string; becomes: unknown }[]; system: string[]; unknown: string[]; profile: Profile }>(
      await bootstack(["import", "--json"], { input: `pacman -Qqe\n${PACMAN}` }),
    );
    expect(result.lists).toMatchObject([{ manager: "pacman" }]);
    expect(result.apps.find((app) => app.id === "fd")).toMatchObject({ becomes: { source: "native", packages: ["fd-find"] } });
    expect(result.system).toEqual(["linux-firmware"]);
    expect(result.profile.apps).toHaveLength(4);
    const nothing = await bootstack(["import"], { input: "Dear diary,\ntoday was a good day.\n" });
    expect(nothing.status).toBe(4);
    expect(nothing.stderr).toContain("looks like a package list");
  });

  it("writes the setup to a file next to the JSON report", async () => {
    const file = lab.path("import-report.json");
    const { status, stdout } = await bootstack(["import", "--json", "-o", file], { input: "git\ncowsay\n" });
    expect(status).toBe(0);
    expect(parsed(readFileSync(file, "utf8"))).toMatchObject((JSON.parse(stdout) as { profile: Profile }).profile);
  });

  it("reads the scripts it wrote, and says that the steps stay behind", async () => {
    const script = lab.path("own.sh");
    const original = text({ distro: "rhel", stacks: ["base"], apps: [{ id: "nvm" }], custom: [{ manager: "native", name: "cowsay" }], steps: STEPS });
    await bootstack(["generate", "-", "-o", script], { input: original });
    // Its packages alone would say Fedora.
    const { stdout, stderr } = await bootstack(["import", script], { machine: "nowhere" });
    const ids = (own: Profile) => createPlan(own).items.map((item) => item.id).sort();
    expect(parsed(stdout).distro).toBe("rhel");
    expect(ids(parsed(stdout))).toEqual(ids(parsed(original)));
    expect(stderr).toMatch(/BootStack script +dnf +\d+ packages/);
    expect(stderr).toMatch(/4 steps left out\n.*import the setup it was made from\n +Add you to the docker group, .*Say\s+hello/);
    expect(json(await bootstack(["import", script, "--json"]))).toMatchObject({ stepsLeftOut: { length: 4 } });

    await bootstack(["generate", "-", "-o", script, "--force"], { input: text({ steps: STEPS }) });
    const empty = await bootstack(["import", script]);
    expect(empty.status).toBe(4);
    expect(empty.stderr).toContain("has no packages, only 4 steps");
  });

  it("says how much did not fit into the setup", async () => {
    const names = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
    const list = await bootstack(["import"], { input: `apt-mark showmanual\n${names("tool", 2003).join("\n")}\n` });
    expect(parsed(list.stdout).custom).toHaveLength(2000);
    expect(list.stderr).toContain("2000 other packages kept by name");
    expect(list.stderr).toContain("A setup holds 2000 packages, so 3 were left out");
    const full = lab.write("full.json", text({ custom: names("tool", 1999).map((name) => ({ manager: "apt" as const, name })) }));
    const other = lab.write("more.json", text({ custom: names("extra", 2).map((name) => ({ manager: "apt" as const, name })) }));
    expect((await bootstack(["import", other, "--into", full])).stderr).toContain("so 1 was left out");
  });
});

describe("links and downloads", () => {
  it("reads a share link from a file, from stdin and without https://", async () => {
    const { stdout: link } = await bootstack(["share", setup]);
    const broken = link.trim().replace(/(.{60})/g, "$1\n");
    for (const input of [link, broken]) expect(json(await bootstack(["plan", "-", "--json"], { input }))).toMatchObject({ profileName: "Test" });
    const file = lab.write("link.txt", link);
    expect((await bootstack(["validate", file])).status).toBe(0);
    const bare = link.trim().replace(/^https:\/\//, "");
    expect((await bootstack(["validate", bare])).status).toBe(0);
    expect((await bootstack(["import", bare, "-o", lab.path("from-link.json")])).status).toBe(0);
    const empty = await bootstack(["plan", "example.com/#setup="]);
    expect(empty.status).toBe(4);
    expect(empty.stderr).toContain("The link has no setup in it");
  });

  it("says why a download failed", async () => {
    // An address that was free a moment ago. The name stands for an IPv4 and an IPv6 address.
    const { port } = new URL(await serve({}, (origin) => Promise.resolve(origin)));
    const refused = await bootstack(["plan", `http://localhost:${port}/setup.json`]);
    expect(refused.status).toBe(4);
    expect(refused.stderr).toBe(`error: Could not download http://localhost:${port}/setup.json\n  Nothing answers at localhost:${port}\n`);
  });

  it("never lets a setup write to the terminal", async () => {
    const field = `${ESCAPE}2J${ESCAPE}H\u001b]0;title\u0007\u202egnp`;
    const input = JSON.stringify({ version: 1, distro: "debian", [field]: 1 });
    for (const command of ["plan", "validate", "doctor", "diff"]) {
      const { stdout, stderr } = await bootstack([command, "-"], { input });
      expect(stdout + stderr, command).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u202e]/);
    }
  });
});

describe("merge", () => {
  it("combines setups and says what was new and what was shared", async () => {
    const output = lab.path("merged.json");
    const { status, stderr } = await bootstack(["merge", withSteps, setup, "gaming", "-o", output, "--name", "Both"]);
    expect(status).toBe(0);
    const profile = parsed(readFileSync(output, "utf8"));
    expect(profile).toMatchObject({ name: "Both", distro: "debian", stacks: ["gaming"] });
    expect(profile.apps.map((app) => app.id)).toEqual(["git", "jq", "spotify"]);
    expect(profile.steps).toHaveLength(4);
    expect(stderr).toContain("Test: added 3 (jq, Spotify, cowsay), 1 shared (Git).");
    expect(stderr).toMatch(/Gaming: added \d+ \(Steam/);
    expect((await bootstack(["merge", setup, "gaming", "-o", output])).status).toBe(1);
  });

  it("keeps the choices of the first setup, and says so", async () => {
    const input = text({ name: "Fish", distro: "arch", steps: [{ type: "shell", shell: "fish" }] });
    const { stdout, stderr } = await bootstack(["merge", withSteps, "-"], { input });
    expect(parsed(stdout)).toMatchObject({ name: "With steps", distro: "debian" });
    expect(parsed(stdout).steps).toContainEqual({ type: "shell", shell: "zsh" });
    expect(stderr).toContain('Kept the step "Make zsh your login shell" of "With steps" (shell zsh, not fish)\n');
  });

  it("names the sources and preferences that lost", async () => {
    const mine = lab.write("mine.json", text({ name: "Mine", apps: [{ id: "vlc", source: "native" }, { id: "gimp" }] }));
    const theirs: Setup = {
      name: "Theirs",
      apps: [{ id: "vlc", source: "flatpak" }, { id: "gimp", source: "flatpak" }, { id: "git" }],
      preferences: { sources: ["native", "flatpak", "vendor", "aur", "snap", "script"], aurHelper: "paru" },
    };
    const { stderr } = await bootstack(["merge", mine, "-", "base"], { input: text(theirs) });
    expect(stderr).toContain('warning: Kept the sources of "Mine": VLC (Debian repositories, not Flathub)\n');
    expect(stderr).toContain('\nTook the sources of "Theirs": GIMP (Flathub)\n');
    expect(stderr).toContain('warning: Kept the source order of "Mine": ');
    expect(stderr).toContain('warning: Kept the AUR helper of "Mine": automatic, not paru\n');
    // A stack has no opinion about any of this.
    expect(stderr.match(/warning:/g)).toHaveLength(3);
  });

  it("says how much did not fit", async () => {
    const many = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => ({ manager: "native" as const, name: `${prefix}${index}` }));
    const runs = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => ({ type: "command" as const, run: `echo ${prefix}${index}` }));
    const mine = lab.write("many.json", text({ custom: many("a", 1500), steps: runs("a", 80) }));
    const { status, stdout, stderr } = await bootstack(["merge", mine, "-"], { input: text({ custom: many("b", 1500), steps: runs("b", 80) }) });
    expect(status).toBe(0);
    expect(parsed(stdout).custom).toHaveLength(2000);
    expect(stderr).toContain("warning: 1000 packages did not fit: a setup holds at most 2000\n");
    expect(stderr).toContain("warning: 60 steps did not fit: a setup holds at most 100\n");
  });
});

describe("readme and bundle", () => {
  it("describes a setup in Markdown", async () => {
    const { stdout } = await bootstack(["readme", setup]);
    expect(stdout.startsWith("# Test\n")).toBe(true);
    expect(stdout).toContain("## Restore it");
    const output = lab.path("README.md");
    expect((await bootstack(["readme", setup, "-o", output, "--distro", "arch"])).status).toBe(0);
    expect(readFileSync(output, "utf8")).toContain("for Arch Linux");
    expect((await bootstack(["readme", setup, "-o", output])).status).toBe(1);
  });

  it("writes a folder that is ready to publish, and never half of one", async () => {
    const folder = lab.path("bundle");
    const { status, stdout } = await bootstack(["bundle", withSteps, "-o", folder]);
    expect(status).toBe(0);
    for (const name of ["README.md", "setup.json", "bootstack-debian.sh"]) {
      expect(existsSync(join(folder, name))).toBe(true);
      expect(stdout).toMatch(new RegExp(`── ${name.replace(".", "\\.")} `));
    }
    expect(statSync(join(folder, "bootstack-debian.sh")).mode & 0o111).not.toBe(0);
    expect(parsed(readFileSync(join(folder, "setup.json"), "utf8")).steps).toHaveLength(4);
    for (const command of ["git init", "git add README.md setup.json bootstack-debian.sh", "git push"]) expect(stdout).toContain(command);

    writeFileSync(join(folder, "README.md"), "mine");
    const again = await bootstack(["bundle", withSteps, "-o", folder, "--distro", "arch"]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("README.md, setup.json");
    expect(readFileSync(join(folder, "README.md"), "utf8")).toBe("mine");
    expect(existsSync(join(folder, "bootstack-arch.sh"))).toBe(false);
    mkdirSync(join(folder, ".git"));
    const forced = await bootstack(["bundle", withSteps, "-o", folder, "--force"]);
    expect(forced.status).toBe(0);
    expect(forced.stdout).not.toContain("git init");
    expect(readFileSync(join(folder, "README.md"), "utf8")).toContain("# With steps");
  });
});

describe("doctor", () => {
  it("passes on a complete machine", async () => {
    const { status, stdout } = await bootstack(["doctor", setup]);
    expect(stdout).toContain("Ready.");
    expect(stdout).toContain("4 of 4 can be installed on Debian");
    expect(status).toBe(0);
  });

  it("says when the package names were never verified for a machine like this", async () => {
    const root = lab.path("old", "root");
    mkdirSync(join(root, "etc"), { recursive: true });
    const osRelease = 'PRETTY_NAME="Linux Mint 21.3"\nID=linuxmint\nID_LIKE="ubuntu debian"\nVERSION_ID="21.3"\nUBUNTU_CODENAME=jammy\n';
    writeFileSync(join(root, "etc/os-release"), osRelease);
    mkdirSync(lab.path("old", "bin"));
    writeFileSync(lab.path("old", "bin", "uname"), "#!/bin/sh\necho aarch64\n", { mode: 0o755 });
    const env = { BOOTSTACK_ROOT: root, PATH: [lab.path("old", "bin"), lab.path("debian", "bin"), lab.path("tools")].join(":") };
    const { status, stdout } = await bootstack(["doctor"], { env });
    expect(status).toBe(0);
    const words = stdout.replace(/\s+/g, " ");
    expect(words).toContain("Linux Mint 21.3, uses Ubuntu packages. Package names were verified on Ubuntu 24.04 and later");
    expect(words).toContain("Processor aarch64. Package names were verified on x86_64");
    expect((await bootstack(["doctor"])).stdout).not.toMatch(/Processor|verified on/);
  });

  it("names what a setup is going to trip over", async () => {
    const input = text({ apps: [{ id: "git" }], stacks: ["from-the-future"], steps: [{ type: "shell", shell: "fish" }] });
    const { status, stdout } = await bootstack(["doctor", "-"], { input });
    expect(status).toBe(0);
    expect(stdout).toContain("1 of 1 step can run");
    expect(stdout).toContain("from-the-future");
    expect(stdout).toContain("fish is your login shell, but nothing installs it");
  });

  it("blames the setup when only the setup is wrong", async () => {
    const input = JSON.stringify({ version: 1, distro: "debian", apps: [{ id: "git", source: "nowhere" }], unknown: 1 });
    const { status, stdout } = await bootstack(["doctor", "-"], { input });
    expect(status).toBe(4);
    expect(stdout.match(/FAIL +Setup/g)).toHaveLength(2);
    expect(stdout).toContain("\nThis setup is not valid.\n");
    const report = await bootstack(["doctor", "-", "--json"], { input });
    expect(report.status).toBe(4);
    expect(json(report)).toMatchObject({ ready: true, setupValid: false });
    const both = await bootstack(["doctor", "-", "--json"], { input, machine: "alpine", env: { PATH: "/nonexistent" } });
    expect(both.status).toBe(3);
    expect(json(both)).toMatchObject({ ready: false, setupValid: false });
  });

  it("exits with 3 when something essential is missing", async () => {
    const { status, stdout } = await bootstack(["doctor", "--json"], { machine: "alpine", env: { PATH: "/nonexistent" } });
    expect(status).toBe(3);
    expect(JSON.parse(stdout)).toMatchObject({ ready: false, distro: "alpine" });
  });
});

describe("catalog commands", () => {
  it("searches and shows apps", async () => {
    const search = json<{ id: string }[]>(await bootstack(["search", "browser", "--json"]));
    expect(search.map((app) => app.id)).toContain("firefox");
    expect((await bootstack(["search", "browser"])).stdout).toMatch(/^■ firefox +\S/m);
    expect((await bootstack(["search", "zzzzzz"])).status).toBe(1);
    const info = await bootstack(["info", "vscode", "--distro", "fedora"]);
    expect(info.stdout).toMatch(/■ Vendor repository +code\n/);
    expect(info.stdout).toMatch(/□ Snap Store +code\n/);
    expect((await bootstack(["info", "vscodee"])).status).toBe(1);
  });

  it("puts the app people mean first", async () => {
    for (const words of [["vs code"], ["vs", "code"]]) {
      expect(json<{ id: string }[]>(await bootstack(["search", ...words, "--json"]))[0]?.id).toBe("vscode");
    }
    expect((await bootstack(["info", "ms edge"])).stderr).toContain("Did you mean: edge");
  });

  it("lists stacks and what is in one", async () => {
    for (const name of ["stacks", "presets"]) {
      expect(json(await bootstack([name, "--json"]))).toEqual(STACKS);
      const { stdout } = await bootstack([name]);
      for (const stack of STACKS) expect(stdout).toContain(stack.description);
    }
    const gaming = await bootstack(["stacks", "gaming", "--distro", "arch"]);
    expect(gaming.stdout).toMatch(/■ Steam +Arch repositories +steam/);
    expect(json(await bootstack(["stacks", "gaming", "--distro", "arch", "--json"]))).toMatchObject({ id: "gaming", distro: "arch", items: expect.any(Array) as unknown });
    const unknown = await bootstack(["stacks", "gamin"]);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toContain("Did you mean: gaming");
  });

  it("prints the JSON Schema", async () => {
    expect(json(await bootstack(["schema"]))).toHaveProperty("properties.apps");
  });

  it("makes the link the web app makes for the same stacks", async () => {
    for (const ids of [...STACKS.map((stack) => [stack.id]), ["base", "gaming"]]) {
      const { stdout } = await bootstack(["share", `stack:${ids.join("+")}`, "--distro", "fedora"]);
      expect(stdout.trim(), ids.join("+")).toBe(buildShareUrl(ids.reduce(addStack, createProfile({ distro: "fedora" }))));
      expect(stdout.trim().length, ids.join("+")).toBeLessThan(100);
    }
  });

  it("shares for any site and distro", async () => {
    const { stdout } = await bootstack(["share", setup, "--distro", "arch", "--web-url", "http://localhost:3000"]);
    expect(stdout).toMatch(/^http:\/\/localhost:3000\/dashboard#setup=/);
    const token = shareTokenFrom(stdout.trim());
    expect(token).toBe(encodeProfile({ ...parsed(text(TEST)), distro: "arch" satisfies DistroId }));
  });
});
