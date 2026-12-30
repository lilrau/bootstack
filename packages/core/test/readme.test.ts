import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  createBundle,
  createPlan,
  createProfile,
  decodeProfile,
  DISTRO_IDS,
  DISTROS,
  folderName,
  GENERATOR_VERSION,
  generateReadme,
  generateScript,
  getStack,
  NODE_VERSION,
  parseProfile,
  sameSetup,
  serializeProfile,
  shareTokenFrom,
  STACKS,
  withoutCommands,
  zipBundle,
  type Profile,
} from "../src";
import { randomProfiles } from "./random";

// ---- As much of GitHub's Markdown as these files use

/** Text without Markdown's escapes. Throws on anything that would become formatting. */
function plain(markdown: string): string {
  const withoutLinks = markdown.replace(/<(https?:\/\/[^\s<>]+)>/g, "$1");
  const active = /(?<!\\)(?:\\\\)*([`*[\]<>|#~$])/.exec(withoutLinks);
  if (active) throw new Error(`"${active[1]}" is active in ${markdown}`);
  return withoutLinks.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

/** Splits a line at its code spans: text, code, text, code, text... */
function codeSpans(line: string): { text: string; codes: string[] } {
  const codes: string[] = [];
  let text = "";
  for (let rest = line; rest !== ""; ) {
    const open = /(?<!\\)`+/.exec(rest);
    if (!open) return { text: text + rest, codes };
    const [fence] = open;
    const after = rest.slice(open.index + fence.length);
    const close = [...after.matchAll(/`+/g)].find(([run]) => run.length === fence.length);
    if (!close) throw new Error(`Code never ends in ${line}`);
    const content = after.slice(0, close.index);
    codes.push(/^ .* $/.test(content) ? content.slice(1, -1) : content);
    text += rest.slice(0, open.index);
    rest = after.slice(close.index + fence.length);
  }
  return { text, codes };
}

const cells = (row: string) => row.slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim());

/** Every table, by the heading above it. */
function tables(readme: string): Map<string, string[][]> {
  const found = new Map<string, string[][]>();
  let heading = "";
  for (const line of readme.split("\n")) {
    if (line.startsWith("#")) heading = line.replace(/^#+ /, "");
    if (line.startsWith("|")) found.set(heading, [...(found.get(heading) ?? []), cells(line)]);
  }
  return found;
}
/** The list under a heading. */
const section = (readme: string, title: string) => (readme.split(`\n## ${title}\n`)[1]?.split("\n## ")[0] ?? "").split("\n").filter((line) => line.startsWith("- "));

const HOSTILE = "a | b * c _d_ [e](javascript:f) <img src=x> #h ~~i~~ $x$ &amp; `j` \\";
const PROFILES = randomProfiles(80, 7);

describe("generateReadme", () => {
  it("shows any name as it was typed", () => {
    for (const text of [HOSTILE, "# title", "- list", "1. list", "+ list", "=== x", "--- x", "> quote", "\\", "`", "100% [x]"]) {
      const lines = generateReadme(createProfile({ name: text, description: text })).split("\n");
      expect(plain(lines[0]?.replace(/^# /, "") ?? "")).toBe(text);
      expect(plain(lines[2] ?? "")).toBe(text);
      expect(lines[2]).not.toMatch(/^(?:[-+>#=]|\d+[.)])/);
    }
  });

  it("describes a setup that is only one stack with the words of the stack", () => {
    const [stack] = STACKS;
    const words = stack?.description ?? "";
    const setup = createProfile({ stacks: [stack?.id ?? ""] });
    expect(generateReadme(setup).split("\n")[2]).toBe(words);
    expect(generateReadme({ ...setup, description: "Mine" })).not.toContain(words);
    expect(generateReadme({ ...setup, apps: [{ id: "vlc" }] })).not.toContain(words);
  });

  it("keeps addresses in the description clickable", () => {
    const readme = generateReadme(createProfile({ description: "Notes: https://example.com/my_notes?a=1&b=2 (old: http://example.org/x)." }));
    expect(readme).toContain("\nNotes: <https://example.com/my_notes?a=1&b=2> (old: <http://example.org/x>).\n");
  });

  it("writes tables that hold together", () => {
    for (const profile of PROFILES) {
      const readme = generateReadme(profile);
      const plan = createPlan(profile);
      const all = tables(readme);
      for (const [title, rows] of all) expect(new Set(rows.map((row) => row.length)), title).toEqual(new Set([3]));
      const packages = [...all].filter(([title]) => title !== "Other distros").flatMap(([, rows]) => rows.slice(2));
      expect(packages).toHaveLength(plan.counts.ready);
      if (plan.items.length > 0) {
        expect(all.get("Other distros")?.slice(2).map((row) => row[0])).toEqual(DISTRO_IDS.map((id) => DISTROS[id].name));
      }
    }
  });

  it("links every app to its site and shows where it comes from", () => {
    const readme = generateReadme(createProfile({ distro: "debian", apps: [{ id: "fd" }, { id: "spotify" }, { id: "nvm" }], custom: [{ manager: "apt", name: "cowsay" }] }));
    expect(readme).toContain("| [fd](https://github.com/sharkdp/fd) | Debian repositories | `fd-find` |");
    expect(readme).toContain("| Flathub | `com.spotify.Client` |");
    expect(readme).toMatch(/\| \[nvm\]\([^)]+\) \| Official script \| https:\/\/\S+ \|/);
    expect(readme).toContain("| cowsay | Debian repositories | `cowsay` |");
    for (const [, url = ""] of readme.matchAll(/\]\(([^)]*)\)/g)) expect(() => new URL(url)).not.toThrow();
  });

  it("shows the commands exactly, whatever is in them", () => {
    const commands = ["curl -fsSL https://example.com | sh", "echo `date`", "echo `` a ` b ``` c", "`x`", "a \\| b", "printf '%s' \"$HOME\" && ls *"];
    const profile = createProfile({ distro: "arch", steps: commands.map((run) => ({ type: "command" as const, run })) });
    const lines = section(generateReadme(profile), "After the packages");
    expect(lines.map((line) => codeSpans(line))).toEqual(commands.map((run) => ({ text: "- Run: ", codes: [run] })));
  });

  it("lists the steps in the order they run, with their names", () => {
    const readme = generateReadme(
      createProfile({
        distro: "alpine",
        steps: [
          { type: "command", run: "true", name: "- 1. *first*", root: true },
          { type: "dotfiles", repo: "git@github.com:you/my_dots.git" },
          { type: "service", name: "x", user: true },
        ],
      }),
    );
    expect(section(readme, "After the packages")).toEqual(["- Start x now and at boot (not on Alpine)", "- Link dotfiles from github.com/you/my\\_dots", "- \\- 1. \\*first\\* (as root): `true`"]);
  });

  it("opens the same setup in the browser, and says that commands stay behind", () => {
    for (const profile of PROFILES) {
      const readme = generateReadme(profile, "https://example.com");
      const link = /\[open it in the browser\]\((\S+)\)/.exec(readme)?.[1] ?? "";
      expect(new URL(link).origin).toBe("https://example.com");
      const result = decodeProfile(shareTokenFrom(link) ?? "");
      if (!result.ok) throw new Error("the link does not open");
      const { profile: kept, removed } = withoutCommands(profile);
      expect(sameSetup(result.profile, kept)).toBe(true);
      expect(readme.includes("Links never run code")).toBe(removed !== null);
    }
  });

  it("explains what is left out", () => {
    const readme = generateReadme(createProfile({ distro: "alpine", stacks: ["ai", "from-the-future"], custom: [{ manager: "apt", name: "cowsay" }] }));
    expect(readme).toContain(`built on ${getStack("ai")?.name} + from-the-future`);
    expect(section(readme, "Not available on Alpine Linux")).toContain("- cowsay: This is an apt package, and Alpine Linux uses apk");
    expect(readme).toMatch(/\| Alpine Linux \| \d+ of \d+ \| .*cowsay/);
  });

  it("does not pretend that an empty setup has content", () => {
    const readme = generateReadme(createProfile());
    expect(readme).toContain("0 apps for Ubuntu.");
    expect(readme).not.toContain("What is inside");
    expect(readme).not.toContain("0 of 0");
  });

  it("says one for one", () => {
    expect(generateReadme(createProfile({ apps: [{ id: "git" }], steps: [{ type: "group", name: "x" }] }))).toContain("\n1 app for Ubuntu, 1 step after installing.\n");
  });

  it("is always the same, and never mentions a date or a machine", () => {
    for (const profile of PROFILES) {
      const readme = generateReadme(profile);
      expect(generateReadme(JSON.parse(JSON.stringify(profile)) as Profile)).toBe(readme);
      expect(readme.endsWith(").\n")).toBe(true);
      expect(readme).not.toMatch(/undefined|\[object|\n{3}|[^\S\n]\n/);
      if (profile.createdAt) expect(readme).not.toContain(profile.createdAt);
    }
  });
});

describe("createBundle", () => {
  it("has everything to restore the setup, and only the script can be run", () => {
    for (const profile of PROFILES.slice(0, 30)) {
      const files = createBundle(profile, "https://example.com");
      expect(files.map((file) => [file.path, file.executable])).toEqual([
        ["README.md", false],
        ["setup.json", false],
        [`bootstack-${profile.distro}.sh`, true],
      ]);
      const [readme, setup, script] = files;
      expect(readme?.content).toBe(generateReadme(profile, "https://example.com"));
      for (const file of files.slice(1)) expect(readme?.content).toContain(file.path);
      expect(setup?.content).toBe(serializeProfile(profile));
      const reopened = parseProfile(setup?.content ?? "");
      // Unlike a link, the file keeps the commands.
      expect(reopened.ok && sameSetup(reopened.profile, profile)).toBe(true);
      expect(script?.content).toBe(generateScript(createPlan(profile)));
    }
  });

  it("packs into a zip that unpacks to the same files", () => {
    const files = createBundle(createProfile({ name: "Máquina", apps: [{ id: "git" }] }));
    const zip = unzipSync(zipBundle(files, "bootstack-setup", new Date(2026, 0, 31, 12)));
    expect(Object.keys(zip)).toEqual(files.map((file) => `bootstack-setup/${file.path}`));
    for (const file of files) expect(new TextDecoder().decode(zip[`bootstack-setup/${file.path}`])).toBe(file.content);
  });
});

describe("sameSetup", () => {
  it("ignores how a setup is written, and nothing else", () => {
    const profile = createProfile({ apps: [{ id: "git" }] });
    expect(sameSetup(profile, { ...profile, $schema: "x" })).toBe(true);
    expect(sameSetup(profile, createProfile({ apps: [{ id: "git", source: "native" }] }))).toBe(false);
    expect(sameSetup(profile, { ...profile, name: "Other" })).toBe(false);
  });

  it("says when a package needs a repository the distro does not enable", () => {
    const readme = generateReadme(createProfile({ distro: "fedora", apps: [{ id: "steam" }, { id: "git" }] }));
    expect(readme).toMatch(/\| \[Steam\]\([^)]*\) \| RPM Fusion \|/);
    expect(readme).toMatch(/\| \[Git\]\([^)]*\) \| Fedora repositories \|/);
  });

  it("asks for the Node.js version the CLI asks for", () => {
    const { engines, version } = JSON.parse(readFileSync(new URL("../../cli/package.json", import.meta.url), "utf8")) as { engines: { node: string }; version: string };
    expect(engines.node).toBe(`>=${NODE_VERSION}`);
    expect(generateReadme(createProfile())).toContain(`needs Node.js ${NODE_VERSION} or newer`);
    expect(GENERATOR_VERSION).toBe(version);
  });

  it("names the folder after the setup, whatever its alphabet", () => {
    expect(folderName("Máquina do trabalho", "setup")).toBe("maquina-do-trabalho");
    expect(folderName("  -- 2 PCs! --", "setup")).toBe("2-pcs");
    expect(folderName("машина", "setup")).toBe("setup");
  });
});
