import { describe, expect, it } from "vitest";
import {
  buildShareUrl,
  CATALOG,
  compactProfile,
  createProfile,
  decodeProfile,
  DOTFILES_METHODS,
  encodeProfile,
  LIMITS,
  parseProfile,
  parseStep,
  profileJsonSchema,
  PROFILE_SCHEMA_URL,
  sameSetup,
  serializeProfile,
  shareTokenFrom,
  SHELLS,
  SOURCE_TYPES,
  stepKey,
  validateProfile,
  type ParseResult,
  type Profile,
} from "../src";
import { Ajv2020 } from "ajv/dist/2020";
import { deflateSync, strToU8 } from "fflate";
import { randomProfiles } from "./random";

const errors = (result: ParseResult) => (result.ok ? [] : result.errors.map((issue) => `${issue.path}|${issue.message}`));
const parse = (value: unknown) => parseProfile(JSON.stringify(value));
const valid = { version: 1, distro: "arch", apps: [{ id: "git" }] };

describe("parseProfile", () => {
  it("fills in defaults", () => {
    const result = parse(valid);
    expect(result.ok && result.profile).toMatchObject({
      name: "My setup",
      preferences: { sources: SOURCE_TYPES, aurHelper: "auto" },
      custom: [],
    });
  });

  it("survives a round trip", () => {
    const profile = createProfile({
      name: "Máquina do trabalho 🐧",
      distro: "fedora",
      apps: [{ id: "git" }, { id: "vlc", source: "flatpak" }],
      custom: [{ manager: "snap", name: "yazi", classic: true }],
    });
    const result = parseProfile(serializeProfile(profile));
    expect(result.ok && createProfile(result.profile)).toMatchObject(profile);
  });

  it.each([
    ["", "The file is empty"],
    ["{\"version\": 1,", "not valid JSON"],
    ["[]", "must be a JSON object"],
    ["{\"hello\": true}", "not a BootStack profile"],
    ["{\"version\": 9, \"distro\": \"arch\"}", "format version 9"],
  ])("explains what is wrong with %j", (text, message) => {
    expect(errors(parseProfile(text)).join()).toContain(message);
  });

  it("points at the exact field", () => {
    expect(errors(parse({ ...valid, distro: "windows" }))[0]).toMatch(/^distro\|/);
    expect(errors(parse({ ...valid, apps: [{ id: "git" }, { id: "Bad ID" }] }))[0]).toMatch(/^apps\[1\]\.id\|/);
    expect(errors(parse({ ...valid, apps: [{ id: "git" }, { id: "git" }] }))[0]).toBe('apps[1]|Duplicate app "git"');
    expect(errors(parse({ ...valid, extra: 1 })).join()).toContain("extra");
    expect(errors(parse({ ...valid, preferences: { sources: [] } }))[0]).toMatch(/^preferences\.sources\|/);
  });

  it("warns about unknown apps instead of rejecting the profile", () => {
    const result = parse({ ...valid, apps: [{ id: "git" }, { id: "from-the-future" }] });
    expect(result.ok && result.warnings.map((warning) => warning.path)).toEqual(["apps[1].id"]);
  });

  it.each(["foo; rm -rf /", "$(id)", "`id`", "-y", "foo-", "a b", "a\nb", "a'b", "../x", ""])(
    "rejects the package name %j",
    (name) => {
      expect(parse({ ...valid, custom: [{ manager: "native", name }] }).ok).toBe(false);
    },
  );

  it.each(["g++", "libc6:i386", "python3.12", "@development-tools", "gtk+3.0", "_x"])("accepts the package name %j", (name) => {
    expect(parse({ ...valid, custom: [{ manager: "native", name }] }).ok).toBe(true);
  });

  it("wants full IDs for Flatpak and classic only for snaps", () => {
    expect(parse({ ...valid, custom: [{ manager: "flatpak", name: "vlc" }] }).ok).toBe(false);
    expect(parse({ ...valid, custom: [{ manager: "flatpak", name: "org.videolan.VLC" }] }).ok).toBe(true);
    expect(parse({ ...valid, custom: [{ manager: "apt", name: "vlc", classic: true }] }).ok).toBe(false);
  });

  it("rejects names that could break out of a comment", () => {
    expect(parse({ ...valid, name: "x\nrm -rf /" }).ok).toBe(false);
  });
});

const stepErrors = (step: unknown) => {
  const result = parseStep(step);
  return result.ok ? [] : result.errors.map((issue) => `${issue.path}|${issue.message}`);
};
const dotfiles = (fields: object) => ({ type: "dotfiles", repo: "https://github.com/you/dotfiles", ...fields });

describe("steps", () => {
  it("fills in the method of a dotfiles step and nothing else", () => {
    expect(parseStep(dotfiles({}))).toEqual({ ok: true, step: { ...dotfiles({}), method: "stow" } });
    expect(parseStep({ type: "shell", shell: "fish" })).toEqual({ ok: true, step: { type: "shell", shell: "fish" } });
  });

  it.each([
    "https://github.com/you/dotfiles",
    "https://github.com/you/dotfiles.git",
    "https://git.example.com:8443/~you/dots",
    "git@github.com:you/dotfiles.git",
    "ssh://git@example.com:2222/you/dotfiles",
    "ssh://example.com/you/dotfiles",
    "you@host:~/dotfiles",
  ])("accepts the repository %s", (repo) => {
    expect(stepErrors(dotfiles({ repo }))).toEqual([]);
  });

  it.each([
    "https://you:secret@github.com/you/dotfiles",
    `https://ghp_${"x".repeat(36)}@github.com/you/dotfiles`,
    "https://x-access-token:abc@github.com/you/dotfiles.git",
    "https://you@example.com:secret@github.com/you/dotfiles",
    "https://@github.com/you/dotfiles",
    "ssh://git:secret@example.com/you/dotfiles",
  ])("asks to take the credentials out of %s", (repo) => {
    expect(stepErrors(dotfiles({ repo }))).toEqual(["repo|Leave passwords and tokens out of the address. Setups are easy to share by accident"]);
  });

  it.each([
    "http://github.com/you/dotfiles",
    "file:///etc",
    "/etc/passwd",
    "ext::sh -c id",
    "https://github.com/",
    "https://github.com/you/dotfiles?token=abc",
    "https://github.com/you/dotfiles\nrm -rf ~",
    "https://github.com/$(id)",
    // Git and ssh would take these for options.
    "-uevil@host:path",
    "git@-oProxyCommand:path",
    "ssh://-oProxyCommand=id@host/path",
    "ssh://git@-oProxyCommand/path",
    "https://-x/path",
  ])("does not take %j for a repository", (repo) => {
    expect(stepErrors(dotfiles({ repo }))).toHaveLength(1);
  });

  it.each(["~/.dotfiles", "~/.config/dots", "~/src/my-dots_2", "~/...", "~/..dots", "~/a/"])("accepts the folder %s", (directory) => {
    expect(stepErrors(dotfiles({ directory }))).toEqual([]);
  });

  it.each(["~", "~/", "~/.", "~/./", "~/..", "~/../other", "~/../../etc", "~/a/..", "~/a/../../b", "~/a/./b", "/etc", "~root/x", "~/a b", "~/-x", "~/$(id)", "dots", "../dots"])(
    "does not accept the folder %j, which is outside the home or is the home itself",
    (directory) => {
      expect(stepErrors(dotfiles({ directory }))).toEqual(["directory|Must be a folder inside your home, like ~/.dotfiles"]);
    },
  );

  it("only takes the fields that the method uses", () => {
    for (const method of DOTFILES_METHODS) {
      expect(stepErrors(dotfiles({ method, packages: ["zsh"] })), method).toEqual(method === "stow" ? [] : ["packages|Only stow links single folders"]);
      expect(stepErrors(dotfiles({ method, directory: "~/dots" })), method).toEqual(method === "chezmoi" ? ["directory|chezmoi chooses its own folder"] : []);
      expect(stepErrors(dotfiles({ method, branch: "feature/x" })), method).toEqual([]);
    }
    expect(stepErrors(dotfiles({ packages: ["../x"] }))[0]).toMatch(/^packages\[0\]\|/);
    expect(stepErrors(dotfiles({ packages: ["-D"] }))[0]).toMatch(/^packages\[0\]\|/);
    expect(stepErrors(dotfiles({ branch: "--upload-pack=id" }))[0]).toMatch(/^branch\|/);
  });

  it.each(["a\nb", "a\rb", "a\tb", "a\0b", "a\u001b[2Kb", "a\u0085b", "a\u2028b", "echo safe \u202e; rm", "\u2066x"])("keeps the hidden characters of %j out of commands", (text) => {
    const message = "Must be a single line without control characters";
    expect(stepErrors({ type: "command", run: text })).toEqual([`run|${message}`]);
    expect(stepErrors({ type: "command", run: "true", name: text })).toEqual([`name|${message}`]);
    expect(stepErrors({ type: "command", run: "true", unless: text })).toEqual([`unless|${message}`]);
  });

  it("explains what is wrong without the words of a programmer", () => {
    expect(stepErrors({ type: "command", run: " " })).toEqual(["run|Enter a command"]);
    expect(stepErrors({ type: "command" })).toEqual(["run|This field is missing"]);
    expect(stepErrors({ type: "command", run: "true", name: "" })).toEqual(["name|Must not be empty"]);
    expect(stepErrors({ type: "command", run: "true", root: "yes" })).toEqual(["root|Must be true or false"]);
    expect(stepErrors({ type: "command", run: "x".repeat(LIMITS.command + 1) })).toEqual(["run|Must have at most 1000 characters"]);
    expect(stepErrors({ type: "shell", shell: "tcsh" })).toEqual([`shell|Must be one of: ${SHELLS.join(", ")}`]);
    expect(stepErrors({ type: "group", name: "docker", gid: 1 })).toEqual(['|Unknown field "gid"']);
    expect(stepErrors({ type: "group", name: "Docker" })).toEqual(["name|Must be a group name, like docker"]);
    expect(stepErrors({ type: "service", name: "a;b" })).toEqual(["name|Must be a service name, like docker or syncthing"]);
    for (const value of [{}, { type: "reboot" }, null, [], "x"]) {
      expect(stepErrors(value).join()).toContain("The step type must be one of: group, service, shell, dotfiles, command");
    }
    expect(errors(parse({ ...valid, name: 5 }))).toEqual(["name|Must be text"]);
    expect(errors(parse({ ...valid, apps: {} }))).toEqual(["apps|Must be a list"]);
    expect(errors(parse({ ...valid, createdAt: "yesterday" }))).toEqual(["createdAt|Must be a date and time, like 2026-01-31T12:00:00Z"]);
    expect(errors(parse({ ...valid, stacks: Array.from({ length: LIMITS.stacks + 1 }, (_, index) => `s${index}`) }))).toEqual([`stacks|Must have at most ${LIMITS.stacks} entries`]);
  });

  it("refuses two steps that do the same thing, and says which", () => {
    const steps = (...list: object[]) => errors(parse({ ...valid, steps: list }));
    expect(steps({ type: "shell", shell: "zsh" }, { type: "shell", shell: "fish" })).toEqual(['steps[1]|Duplicate step "shell"']);
    expect(steps({ type: "group", name: "docker" }, { type: "group", name: "docker" })).toEqual(['steps[1]|Duplicate step "group:docker"']);
    expect(steps(dotfiles({}), dotfiles({ repo: "https://example.com/other", directory: "~/.dotfiles" }))).toEqual(['steps[1]|Duplicate step "dotfiles:~/.dotfiles"']);
    expect(steps({ type: "command", run: "true" }, { type: "command", run: " true ", name: "Again" })).toEqual(['steps[1]|Duplicate step "command:true"']);
    expect(steps(dotfiles({}), dotfiles({ directory: "~/other" }), dotfiles({ method: "chezmoi" }))).toEqual([]);
    // Known services say themselves who they run for.
    expect(steps({ type: "service", name: "syncthing" }, { type: "service", name: "syncthing", user: true })).toEqual(['steps[1]|Duplicate step "service:user:syncthing"']);
    expect(steps({ type: "service", name: "syncthing", user: false }, { type: "service", name: "syncthing", user: true })).toEqual([]);
    // The unit names of all distros are one service.
    expect(steps({ type: "service", name: "sshd" }, { type: "service", name: "ssh.service" })).toEqual(['steps[1]|Duplicate step "service:sshd"']);
    expect(steps({ type: "command", run: "true" }, { type: "command", run: "true", root: true })).toEqual([]);
  });

  it("gives every kind of step its own key", () => {
    const profile = createProfile({
      steps: [{ type: "group", name: "x" }, { type: "service", name: "x" }, { type: "service", name: "x", user: true }, { type: "command", run: "x" }, { type: "command", run: "x", root: true }],
    });
    expect(new Set(profile.steps.map(stepKey)).size).toBe(5);
  });
});

describe("stacks and exclude", () => {
  it("warns about stacks and apps from another version, and keeps them", () => {
    const result = parse({ ...valid, stacks: ["base", "from-the-future"], apps: [{ id: "git" }, { id: "nope" }] });
    if (!result.ok) throw new Error("not valid");
    expect(result.warnings.map((warning) => warning.path)).toEqual(["stacks[1]", "apps[1].id"]);
    expect(result.warnings[0]?.message).toBe('"from-the-future" is not a stack in this version of BootStack and will be skipped');
    expect(result.profile.stacks).toEqual(["base", "from-the-future"]);
  });

  it("points at duplicates and malformed IDs", () => {
    expect(errors(parse({ ...valid, stacks: ["base", "base"] }))).toEqual(['stacks[1]|Duplicate stack "base"']);
    expect(errors(parse({ ...valid, stacks: ["Base"] }))[0]).toMatch(/^stacks\[0\]\|Must be an ID/);
    expect(errors(parse({ ...valid, exclude: ["../x"] }))[0]).toMatch(/^exclude\[0\]\|Must be an ID/);
  });
});

describe("files", () => {
  const profiles = randomProfiles(300);
  const reopen = (profile: Profile): Profile => {
    const result = parseProfile(serializeProfile(profile));
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    const { $schema, ...rest } = result.profile;
    expect($schema).toBe(PROFILE_SCHEMA_URL);
    return rest;
  };

  it("open again exactly as they were saved", () => {
    for (const profile of profiles) {
      const again = reopen(profile);
      expect(again).toEqual(profile);
      expect(sameSetup(again, profile)).toBe(true);
      expect(serializeProfile(again)).toBe(serializeProfile(profile));
    }
  });

  it("leave out what only repeats a default, and still mean the same", () => {
    expect(compactProfile(createProfile())).toEqual({ version: 1, name: "My setup", distro: "ubuntu" });
    for (const profile of profiles) {
      const compact = compactProfile(profile);
      expect(validateProfile(JSON.parse(JSON.stringify(compact)))).toMatchObject({ ok: true, profile });
      expect(Object.values(compact).filter((value) => Array.isArray(value) && value.length === 0)).toEqual([]);
    }
  });

  it("from before stacks and steps still open", () => {
    const old = {
      $schema: PROFILE_SCHEMA_URL,
      version: 1,
      name: "Old machine",
      description: "",
      createdAt: "2025-12-01T10:00:00.000Z",
      distro: "debian",
      preferences: { sources: ["native", "flatpak"], aurHelper: "yay" },
      apps: [{ id: "git" }, { id: "vlc", source: "flatpak" }],
      custom: [{ manager: "snap", name: "hello-world", classic: false }],
    };
    expect(parse(old)).toEqual({ ok: true, warnings: [], profile: { ...old, stacks: [], exclude: [], steps: [] } });
  });

  it("are never too large to open, even at every limit", () => {
    // Quotes take two characters in JSON, and these letters three bytes in the file.
    const long = (length: number, index: number) => `${index}`.padEnd(length, '"');
    const profile = createProfile({
      stacks: Array.from({ length: LIMITS.stacks }, (_, index) => `stack-${index}`.padEnd(64, "x")),
      exclude: Array.from({ length: LIMITS.apps }, (_, index) => `app-${index}`.padEnd(64, "x")),
      apps: Array.from({ length: LIMITS.apps }, (_, index) => ({ id: `app-${index}`.padEnd(64, "x"), source: "flatpak" as const })),
      custom: Array.from({ length: LIMITS.custom }, (_, index) => ({ manager: "snap" as const, name: `p${index}`.padEnd(LIMITS.packageName, "x"), classic: false })),
      steps: Array.from({ length: LIMITS.steps }, (_, index) => ({
        type: "command" as const,
        run: long(LIMITS.command, index),
        name: "\u5de5".repeat(LIMITS.name),
        unless: long(LIMITS.command, index),
        root: false,
      })),
    });
    expect(parseProfile(serializeProfile(profile)).ok).toBe(true);
    expect(Buffer.byteLength(serializeProfile(profile))).toBeLessThan(LIMITS.bytes);
    const link = createProfile({ ...profile, steps: [] });
    expect(decodeProfile(encodeProfile(link))).toMatchObject({ ok: true });
  });

  it("open with a byte order mark and Windows line ends", () => {
    expect(parseProfile(`\uFEFF${JSON.stringify(valid, null, 2).replaceAll("\n", "\r\n")}`).ok).toBe(true);
  });

  it("do not smuggle in unknown fields", () => {
    expect(errors(parseProfile('{"version":1,"distro":"arch","__proto__":{"apps":[]}}'))).toEqual(['|Unknown field "__proto__"']);
    expect(errors(parse({ ...valid, apps: [{ id: "git", run: "id" }] }))).toEqual(['apps[0]|Unknown field "run"']);
  });
});

describe("JSON Schema", () => {
  it("describes the new fields and the same limits", () => {
    const { properties } = profileJsonSchema() as { properties: Record<string, { items?: unknown; maxItems?: number }> };
    expect(Object.keys(properties)).toEqual(expect.arrayContaining(["stacks", "exclude", "steps"]));
    expect(properties.steps?.maxItems).toBe(LIMITS.steps);
    // Editors check the folder with this pattern, so it must be as strict as ours.
    const pattern = /"directory":\{[^}]*"pattern":"((?:[^"\\]|\\.)*)"/.exec(JSON.stringify(properties.steps))?.[1];
    const folder = new RegExp(JSON.parse(`"${pattern ?? ""}"`) as string);
    expect(folder.test("~/.dotfiles")).toBe(true);
    expect(folder.test("~/../x")).toBe(false);
  });

  it("refuses in an editor what the parser refuses", () => {
    const check = new Ajv2020({ formats: { "date-time": true } }).compile(profileJsonSchema());
    const repo = "https://github.com/you/dotfiles";
    const cases: [string, object, boolean][] = [
      ["nothing special", {}, true],
      ["a blank name", { name: "  " }, false],
      ["a name with a mark that reorders text", { name: "a\u202ab" }, false],
      ["an empty description", { description: "" }, true],
      ["a shell in a package name", { custom: [{ manager: "apt", name: "x; reboot" }] }, false],
      ["an option as a package name", { custom: [{ manager: "apt", name: "-y" }] }, false],
      ["a Flatpak by its short name", { custom: [{ manager: "flatpak", name: "vlc" }] }, false],
      ["a Flatpak by its ID", { custom: [{ manager: "flatpak", name: "org.videolan.VLC" }] }, true],
      ["a classic apt package", { custom: [{ manager: "apt", name: "yazi", classic: true }] }, false],
      ["a classic snap", { custom: [{ manager: "snap", name: "yazi", classic: true }] }, true],
      ["an address that is none", { steps: [{ type: "dotfiles", repo: "hello" }] }, false],
      ["a token in an address", { steps: [{ type: "dotfiles", repo: "https://me:secret@github.com/you/dotfiles" }] }, false],
      ["an address for ssh", { steps: [{ type: "dotfiles", repo: "git@github.com:you/dotfiles.git" }] }, true],
      ["folders for stow, the default", { steps: [{ type: "dotfiles", repo, packages: ["zsh"] }] }, true],
      ["folders without stow", { steps: [{ type: "dotfiles", repo, method: "bare", packages: ["zsh"] }] }, false],
      ["a folder for chezmoi", { steps: [{ type: "dotfiles", repo, method: "chezmoi", directory: "~/dotfiles" }] }, false],
      ["a command of two lines", { steps: [{ type: "command", run: "a\nb" }] }, false],
      ["a command", { steps: [{ type: "command", run: "a && b" }] }, true],
      ["a stack twice", { stacks: ["base", "base"] }, false],
      ["an app twice", { apps: [{ id: "git" }, { id: "git" }] }, false],
      ["a step twice", { steps: [{ type: "shell", shell: "zsh" }, { type: "shell", shell: "zsh" }] }, false],
    ];
    for (const [what, fields, fine] of cases) {
      const setup = { version: 1, distro: "arch", ...fields };
      expect([check(setup), validateProfile(setup).ok], what).toEqual([fine, fine]);
    }
    for (const profile of randomProfiles(200)) expect(check(compactProfile(profile)), JSON.stringify(check.errors)).toBe(true);
  });

  it("never repeats control characters from a stranger's setup", () => {
    const wild = "\u001b[2J\u001b]0;gotcha\u0007";
    const texts = [
      `{"version":1,"distro":"arch",${JSON.stringify(wild)}:1}`,
      JSON.stringify({ version: 1, distro: "arch", custom: [{ manager: "apt", name: wild }, { manager: "apt", name: wild }] }),
      `${wild}{`,
    ];
    for (const text of texts) {
      const messages = errors(parseProfile(text)).join("\n");
      expect(messages).not.toBe("");
      expect(messages).not.toMatch(/[^\P{Cc}\n]/u);
    }
    expect(errors(parse({ ...valid, ["x".repeat(5000)]: 1 })).join().length).toBeLessThan(400);
  });

  it("describes the input format", () => {
    const schema = profileJsonSchema();
    expect(schema.required).toEqual(["version"]);
    expect(schema.anyOf).toEqual([{ required: ["distro"] }, { required: ["extends"] }]);
    expect(Object.keys(schema.properties as object)).toEqual(
      expect.arrayContaining(["version", "distro", "apps", "custom", "preferences"]),
    );
  });
});

describe("share links", () => {
  const profile = createProfile({ name: "Ação & café", distro: "debian", apps: CATALOG.map((app) => ({ id: app.id })) });

  it("keeps the setup in the fragment and restores it exactly", () => {
    const url = new URL(buildShareUrl(profile, "https://example.com/"));
    expect(url.pathname).toBe("/dashboard");
    expect(url.search).toBe("");
    const token = shareTokenFrom(url.toString());
    const result = decodeProfile(token ?? "");
    expect(result.ok && result.profile).toEqual(profile);
  });

  it("stays short, even with the whole catalog", () => {
    expect(buildShareUrl(profile).length).toBeLessThan(4000);
    expect(encodeProfile(createProfile({ apps: [{ id: "git" }] })).length).toBeLessThan(260);
  });

  it("detects damage at any cut", () => {
    const token = encodeProfile(profile);
    for (const length of [0, 1, 2, 10, Math.floor(token.length / 2), token.length - 4]) {
      expect(decodeProfile(token.slice(0, length)).ok, `cut at ${length}`).toBe(false);
    }
    expect(decodeProfile("1.%%%").ok).toBe(false);
    expect(errors(decodeProfile("3.abc")).join()).toContain("newer BootStack");
  });

  it("refuses decompression bombs", () => {
    const bomb = deflateSync(strToU8(" ".repeat(20_000_000)));
    expect(decodeProfile(`1.${Buffer.from(bomb).toString("base64url")}`).ok).toBe(false);
  });

  it("finds no setup in ordinary links", () => {
    expect(shareTokenFrom("https://example.com/dashboard")).toBeNull();
    expect(shareTokenFrom("https://example.com/#features")).toBeNull();
  });
});
