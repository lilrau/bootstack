import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPlan, createProfile, generateScript, type Profile } from "../src";
import { Machine } from "./tools";

const machines: Machine[] = [];
afterEach(() => {
  for (const machine of machines.splice(0)) machine.remove();
});

/** A pacman that knows a few packages: what each one pulls in when nobody chooses, and one group. */
function arch({ hardware = {}, kernels = [] }: { hardware?: Record<string, string>; kernels?: string[] } = {}): Machine {
  const machine = new Machine({ distro: "arch" });
  machines.push(machine);
  machine.command("curl", "exit 0");
  machine.command("pacman-conf", "echo multilib");
  machine.command(
    "pacman",
    `note "pacman $*"
case $* in
  -Syu*) exit 0 ;;
  -T*) shift; for name in "$@"; do grep -qx "$name" "$STATE/installed" || exit 127; done; exit 0 ;;
  -Sg) echo devel; echo games; exit 0 ;;
  "-Sgq devel") printf 'gcc\\nmake\\n'; exit 0 ;;
  -Si*) case $2 in linux-headers | linux-lts-headers) exit 0 ;; esac; exit 1 ;;
esac
printing=0
names=''
for word in "$@"; do case $word in --print) printing=1 ;; -* | %n) ;; *) names="$names $word" ;; esac; done
for name in $names; do
  if [ "$printing" -eq 0 ]; then echo "$name" >>"$STATE/installed"; continue; fi
  if [ "$name" = steam ] && [ -e "$STATE/no-multilib" ]; then echo 'error: target not found: steam' >&2; exit 1; fi
  echo "$name"
  case $name in
    steam) printf 'nvidia-utils\\nlib32-nvidia-utils\\n' ;;
    zed) echo nvidia-utils ;;
    virtualbox) echo virtualbox-host-dkms ;;
  esac
done`,
  );
  for (const [path, content] of Object.entries(hardware)) machine.write(path, content);
  for (const kernel of kernels) machine.write(`/usr/lib/modules/${kernel}/pkgbase`, `${kernel}\n`);
  install(machine);
  return machine;
}

function install(machine: Machine, ...names: string[]): void {
  writeFileSync(join(machine.folder, "installed"), names.map((name) => `${name}\n`).join(""));
}

const scriptFor = (profile: Partial<Profile>) => generateScript(createPlan(createProfile({ distro: "arch", ...profile })));
const card = (vendor: string, index = 0) => ({ [`/sys/class/drm/card${index}/device/vendor`]: `${vendor}\n` });
const apps = (...ids: string[]) => ({ apps: ids.map((id) => ({ id })) });

/** What the script installs besides what was asked for. */
async function added(machine: Machine, profile: Partial<Profile>, ...args: string[]): Promise<string[]> {
  const result = await machine.run(scriptFor(profile), ["--yes", ...args]);
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const line = /Added for this machine: (.+)/.exec(result.stdout)?.[1];
  const installs = [...machine.calls(), ...result.stdout.split("\n")].filter((call) => /pacman -S --needed --noconfirm (?!--print)/.test(call));
  const names = line?.split(" ") ?? [];
  for (const name of names) expect(installs.some((call) => ` ${call} `.includes(` ${name} `))).toBe(true);
  return names;
}

describe("Vulkan drivers on Arch", () => {
  it.each([
    ["an AMD card", card("0x1002"), ["vulkan-radeon", "lib32-vulkan-radeon"]],
    ["an Intel card", card("0x8086"), ["vulkan-intel", "lib32-vulkan-intel"]],
    ["an NVIDIA card with the open driver", card("0x10de"), ["vulkan-nouveau", "lib32-vulkan-nouveau"]],
    ["an NVIDIA card with NVIDIA's driver", { ...card("0x10de"), "/sys/module/nvidia/version": "1" }, ["nvidia-utils", "lib32-nvidia-utils"]],
    ["two cards", { ...card("0x8086"), ...card("0x10de", 1), "/sys/module/nvidia/version": "1" }, ["nvidia-utils", "lib32-nvidia-utils", "vulkan-intel", "lib32-vulkan-intel"]],
    ["a card nobody knows", card("0x1234"), ["vulkan-swrast", "lib32-vulkan-swrast"]],
    ["no card", {}, ["vulkan-swrast", "lib32-vulkan-swrast"]],
  ])("picks the one for %s", async (_, hardware, expected) => {
    expect(await added(arch({ hardware }), apps("steam"))).toEqual(expected);
  });

  it("leaves 32-bit ones out where nothing needs them, and shows the choice in a dry run", async () => {
    expect(await added(arch({ hardware: card("0x1002") }), apps("zed"), "--dry-run")).toEqual(["vulkan-radeon"]);
  });

  it("says so in a dry run when a repository that is still off keeps the answer", async () => {
    const machine = arch({ hardware: card("0x1002") });
    writeFileSync(join(machine.folder, "no-multilib"), "");
    const dry = await machine.run(scriptFor(apps("steam")), ["--dry-run"]);
    expect(dry.stdout).toContain("The real run may add the graphics driver or kernel headers that fit this machine.\n");
    expect((await machine.run(scriptFor(apps("git")), ["--dry-run"])).stdout).not.toContain("The real run may add");
  });

  it("stays out of the way of somebody who chose, and of everything else", async () => {
    const nvidia = { custom: [{ manager: "pacman" as const, name: "nvidia-utils" }] };
    expect(await added(arch({ hardware: card("0x1002") }), { ...apps("steam"), ...nvidia })).toEqual([]);
    expect(await added(arch({ hardware: card("0x1002") }), apps("git"))).toEqual([]);
  });
});

describe("kernel modules on Arch", () => {
  it("adds the headers of every kernel that has a package for them", async () => {
    const names = await added(arch({ kernels: ["linux", "linux-lts", "linux-mine"] }), apps("virtualbox"));
    expect(names.sort()).toEqual(["linux-headers", "linux-lts-headers"]);
    expect(await added(arch(), apps("virtualbox"))).toEqual([]);
  });
});

describe("what is already there on Arch", () => {
  it("reads the groups once, however many packages are missing", async () => {
    const machine = arch();
    install(machine, "gcc", "make");
    const names = ["devel", "games", "one", "two", "three"].map((name) => ({ manager: "pacman" as const, name }));
    const result = await machine.run(scriptFor({ custom: names }), ["--dry-run"]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Already there: devel");
    const calls = machine.calls();
    expect(calls.filter((call) => call === "pacman -Sg")).toHaveLength(1);
    expect(calls.filter((call) => call.startsWith("pacman -Sgq"))).toEqual(["pacman -Sgq devel", "pacman -Sgq games"]);
  });
});
