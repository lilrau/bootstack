import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { programCommand } from "../src/program";
import { CLI } from "./lab";

describe("the name of the program in hints", () => {
  it("is what the reader can type", () => {
    expect(programCommand("/usr/local/bin/bootstack", "/home/you")).toBe("bootstack");
    expect(programCommand("/home/you/bootstack.mjs", "/home/you")).toBe("node bootstack.mjs");
    expect(programCommand("/home/you/tools/bootstack.mjs", "/home/you/setups")).toBe("node ../tools/bootstack.mjs");
    // Going up through many folders is longer than the full path.
    expect(programCommand("/opt/bootstack.mjs", "/home/you/a/b/c/d")).toBe("node /opt/bootstack.mjs");
    expect(programCommand("/home/you/my tools/bootstack.mjs", "/home/you")).toBe("node 'my tools/bootstack.mjs'");
  });

  it("is the file when it runs from one", () => {
    const { stderr } = spawnSync(process.execPath, [CLI, "plan", "x.json", "--nope"], { cwd: "/", encoding: "utf8", env: { PATH: "" } });
    expect(stderr).toContain(`See: node ${CLI.slice(1)} plan --help`);
  });
});
