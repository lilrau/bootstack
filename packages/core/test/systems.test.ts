import { mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPlan, createProfile, generateScript, type DistroId, type Profile } from "../src";
import { Machine, type ExecuteOptions, type MachineOptions } from "./tools";

const machines: Machine[] = [];
afterEach(() => {
  for (const machine of machines.splice(0)) machine.remove();
});

/** What Linux Mint, LMDE and others write into /etc/os-release. */
const release = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map(([key, value]) => `${key}="${value}"\n`)
    .join("");

/** A machine whose package manager installs anything, and where curl has every address except the ones in `missing`. */
function computer(options: MachineOptions, { osRelease, missing = [] }: { osRelease?: string; missing?: string[] } = {}): Machine {
  const machine = new Machine(options);
  machines.push(machine);
  if (osRelease) machine.write("/etc/os-release", osRelease);
  machine.command("curl", `note "curl $*"\ncase "$*" in ${missing.map((part) => `*${part}*) exit 22 ;;`).join(" ")} esac`);
  machine.command("install", 'note "install $*"');
  const installs = `for name in "$@"; do case $name in -* | *=*) ;; *) echo "$name" >>"$STATE/installed" ;; esac; done`;
  const present = `for last in "$@"; do :; done; grep -qxF "$last" "$STATE/installed" 2>/dev/null`;
  machine.command("apt-get", installs);
  machine.command("dpkg-query", `${present} && printf installed`);
  machine.command("dpkg", "echo amd64");
  machine.command("dnf", installs);
  machine.command("rpm", `case $1 in --import) note "rpm $*" ;; *) ${present} ;; esac`);
  return machine;
}

const scriptFor = (distro: DistroId, profile: Partial<Profile>) => generateScript(createPlan(createProfile({ distro, ...profile })));
const native = (...names: string[]) => ({ custom: names.map((name) => ({ manager: "native" as const, name })) });
const run = (machine: Machine, script: string, args: string[] = [], options: ExecuteOptions = {}) => machine.run(script, ["--yes", ...args], options);

const MINT = { ID: "linuxmint", ID_LIKE: "ubuntu debian", PRETTY_NAME: "Linux Mint 22.3", VERSION_ID: "22.3", UBUNTU_CODENAME: "noble", VERSION_CODENAME: "zena" };
const OLD_MINT = { ...MINT, PRETTY_NAME: "Linux Mint 21.3", VERSION_ID: "21.3", UBUNTU_CODENAME: "jammy", VERSION_CODENAME: "virginia" };
const LMDE = { ID: "linuxmint", ID_LIKE: "debian", PRETTY_NAME: "LMDE 7 (gigi)", VERSION_ID: "7", DEBIAN_CODENAME: "trixie", VERSION_CODENAME: "gigi" };
const KALI = { ID: "kali", ID_LIKE: "debian", PRETTY_NAME: "Kali GNU/Linux Rolling", VERSION_ID: "2026.4", VERSION_CODENAME: "kali-rolling" };

describe("the machine check", () => {
  const checked = async (distro: DistroId, fields: Record<string, string>, processor = "x86_64") => {
    const machine = computer({ distro }, { osRelease: release(fields) });
    machine.command("uname", `echo ${processor}`);
    return run(machine, scriptFor(distro, native("jq")));
  };

  it("takes each edition of Linux Mint for what it is made from", async () => {
    const wrong = await checked("ubuntu", LMDE);
    expect(wrong.status).toBe(3);
    expect(wrong.stderr).toContain("This setup is for Ubuntu, but this machine runs LMDE 7 (gigi).");
    expect((await checked("debian", MINT)).status).toBe(3);
    for (const right of [await checked("debian", LMDE), await checked("ubuntu", MINT)]) {
      expect(right.status, right.stderr).toBe(0);
      expect(right.stderr).toBe("");
    }
  });

  it("warns on releases older than the verified one, also under another name", async () => {
    const warning = "    ! Package names were verified on Ubuntu 24.04 and later. Some may be missing here.\n";
    for (const fields of [OLD_MINT, { ID: "ubuntu", VERSION_ID: "22.04", VERSION_CODENAME: "jammy", PRETTY_NAME: "Ubuntu 22.04.5 LTS" }]) {
      const result = await checked("ubuntu", fields);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toBe(warning);
    }
    // A newer release, or a derivative that counts in its own way, is no reason to worry.
    for (const fields of [KALI, { ...LMDE, VERSION_ID: "8", DEBIAN_CODENAME: "forky" }]) expect((await checked("debian", fields)).stderr).toBe("");
  });

  it("warns on another processor, where some apps do not exist", async () => {
    const result = await checked("debian", { ID: "raspbian", ID_LIKE: "debian", PRETTY_NAME: "Raspberry Pi OS", VERSION_CODENAME: "trixie" }, "aarch64");
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toMatch(/^ {4}! Package names were verified on x86_64, and this machine is aarch64\. .*\n$/);
  });
});

describe("vendor repositories on Debian", () => {
  const LIST = "/etc/apt/sources.list.d/docker.list";
  const SUITE = "https://download.docker.com/linux/debian";
  const script = scriptFor("debian", { apps: [{ id: "docker", source: "vendor" }], ...native("jq") });

  it("asks for the release the vendor knows", async () => {
    const known = computer({ distro: "debian" });
    expect((await run(known, script)).status).toBe(0);
    expect(known.read(LIST)).toBe(`deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] ${SUITE} trixie stable\n`.replace("/etc/apt", `${known.root}/etc/apt`));

    // No vendor has a kali-rolling, and an entry with it would break every apt update from then on.
    const kali = computer({ distro: "debian" }, { osRelease: release(KALI), missing: ["dists/kali-rolling/Release"] });
    expect((await run(kali, script)).status).toBe(0);
    expect(kali.read(LIST)).toContain(`${SUITE} trixie stable\n`);
  });

  it("leaves no entry behind when the vendor has nothing for this release", async () => {
    const machine = computer({ distro: "debian" }, { missing: ["/dists/"] });
    const result = await run(machine, script);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("it has nothing for this release (trixie)");
    expect(() => machine.read(LIST)).toThrow(/ENOENT/);
    expect(readFileSync(join(machine.folder, "installed"), "utf8")).toContain("jq\n");
  });

  it("does not mistake a lost connection for a vendor without this release", async () => {
    const machine = computer({ distro: "debian" });
    machine.command("curl", 'case "$*" in */dists/*) exit 28 ;; esac');
    const result = await run(machine, script);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Docker: could not reach it");
    expect(() => machine.read(LIST)).toThrow(/ENOENT/);
  });

  it.each([
    ["commented out", "sources.list", `# deb ${SUITE} trixie stable\n`],
    ["switched off", "sources.list.d/docker.sources", `Types: deb\nURIs: ${SUITE}\nSuites: trixie\nEnabled: no\n`],
    ["next to one that is off", "sources.list.d/more.sources", `URIs: ${SUITE}/\nEnabled: No\n\nURIs: https://example.com/debian\nEnabled: yes\n`],
  ])("does not trust an entry that is %s", async (_, file, content) => {
    const machine = computer({ distro: "debian" });
    machine.write(`/etc/apt/${file}`, content);
    const result = await run(machine, script);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toContain("Already configured.");
    expect(machine.read(LIST)).toContain(SUITE);
  });

  it.each([
    ["one line", "sources.list.d/other.list", `deb [arch=amd64] ${SUITE} trixie stable\n`],
    ["a block", "sources.list.d/docker.sources", `Types: deb\nURIs: ${SUITE}\nSuites: trixie\nEnabled: yes\n\nURIs: https://example.com\nEnabled: no\n`],
  ])("keeps an active entry written as %s", async (_, file, content) => {
    const machine = computer({ distro: "debian" });
    machine.write(`/etc/apt/${file}`, content);
    const result = await run(machine, script);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Already configured.");
    expect(() => machine.read(LIST)).toThrow(/ENOENT/);
  });

  it("lets everyone read the entry, whatever the umask", async () => {
    const machine = computer({ distro: "debian" });
    const strict = script.replace("#!/bin/sh\n", "#!/bin/sh\numask 077\n");
    expect(strict).not.toBe(script);
    expect((await run(machine, strict)).status).toBe(0);
    expect(statSync(join(machine.root, LIST)).mode & 0o777).toBe(0o644);
  });
});

describe("vendor repositories on Fedora", () => {
  const FILE = "/etc/yum.repos.d/docker-ce.repo";
  const BASE = "https://download.docker.com/linux/fedora/$releasever/$basearch/stable";
  const script = scriptFor("fedora", { apps: [{ id: "docker", source: "vendor" }] });
  const section = (enabled: number) => `[mine]\nname=Mine\nbaseurl=${BASE}\nenabled=${enabled}\n\n[other]\nname=Other\nbaseurl=https://example.com\nenabled=${1 - enabled}\n`;

  it.each([
    [0, false],
    [1, true],
  ])("reads whether an entry is on (enabled=%i)", async (enabled, configured) => {
    const machine = computer({ distro: "fedora" });
    machine.write("/etc/yum.repos.d/mine.repo", section(enabled));
    const result = await run(machine, script);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.includes("Already configured.")).toBe(configured);
    if (configured) expect(() => machine.read(FILE)).toThrow(/ENOENT/);
    else expect(machine.read(FILE)).toContain(`baseurl=${BASE}\nenabled=1\n`);
  });
});

describe("the report", () => {
  const script = scriptFor("debian", native("jq"));

  it("is refused before anything happens when it cannot be written", async () => {
    const machine = computer({ distro: "debian" });
    mkdirSync(join(machine.home, "folder"));
    for (const path of ["missing/report.tsv", "folder"]) {
      const result = await run(machine, script, ["--report", path]);
      expect(result.status).toBe(2);
      expect(result.stderr).toBe(`error: Could not write ${path}.\n`);
    }
    expect(() => readFileSync(join(machine.folder, "installed"))).toThrow(/ENOENT/);
  });

  it("holds only the last run", async () => {
    const machine = computer({ distro: "debian" });
    for (const state of ["installed", "present"]) {
      expect((await run(machine, script, ["--report", "report.tsv"])).status).toBe(0);
      expect(readFileSync(join(machine.home, "report.tsv"), "utf8")).toBe(`${state}\tapt\tjq\t\n`);
    }
  });
});
