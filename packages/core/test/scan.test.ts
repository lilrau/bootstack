import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildScan,
  CATALOG,
  createPlan,
  createProfile,
  DISTRO_IDS,
  DISTROS,
  importPackages,
  isSystemPackage,
  parseApkWorld,
  parseAptManual,
  parseFlatpakList,
  parsePackageText,
  parseProfile,
  parseSnapList,
  parseZypper,
  resolveApp,
  serializeProfile,
  SOURCE_TYPES,
  sourcesFor,
  type ScanInput,
} from "../src";

const read = (path: string) => readFileSync(new URL(`fixtures/${path}`, import.meta.url), "utf8");
const flatpak = read("flatpak.txt");
const snap = read("snap.txt");

const MACHINES: Record<string, ScanInput> = {
  debian: { distro: "debian", native: read("debian/apt-manual.txt"), nativeBase: read("debian/dpkg.txt") },
  "fedora (dnf5)": { distro: "fedora", native: read("fedora/dnf.txt") },
  "rhel (dnf4)": { distro: "rhel", native: read("rhel/dnf.txt") },
  opensuse: { distro: "opensuse", native: read("opensuse/zypper.txt") },
  alpine: { distro: "alpine", native: read("alpine/world") },
  arch: { distro: "arch", native: read("arch/pacman-native.txt"), foreign: read("arch/pacman-foreign.txt") },
};

const ids = (input: ScanInput) => buildScan(input).profile.apps.map((app) => app.id).sort();

describe("buildScan with real package manager output", () => {
  it.each([
    ["debian", ["fd", "git", "ripgrep"], ["cowsay"]],
    ["fedora (dnf5)", ["fd", "git", "ripgrep"], ["cowsay"]],
    ["rhel (dnf4)", ["git", "tree"], []],
    ["opensuse", ["fd", "git", "ripgrep"], ["cowsay"]],
    ["alpine", ["fd", "git", "ripgrep", "tree"], []],
    ["arch", ["chrome", "fd", "git", "ripgrep", "tree"], ["cowsay", "downgrade"]],
  ])("%s: finds the apps that were installed", (machine, apps, custom) => {
    const input = MACHINES[machine];
    if (!input) throw new Error(machine);
    const result = buildScan(input);
    expect(ids(input)).toEqual(expect.arrayContaining(apps));
    const names = result.custom.map((item) => item.name);
    expect(names).toEqual(expect.arrayContaining(custom));
    // Nothing of the base system may leak into the setup.
    for (const name of ["bash", "coreutils", "filesystem", "rpm", "musl-utils", "busybox", "base", "yay-bin", "dnf5"]) {
      expect(names).not.toContain(name);
    }
  });

  it("reads Flatpak and Snap, without runtimes", () => {
    const result = buildScan({ distro: "ubuntu", flatpak, snap });
    expect(result.profile.apps).toEqual(
      expect.arrayContaining([{ id: "spotify" }, { id: "vlc", source: "flatpak" }, { id: "vscode", source: "snap" }]),
    );
    expect(result.custom).toEqual([
      { manager: "flatpak", name: "io.github.example.Tool" },
      { manager: "snap", name: "hello-world" },
    ]);
    expect(result.profile.apps.map((app) => app.id)).toContain("yazi");
  });

  it("marks the apps it knows by another package than the one it restores", () => {
    const result = buildScan({ distro: "arch", native: "git\ngvim\njdk17-openjdk\njdk21-openjdk\n", foreign: "neovim-git\n" });
    expect(result.matched.filter((entry) => entry.alias).map(({ name, packages }) => [name, packages])).toEqual([
      ["Java (OpenJDK)", ["jdk21-openjdk", "jdk17-openjdk"]],
      ["Neovim", ["neovim-git"]],
      ["Vim", ["gvim"]],
    ]);
    expect(result.matched.find((entry) => entry.id === "git")).not.toHaveProperty("alias");
  });

  it("leaves only what somebody chose of a fresh openSUSE Leap", () => {
    const names = [...read("lists/opensuse-leap-16/zypper-packages-userinstalled.txt").matchAll(/^i\+ \| [^|]+ \| (\S+)/gm)].map((match) => match[1] ?? "");
    const { custom } = buildScan({ distro: "opensuse", native: names.map((name) => `i+ | ${name} | x | package`).join("\n") });
    expect(names).toContain("Leap-release");
    expect(custom.map((item) => item.name)).toEqual(["openssl"]);
  });

  it("finds tools that only have an install script", () => {
    const result = buildScan({ distro: "debian", scripts: ["nvm"] });
    expect(result.matched).toEqual([{ id: "nvm", name: "nvm", source: "script", packages: ["nvm"] }]);
  });

  it("produces an empty but valid setup for an empty machine", () => {
    const result = buildScan({ distro: "arch" });
    expect(result.profile.apps).toEqual([]);
    expect(parseProfile(serializeProfile(result.profile)).ok).toBe(true);
  });

  it("can leave other packages out", () => {
    const input = MACHINES.debian as ScanInput;
    const result = buildScan(input, { catalogOnly: true });
    expect(result.profile.custom).toEqual([]);
    expect(result.custom.length).toBeGreaterThan(0);
  });
});

describe("round trip", () => {
  it.each(DISTRO_IDS)("a %s machine with every native app scans back to the same apps", (distro) => {
    const available = CATALOG.filter((app) => sourcesFor(app, distro).some((source) => source.type === "native"));
    const plan = createPlan(createProfile({ distro, apps: available.map((app) => ({ id: app.id, source: "native" as const })) }));
    const names = plan.items.flatMap((item) => item.resolution?.packages ?? []);
    const manager = DISTROS[distro].manager;
    const native = manager === "zypper" ? names.map((name) => `i+ | ${name} | x | package`).join("\n") : names.join("\n");
    const found = new Set(buildScan({ distro, native }).profile.apps.map((app) => app.id));
    expect(available.filter((app) => !found.has(app.id)).map((app) => app.id)).toEqual([]);
  });
});

describe("parsers and the import of a pasted list", () => {
  const list = (path: string) => read(`lists/${path}`);

  it("agree on the same output", () => {
    const names = (path: string, distro: ScanInput["distro"]) => parsePackageText(list(path), distro).lists.flatMap((entry) => entry.packages.map((item) => item.name));
    for (const path of ["debian-13/apt-mark-showmanual.txt", "debian-13/apt-mark-showmanual-i386.txt", "ubuntu-24.04/apt-mark-showmanual.txt", "ubuntu-26.04/apt-mark-showmanual.txt"]) {
      expect(parseAptManual(list(path)), path).toEqual(names(path, "debian"));
    }
    for (const path of ["alpine/etc-apk-world.txt", "alpine/etc-apk-world-constraints.txt"]) expect(parseApkWorld(list(path)), path).toEqual(names(path, "alpine"));
    // This one has no patterns or products, which the scan asks zypper to leave out.
    expect(parseZypper(list("opensuse-tumbleweed/zypper-search-i-tty80.txt"))).toEqual(names("opensuse-tumbleweed/zypper-search-i-tty80.txt", "opensuse"));
    expect(parseFlatpakList(list("flatpak/flatpak-list-app-columns-application.txt"))).toEqual(names("flatpak/flatpak-list-app-columns-application.txt", "debian"));
    expect(parseSnapList(snap).map((entry) => entry.name)).toEqual(parsePackageText(snap, "ubuntu").lists.flatMap((entry) => entry.packages.map((item) => item.name)));
  });

  it("find the same apps on every machine", () => {
    for (const [name, input] of Object.entries(MACHINES)) {
      const scan = buildScan(input);
      const { lists, unknown } = parsePackageText(`${input.native ?? ""}\n`, input.distro);
      const imported = importPackages(lists, unknown, createProfile({ distro: input.distro }));
      const native = scan.profile.apps.filter((app) => scan.matched.find((match) => match.id === app.id)?.source !== "aur");
      expect(imported.apps.map((app) => app.id), name).toEqual(expect.arrayContaining(native.map((app) => app.id)));
    }
  });
});

describe("isSystemPackage", () => {
  it("knows what every install has, by the names each distro uses", () => {
    const system: Partial<Record<ScanInput["distro"], readonly string[]>> = {
      debian: ["bash", "coreutils", "dash", "libc6", "linux-image-amd64", "init-system-helpers", "perl-base", "zlib1g", "libssl3t64", "libstdc++6", "libgcc-s1", "libpam0g", "libpam-modules", "libc-bin", "libcurl3t64-gnutls", "systemd-sysv", "cloud-init", "task-german-desktop"],
      ubuntu: ["coreutils-from-uutils", "rust-coreutils", "ubuntu-keyring", "gcc-14-base", "login.defs"],
      fedora: ["bash", "glibc", "kernel-core", "shadow-utils", "vim-minimal", "tzdata", "libgcc", "libcurl-minimal", "libva-intel-media-driver", "NetworkManager-wifi"],
      opensuse: ["aaa_base", "netcfg", "system-user-nobody", "zypper", "timezone", "libcurl-mini4", "libgcc_s1", "libz1-32bit", "patterns-base-fips", "Leap-release", "Leap-release-appliance-docker", "openSUSE-release"],
      arch: ["base", "linux", "linux-firmware", "yay-bin", "archlinux-keyring"],
      alpine: ["alpine-base", "musl", "busybox", "apk-tools"],
    };
    for (const distro of DISTRO_IDS) for (const name of system[distro] ?? []) expect(isSystemPackage(distro, name), `${name} on ${distro}`).toBe(true);
  });

  it("never hides an app of the catalog or a package somebody would miss", () => {
    for (const distro of DISTRO_IDS) {
      for (const name of ["cowsay", "bash-completion", "tarsnap", "sedutil", "grepcidr", "gzip-tools", "mountpy", "initool", "zsh", "libfuse2", "libreoffice-calc", "libreoffice-gtk3", "systemd-container", "gnome-keyring"]) expect(isSystemPackage(distro, name), `${name} on ${distro}`).toBe(false);
    }
    const chosen: Partial<Record<ScanInput["distro"], readonly string[]>> = {
      debian: ["libpq-dev", "libssl-dev", "libc6-dev-i386", "libnotify-bin", "libvirt-daemon-system", "libimage-exiftool-perl", "libdvd-pkg", "libpam-google-authenticator", "libfuse2t64", "cloud-image-utils", "task-spooler"],
      fedora: ["libpq-devel", "libva-utils", "libvirt-client", "libxcrypt-compat", "NetworkManager-openvpn-gnome"],
      opensuse: ["libreoffice-writer", "libvirt-client", "libnotify-tools", "NetworkManager-openvpn", "patterns-devel-base-devel_basis"],
    };
    for (const distro of DISTRO_IDS) for (const name of chosen[distro] ?? []) expect(isSystemPackage(distro, name), `${name} on ${distro}`).toBe(false);
  });
});

describe("a machine that BootStack installed", () => {
  /** What the package managers would print after installing an app from one source. */
  function machineWith(distro: ScanInput["distro"], source: (typeof SOURCE_TYPES)[number], items: readonly { id: string; packages: readonly string[] }[]): ScanInput {
    const names = items.flatMap((item) => item.packages);
    const native = DISTROS[distro].manager === "zypper" ? names.map((name) => `i+ | ${name} | x | package`) : names;
    switch (source) {
      case "native":
      case "vendor":
        return { distro, native: native.join("\n") };
      case "aur":
        return { distro, foreign: names.join("\n") };
      case "flatpak":
        return { distro, flatpak: names.join("\n") };
      case "snap":
        return { distro, snap: names.map((name) => `${name}  1.0  12  latest/stable  someone  -`).join("\n") };
      case "script":
        return { distro, scripts: items.map((item) => item.id) };
    }
  }

  it.each(DISTRO_IDS)("%s: scans back to the same source, whatever it is", (distro) => {
    const { preferences } = createProfile();
    for (const source of SOURCE_TYPES) {
      const items = CATALOG.flatMap((app) => {
        const resolution = resolveApp({ id: app.id, source }, distro, preferences).resolution;
        return resolution?.source === source ? [{ id: app.id, packages: resolution.packages }] : [];
      });
      // One machine per app, so that shared packages cannot blur the result.
      for (const item of items) {
        const { profile } = buildScan(machineWith(distro, source, [item]));
        const found = profile.apps.find((app) => app.id === item.id);
        expect(found, `${item.id} from ${source}`).toBeDefined();
        expect(resolveApp(found ?? { id: "" }, distro, profile.preferences).resolution?.source, `${item.id} from ${source}`).toBe(source);
      }
    }
  });
});
