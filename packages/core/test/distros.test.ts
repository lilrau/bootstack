import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectDistro, DISTRO_IDS, DISTRO_LIST, isDistroId, matchDistro } from "../src";

const osRelease = (id: string) => readFileSync(new URL(`fixtures/${id}/os-release`, import.meta.url), "utf8");

describe("detectDistro", () => {
  it.each(DISTRO_IDS)("recognizes a real %s system", (id) => {
    expect(detectDistro(osRelease(id)).target).toBe(id);
  });

  it("knows the original from the derivative", () => {
    expect(detectDistro(osRelease("debian")).derivative).toBe(false);
    expect(detectDistro(osRelease("opensuse")).derivative).toBe(false);
    expect(detectDistro(osRelease("rhel"))).toMatchObject({ derivative: true, rawId: "almalinux", old: false });
  });

  it("reads the fields however they are written", () => {
    const text = '# comment\r\n  NAME="Pop!_OS"\r\nPRETTY_NAME="Pop!_OS 24.04 LTS"\r\nID=Pop\r\nID_LIKE="ubuntu debian"\r\nVERSION_ID="24.04"\r\nEMPTY=\r\nnot a field\r\n';
    expect(detectDistro(text)).toEqual({ target: "ubuntu", rawId: "pop", prettyName: "Pop!_OS 24.04 LTS", derivative: true, old: false });
    expect(detectDistro("").prettyName).toBe("Unknown Linux");
    expect(detectDistro("ID=void").prettyName).toBe("void");
  });

  it.each([
    ["ID=ubuntu\nVERSION_ID=22.04\nUBUNTU_CODENAME=jammy", true],
    ["ID=ubuntu\nVERSION_ID=24.04", false],
    ["ID=debian\nVERSION_ID=12", true],
    // Debian testing has no number, and derivatives count on their own.
    ["ID=debian\nVERSION_CODENAME=forky", false],
    ["ID=linuxmint\nID_LIKE=\"ubuntu debian\"\nVERSION_ID=21.3\nUBUNTU_CODENAME=jammy", true],
    ["ID=linuxmint\nID_LIKE=\"ubuntu debian\"\nVERSION_ID=22.3\nUBUNTU_CODENAME=noble", false],
    ["ID=linuxmint\nID_LIKE=debian\nVERSION_ID=6\nDEBIAN_CODENAME=bookworm\nVERSION_CODENAME=faye", true],
    ["ID=kali\nID_LIKE=debian\nVERSION_ID=2026.4\nVERSION_CODENAME=kali-rolling", false],
    ["ID=rocky\nID_LIKE=\"rhel centos fedora\"\nVERSION_ID=8.10", true],
    ["ID=arch", false],
  ])("knows whether %j is older than what was verified: %s", (content, old) => {
    expect(detectDistro(content).old).toBe(old);
  });

  it.each([
    ["ID=linuxmint\nID_LIKE=debian", "debian"],
    ["ID=linuxmint\nID_LIKE=\"ubuntu debian\"", "ubuntu"],
    ["ID=unheard-of\nID_LIKE=\"ubuntu debian\"", "ubuntu"],
    ["ID='unheard-of'\nID_LIKE='rhel centos fedora'", "rhel"],
    ["ID=garuda\nID_LIKE=arch", "arch"],
    ["ID=nixos", null],
    ["", null],
  ])("maps %j to %s", (content, target) => {
    expect(detectDistro(content).target).toBe(target);
  });
});

describe("matchDistro", () => {
  it("accepts targets and derivatives in any case", () => {
    expect(matchDistro(" Arch ")).toBe("arch");
    expect(matchDistro("Rocky")).toBe("rhel");
    expect(matchDistro("windows")).toBeNull();
  });
});

describe("the list of distros", () => {
  it("gives every derivative to one distro", () => {
    const all = DISTRO_LIST.flatMap((distro) => [distro.id, ...distro.derivatives]);
    expect(new Set(all).size).toBe(all.length);
    for (const distro of DISTRO_LIST) for (const name of [distro.id, ...distro.derivatives]) expect(matchDistro(name)).toBe(distro.id);
  });

  it("does not take other values for a distro", () => {
    for (const value of ["", "Arch", "constructor", "__proto__", "toString", null, undefined, 1, ["arch"]]) expect(isDistroId(value), String(value)).toBe(false);
    for (const name of ["", " ", "constructor", "__proto__"]) expect(matchDistro(name)).toBeNull();
  });
});
