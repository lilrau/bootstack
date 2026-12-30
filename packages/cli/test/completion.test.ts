import { DISTRO_IDS, STACKS } from "@bootstack/core";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { COMMANDS } from "../src/commands";
import { findCommand, Lab } from "./lab";

const lab = new Lab();
afterAll(() => lab.remove());

const files: Record<string, string> = {};
beforeAll(async () => {
  for (const shell of ["bash", "zsh", "fish"]) {
    const { status, stdout } = await lab.bootstack(["completion", shell]);
    expect(status).toBe(0);
    files[shell] = lab.write(`completion.${shell}`, stdout);
  }
  lab.write("my-setup.json", "{}");
});

describe("completion", () => {
  const checks: [string, string[]][] = [
    ["bash", ["-n"]],
    ["zsh", ["-n"]],
    ["fish", ["--no-execute"]],
  ];
  for (const [shell, args] of checks) {
    it.runIf(findCommand(shell))(`is valid ${shell}`, () => {
      const result = spawnSync(shell, [...args, files[shell] ?? ""], { encoding: "utf8" });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    });
  }

  it("knows every command and option in every shell", () => {
    for (const shell of ["bash", "zsh", "fish"]) {
      const script = lab.read(`completion.${shell}`);
      for (const command of COMMANDS) {
        expect(script).toContain(command.name);
        for (const name of Object.keys(command.options)) expect(script).toContain(shell === "fish" ? `-l ${name} ` : `--${name}`);
      }
    }
  });

  /** Asks the function the way readline does: with the line split into words. */
  function complete(...words: string[]): string[] {
    const program = `source "$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(( $# - 1 )); _bootstack; printf '%s\\n' "\${COMPREPLY[@]}"`;
    const result = spawnSync("bash", ["--norc", "-c", program, "bash", files.bash ?? "", ...words], { encoding: "utf8", cwd: lab.directory });
    expect(result.stderr).toBe("");
    return result.stdout.split("\n").filter(Boolean);
  }

  it.runIf(findCommand("bash"))("completes in bash", () => {
    expect(complete("bootstack", "")).toEqual(expect.arrayContaining(COMMANDS.map((command) => command.name)));
    expect(complete("bootstack", "pl")).toEqual(["plan"]);
    expect(complete("bootstack", "apply", "--pack")).toEqual(["--packages-only"]);
    // Aliases take the same options.
    expect(complete("bootstack", "install", "--pack")).toEqual(["--packages-only"]);
    expect(complete("bootstack", "plan", "--distro", "")).toEqual([...DISTRO_IDS]);
    expect(complete("bootstack", "plan", "-d", "fe")).toEqual(["fedora"]);
    // bash hands over "--distro=ar" in three words.
    expect(complete("bootstack", "plan", "--distro", "=", "ar")).toEqual(["arch"]);
    expect(complete("bootstack", "plan", "--distro", "=")).toEqual([...DISTRO_IDS]);
    expect(complete("bootstack", "plan", "gam")).toEqual(["gaming"]);
    expect(complete("bootstack", "plan", "base+gam")).toEqual(["base+gaming"]);
    expect(complete("bootstack", "plan", "my-")).toEqual(["my-setup.json"]);
    expect(complete("bootstack", "plan", "")).toEqual(expect.arrayContaining([...STACKS.map((stack) => stack.id), "my-setup.json"]));
    expect(complete("bootstack", "info", "vscod")).toEqual(expect.arrayContaining(["vscode", "vscodium"]));
    expect(complete("bootstack", "completion", "")).toEqual(["bash", "zsh", "fish"]);
    expect(complete("bootstack", "help", "me")).toEqual(["merge"]);
    expect(complete("bootstack", "scan", "--name", "x")).toEqual([]);
  });
});
