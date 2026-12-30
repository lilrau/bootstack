import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlan, createProfile, DISTRO_IDS, generateScript } from "../src";
import { setupsFor } from "./setups";
import { execute, findShellcheck, SHELLS_HERE } from "./tools";

let directory: string;
beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "bootstack-static-"));
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/** Comments, settings, headings and lists of plain names: they cannot change how the rest is read. */
const PLAIN = new RegExp(
  [
    "#.*",
    "[A-Z_]+=(?:\\d+|'[^']*')",
    ' +stage [a-z]+ "[A-Za-z ]+"',
    " +[A-Za-z0-9@_][A-Za-z0-9@._+:-]*(?: \\\\)?",
    " {4}(?:apt|pacman|dnf|zypper|apk|vendor|flathub|aur|snap|installers) +[A-Za-z0-9@._+: -]+",
    " {15}[A-Za-z0-9@._+: -]+",
  ]
    .map((line) => `^(?:${line})\\n`)
    .join("|"),
  "gm",
);
/** ShellCheck takes most of the time, so it sees each kind of script once. */
const checked = new Set<string>();

describe("static validation", () => {
  it.concurrent.for(DISTRO_IDS)(
    "every %s script passes every shell and ShellCheck with nothing disabled",
    { timeout: 600_000 },
    async (distro, { expect }) => {
      const folder = join(directory, distro);
      mkdirSync(folder);
      const files: string[] = [];
      const different: string[] = [];
      for (const [name, setup] of Object.entries(setupsFor(distro))) {
        const content = generateScript(createPlan(createProfile(setup)));
        expect(content.startsWith("#!/bin/sh\n")).toBe(true);
        expect(content).not.toMatch(/^\s*# shellcheck disable/m);
        expect(content).not.toMatch(/\|\| true/);
        expect(content).not.toMatch(/undefined|\[object/);
        const file = join(folder, `${name}.sh`);
        writeFileSync(file, content);
        files.push(file);
        const skeleton = content.replace(PLAIN, "");
        if (!checked.has(skeleton)) different.push(file);
        checked.add(skeleton);
      }
      const shellcheck = await findShellcheck();
      const checks = [
        ...files.flatMap((file) => SHELLS_HERE.map((shell) => ({ command: shell.command, args: [...shell.args, "-n", file] }))),
        ...different.map((file) => ({ command: shellcheck, args: ["--severity=style", "--format=gcc", file] })),
      ];
      const results = await Promise.all(checks.map(async (check) => ({ ...check, ...(await execute(check.command, check.args)) })));
      expect(results.filter((result) => result.status !== 0 || result.stdout + result.stderr !== "")).toEqual([]);
    },
  );

  it("sees every kind of script", () => {
    expect(checked.size).toBeGreaterThan(100);
  });

  it("keeps the generated runtime in sync with runtime.sh", () => {
    const check = spawnSync("node", ["scripts/build-runtime.mjs", "--check"], { encoding: "utf8" });
    expect(check.stderr).toBe("");
    expect(check.status).toBe(0);
  });
});
