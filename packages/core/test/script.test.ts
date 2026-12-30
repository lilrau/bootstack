import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPlan, createProfile, generateScript, shellQuote } from "../src";
import { everyApp, type Overrides } from "./setups";
import { Machine } from "./tools";

const script = (overrides: Overrides) => generateScript(createPlan(createProfile(overrides)));

describe("content", () => {
  it("is identical for identical setups", () => {
    const profile = { distro: "arch", apps: everyApp } as const;
    expect(script(profile)).toBe(script(profile));
  });

  it("only contains the parts it needs", () => {
    const small = script({ distro: "debian", apps: [{ id: "git" }] });
    expect(small).not.toMatch(/flatpak_install|snap_install|aur_install|add_apt_repo|script_install/);
    expect(script({ distro: "arch", apps: [{ id: "steam" }] })).toContain("enable_multilib");
    expect(script({ distro: "rhel", apps: [{ id: "htop" }] })).toContain("enable_epel");
    expect(script({ distro: "fedora", apps: [{ id: "steam" }] })).toContain("enable_rpmfusion");
  });

  it("lists what it cannot install", () => {
    const content = script({ distro: "alpine", apps: [{ id: "git" }, { id: "minikube" }] });
    expect(content).toContain("# Not installed by this script:\n#   - minikube: No source in the catalog provides it");
    expect(content).toContain("UNAVAILABLE_COUNT=1");
  });

  it("quotes for the shell", () => {
    for (const value of ["it's", "$HOME", "`id`", "a\\b", "\"", "'; exit 9; '"]) {
      const result = spawnSync("sh", ["-c", `printf %s ${shellQuote(value)}`], { encoding: "utf8" });
      expect(result.stdout).toBe(value);
    }
  });
});

/**
 * Runs scripts for real against a fake Debian: stub commands that keep an
 * "installed" database in a file and log every call that would change a system.
 */
describe("behavior", () => {
  let machine: Machine;
  const installed = () => join(machine.folder, "installed");

  async function run(content: string, args: string[], env: Record<string, string> = {}) {
    machine.calls();
    const result = await machine.run(content, args, { env });
    return { ...result, calls: machine.calls() };
  }

  beforeAll(() => {
    machine = new Machine({ distro: "debian" });
    writeFileSync(installed(), "");
    machine.command(
      "apt-get",
      `note "apt-get $*"
case "$*" in *update) exit 0 ;; esac
names=''
seen=0
for word in "$@"; do
  if [ "$seen" -eq 1 ] && [ "$word" != -y ]; then names="$names $word"; fi
  if [ "$word" = install ]; then seen=1; fi
done
case "$names" in *broken*) echo "E: Unable to locate package broken" >&2; exit 100 ;; esac
for name in $names; do echo "$name" >>"$STATE/installed"; done`,
    );
    machine.command("dpkg-query", 'for last in "$@"; do :; done; grep -qx "$last" "$STATE/installed" && printf installed');
    machine.command(
      "curl",
      `note "curl $*"
output=''
options=$1
while [ $# -gt 0 ]; do if [ "$1" = -o ]; then output=$2; fi; shift; done
[ -z "\${OFFLINE:-}" ] || exit 6
if [ -n "\${FORBIDDEN:-}" ]; then case "$options" in *f*) exit 22 ;; *) exit 0 ;; esac; fi
[ "$output" = /dev/null ] || printf 'mkdir -p "$HOME/.local/bin"; touch "$HOME/.local/bin/uv"\\n' >"$output"`,
    );
  });
  afterAll(() => machine.remove());

  const setup = script({
    distro: "debian",
    apps: [{ id: "git" }, { id: "jq" }, { id: "uv", source: "script" }],
    custom: [{ manager: "native", name: "broken" }],
  });

  it("dry run prints the commands and changes nothing", async () => {
    const result = await run(setup, ["--dry-run", "--force"]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.calls.filter((call) => !call.includes("/dev/null"))).toEqual([]);
    expect(result.stdout).toContain("[dry-run] sudo env DEBIAN_FRONTEND=noninteractive");
    expect(result.stdout).toMatch(/install -y git jq broken/);
    expect(result.stdout).toContain("https://astral.sh/uv/install.sh");
    expect(result.stdout).toContain("nothing was changed");
    expect(readFileSync(installed(), "utf8")).toBe("");
  });

  it("isolates a broken package, reports it and exits with 1", async () => {
    const report = join(machine.folder, "report.tsv");
    const result = await run(setup, ["--yes", "--force", "--report", report]);
    expect(result.status).toBe(1);
    expect(result.calls.filter((call) => call.includes(" install ")).map((call) => call.replace(/.* install -y /, ""))).toEqual([
      "git jq broken",
      "git",
      "jq",
      "broken",
    ]);
    expect(readFileSync(report, "utf8").split("\n").filter(Boolean)).toEqual([
      "installed\tapt\tgit\t",
      "installed\tapt\tjq\t",
      "failed\tapt\tbroken\tthe package manager could not install it",
      "installed\tscript\tuv\t",
    ]);
    expect(result.stdout).toMatch(/Failed: +1\n +- broken \(apt\)/);
  });

  it("skips finished work on the second run", async () => {
    const result = await run(setup, ["--yes", "--force"]);
    expect(result.status).toBe(1);
    const installs = result.calls.filter((call) => call.includes(" install "));
    expect(installs).toHaveLength(1);
    expect(installs[0]).toMatch(/install -y broken$/);
    expect(result.calls.some((call) => call.includes("astral.sh"))).toBe(false);
    expect(result.stdout).toMatch(/Already present: +3/);
  });

  it("succeeds with exit code 0 when everything is there", async () => {
    const result = await run(script({ distro: "debian", apps: [{ id: "git" }] }), ["-y", "-f"]);
    expect(result.status, result.stderr).toBe(0);
  });

  it("refuses the wrong distro, no network and unattended use without --yes", async () => {
    const other = script({ distro: "alpine", apps: [{ id: "git" }] });
    const wrong = await run(other, ["--yes"]);
    expect(wrong.status).toBe(3);
    expect(wrong.stderr).toContain("This setup is for Alpine Linux");
    expect((await run(setup, ["--yes", "--force"], { OFFLINE: "1" })).stderr).toContain("Could not reach");
    const unattended = await run(setup, ["--force"]);
    expect(unattended.status).toBe(2);
    expect(unattended.stderr).toContain("--yes");
    expect(unattended.calls.some((call) => call.startsWith("apt-get"))).toBe(false);
  });

  it("counts a refusal from the mirror as being online", async () => {
    const git = script({ distro: "debian", apps: [{ id: "git" }] });
    const result = await run(git, ["--dry-run", "--force"], { FORBIDDEN: "1" });
    expect(result.stdout).toMatch(/^ {4}✓ Online$/m);
    expect(result.status).toBe(0);
  });

  it("rejects unknown options and prints help", async () => {
    expect((await run(setup, ["--nope"])).status).toBe(2);
    const help = await run(setup, ["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--dry-run");
  });

  it("treats hostile text as text", async () => {
    const hostile = "$(touch pwned) `touch pwned` '; touch pwned; '";
    const content = script({ distro: "debian", name: hostile, apps: [{ id: "git" }] });
    expect(content).toContain(hostile);
    expect((await run(content, ["--dry-run", "--force"])).status).toBe(0);
    expect(readdirSync(machine.home)).not.toContain("pwned");
  });
});
