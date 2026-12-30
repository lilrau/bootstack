import { CATALOG, createPlan, createProfile, DISTRO_IDS, generateReadme, generateScript, serializeProfile } from "@bootstack/core";
import { describe, expect, it } from "vitest";
import { firstStepLine, highlightJson, highlightMarkdown, highlightShell, type Token } from "../../lib/highlight";

const plain = (lines: Token[][]) => lines.map((line) => line.map((token) => token.text).join("")).join("\n");

describe("highlightShell", () => {
  const scripts = DISTRO_IDS.map((distro) =>
    generateScript(createPlan(createProfile({ distro, name: "Tom's \"$(setup)\"", apps: CATALOG.map((app) => ({ id: app.id })) }))),
  );

  it("never changes the text it colors", () => {
    for (const script of scripts) {
      expect(plain(highlightShell(script))).toBe(script);
    }
  });

  it("tells comments, strings, variables and commands apart", () => {
    const [line] = highlightShell('  as_root cp "$file" \'a b\' $dest # done');
    expect(line?.filter((token) => token.text.trim()).map((token) => [token.kind, token.text.trim()])).toEqual([
      ["command", "as_root"],
      ["text", "cp"],
      ["string", '"$file"'],
      ["string", "'a b'"],
      ["variable", "$dest"],
      ["comment", "# done"],
    ]);
  });

  it("finds where the install steps start", () => {
    for (const script of scripts) expect(script.split("\n")[firstStepLine(script)]).toBe("main() {");
  });
});

describe("the other files", () => {
  const profile = createProfile({ name: 'A "quoted" name', apps: [{ id: "git" }, { id: "vlc", source: "flatpak" }], steps: [{ type: "shell", shell: "zsh" }] });

  it("keep their text", () => {
    const json = serializeProfile(profile);
    const readme = generateReadme(profile, "https://example.com");
    expect(plain(highlightJson(json))).toBe(json);
    expect(plain(highlightMarkdown(readme))).toBe(readme);
  });

  it("show keys apart from values, and headings apart from text", () => {
    expect(highlightJson('  "id": "git", 12').flat().filter((token) => token.kind !== "text").map((token) => [token.kind, token.text])).toEqual([["command", '"id"'], ["string", '"git"'], ["keyword", "12"]]);
    expect(highlightMarkdown("# Title\nplain `code`").map((line) => line.map((token) => token.kind))).toEqual([["command"], ["text", "string"]]);
  });
});
