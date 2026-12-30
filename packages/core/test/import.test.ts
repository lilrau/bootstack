import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyImport,
  buildShareUrl,
  CATALOG,
  createPlan,
  createProfile,
  customPackageError,
  defaultImportChoice,
  diffProfiles,
  DISTRO_IDS,
  DISTROS,
  describeOverLimit,
  describeSameNames,
  effectiveApps,
  generateScript,
  importOverLimit,
  importPackages,
  LIMITS,
  overLimit,
  parsePackageText,
  readImport,
  sourcesFor,
  STACKS,
  stacksName,
  takeForeign,
  validateProfile,
  type DistroId,
  type ImportChoice,
  type ImportManager,
  type ImportResult,
  type Profile,
} from "../src";
import verification from "../src/catalog/verification.json";
import { isFlatpakRuntime } from "../src/import-shell";
import { createRandom, deepFreeze, randomProfiles } from "./random";
import { setupsFor } from "./setups";

const LISTS = join(import.meta.dirname, "fixtures/lists");
const fixture = (file: string) => readFileSync(join(LISTS, file), "utf8");

/** What was read, in a form that is easy to compare: "apt, install commands" → names. */
function read(text: string, target: DistroId = "debian") {
  const { lists, unknown } = parsePackageText(text, target);
  return {
    ...Object.fromEntries(lists.map((list) => [`${list.manager}, ${list.format}${list.includesDependencies ? ", all" : ""}`, list.packages.map((entry) => entry.name)])),
    ...(unknown.length > 0 ? { unknown } : {}),
  };
}

function importInto(text: string, profile: Profile): ImportResult {
  const { lists, unknown } = parsePackageText(text, profile.distro);
  return importPackages(lists, unknown, profile);
}
const everything = (result: ImportResult, mode: ImportChoice["mode"] = "merge"): ImportChoice => ({
  apps: result.apps.map((app) => app.id),
  packages: result.packages.map((entry) => entry.key),
  mode,
});
const setup = (fields: Partial<Profile> = {}) => deepFreeze(createProfile({ distro: "arch", ...fields }));
const idsOf = (profile: Profile) => effectiveApps(profile).map((app) => app.id).sort();

describe("real output of package managers", () => {
  const DISTRO_OF: Record<string, DistroId> = {
    "almalinux-9": "rhel",
    "almalinux-10": "rhel",
    alpine: "alpine",
    arch: "arch",
    "debian-13": "debian",
    fedora: "fedora",
    flatpak: "debian",
    "opensuse-leap-16": "opensuse",
    "opensuse-tumbleweed": "opensuse",
    "ubuntu-24.04": "ubuntu",
    "ubuntu-26.04": "ubuntu",
  };
  /** How each format is read, next to an independent way to find its names: the first group of every line that matches. */
  const FORMATS: readonly [RegExp, string, RegExp][] = [
    [/pacman-Qq/, "pacman, package names", /^(\S+)$/],
    [/pacman-Q/, "pacman, pacman -Q", /^(\S+) \S+$/],
    [/apt-list/, "apt, apt list", /^([^/\s]+)\/.* \[(?:installed(?!,auto)|upgradable)/],
    [/apt-mark/, "apt, package names", /^([^\s:]+)/],
    [/dpkg-l/, "apt, dpkg -l, all", /^[ih]i +([^\s:]+)/],
    [/dpkg-get/, "apt, dpkg --get-selections, all", /^([^\s:]+)(?::\S+)?\s+(?:install|hold)$/],
    [/repoquery/, "dnf, rpm names", /^(\S+)-\d+:[^-]+-[^-]+$/],
    [/dnf-history/, "dnf, rpm names", /^(\S+)-[^-]+-[^-]+$/],
    [/rpm-qa/, "dnf, rpm names, all", /^(?!gpg-pubkey)(\S+)-[^-]+-[^-]+$/],
    [/dnf-list/, "dnf, dnf list, all", /^(\S+)\.(?:x86_64|noarch|i686)\b/],
    [/zypper-packages/, "zypper, zypper", /^i\+ \| [^|]+ \| (\S+)/],
    [/zypper-search/, "zypper, zypper", /^i\+ \| (\S+) .*\| package$/],
    [/apk-list/, "apk, apk list, all", /^(\S+)-\d[^-\s]*-r\d+ /],
    [/apk-info/, "apk, package names, all", /^(\S+)$/],
    [/apk-world/, "apk, package names", /^([a-z][\w-]*)/],
    [/flatpak-list-tty80|flatpak-list-app-tty80/, "flatpak, flatpak list", /(org\.gnome\.Calculator)/],
    [/flatpak/, "flatpak, flatpak list", /((?:com|org)\.(?:github|gnome)\.(?!Platform)\S+)/],
  ];
  const files = readdirSync(LISTS, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".txt")).sort();
  const plain = (text: string) => text.replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, "").split(/\r?\n/);

  it("has a rule for every file", () => {
    expect(files.length).toBeGreaterThanOrEqual(60);
    for (const file of files) {
      expect(FORMATS.some(([pattern]) => pattern.test(file)), file).toBe(true);
      expect(DISTRO_OF[file.split("/")[0] ?? ""], file).toBeDefined();
    }
  });

  it.each(files)("%s", (file) => {
    const [, title = "", pattern = /$^/] = FORMATS.find(([name]) => name.test(file)) ?? [];
    const names = [...new Set(plain(fixture(file)).flatMap((line) => pattern.exec(line)?.[1] ?? []))];
    if (/flatpak-list(?:-app)?-tty80/.test(file)) names.unshift("com.github.tchx84.Flatseal");
    expect(names.length).toBeGreaterThan(1);
    const own = DISTRO_OF[file.split("/")[0] ?? ""] ?? "debian";
    // The setup it goes into must not change what the list says.
    for (const target of [own, ...DISTRO_IDS.filter((distro) => distro !== own)]) expect(read(fixture(file), target), target).toEqual({ [title]: names });
  });

  const CHOSEN = ["curl", "fd", "firefox", "git", "htop", "jq", "neovim", "ripgrep", "tmux", "vim", "zsh"];
  it.each([
    ["arch/pacman-Qe.txt", [...CHOSEN.filter((id) => id !== "curl"), "build-tools"], ["downgrade"]],
    ["debian-13/apt-mark-showmanual.txt", CHOSEN, ["cowsay"]],
    ["debian-13/apt-list-installed.txt", CHOSEN, ["cowsay"]],
    ["ubuntu-24.04/apt-mark-showmanual.txt", CHOSEN.filter((id) => id !== "firefox"), ["cowsay"]],
    ["ubuntu-26.04/apt-list-manual-installed.txt", CHOSEN.filter((id) => id !== "firefox"), ["cowsay"]],
    ["fedora/dnf-repoquery-userinstalled.txt", CHOSEN.filter((id) => id !== "curl"), ["zstd"]],
    ["almalinux-9/dnf-history-userinstalled.txt", CHOSEN, ["binutils", "less"]],
    ["almalinux-10/dnf-repoquery-userinstalled.txt", CHOSEN, ["binutils", "less"]],
    ["opensuse-leap-16/zypper-search-i.txt", CHOSEN, []],
    ["opensuse-tumbleweed/zypper-packages-userinstalled.txt", CHOSEN, ["openssl"]],
    ["alpine/etc-apk-world.txt", CHOSEN, ["bash", "util-linux-misc"]],
  ] as const)("%s becomes the apps somebody chose and little else", (file, apps, packages) => {
    const distro = DISTRO_OF[file.split("/")[0] ?? ""] ?? "debian";
    const profile = setup({ distro });
    const result = importInto(fixture(file), profile);
    expect(result.apps.map((app) => app.id).sort()).toEqual([...apps].sort());
    expect(result.packages.map((entry) => entry.custom.name).sort()).toEqual([...packages]);
    // Same distro, so nothing needs a pinned source and nothing is lost.
    expect(result.apps.every((app) => app.becomes && !app.selection.source)).toBe(true);
    const next = applyImport(profile, result, defaultImportChoice(result));
    const { items } = createPlan(next);
    expect(items).toHaveLength(apps.length + packages.length);
    expect(items.filter((item) => !item.resolution)).toEqual([]);
  });

  it("leaves the packages of a complete list out, but not its apps", () => {
    const result = importInto(fixture("debian-13/dpkg-l.txt"), setup({ distro: "debian" }));
    expect(result.packages.length).toBeGreaterThan(10);
    expect(defaultImportChoice(result)).toMatchObject({ apps: expect.arrayContaining(CHOSEN), packages: [] });
  });
});

describe("formats that no fixture has", () => {
  it.each([
    ["apt list in Portuguese", "Listando...\nadduser/stable,now 3.1 all [instalado, automático]\ngit/stable,now 1:2.4 amd64 [instalado]\nold/now 1 amd64 [residual-config]\n", { "apt, apt list": ["git"] }],
    ["apt search", "git/stable 1:2.4 amd64\nvim/stable,now 9 amd64 [installed]\nfoo/now 1 all [installed,auto-removable]\n", { "apt, apt list": ["vim"] }],
    ["dpkg -l with every state", "ii  git  1:2.4  amd64  vcs\nun  foo  <none>  <none>  (no description available)\nrc  nano  7.2  amd64  editor\nhi  vim  9  amd64  editor\niU  half  1.0  amd64  x\npn  gone  <none>  <none>  (none)\n", { "apt, dpkg -l, all": ["git", "vim", "half"] }],
    ["dpkg-query -W", "$ dpkg-query -W\ngit\t1:2.43.0-1ubuntu7\nlibc6:amd64\t2.39-0ubuntu8\nremoved\t\n", { "apt, dpkg-query, all": ["git", "libc6"] }],
    ["pacman -Qs", "local/git 2.43.0-1\n    the fast distributed version control system\nlocal/vim 9.1-1\n    Vi Improved\n", { "pacman, pacman -Q": ["git", "vim"] }],
    ["pacman -Ss", "extra/git 2.43.0-1 [installed]\n    vcs\nextra/gitui 0.26-1\n    git\nmultilib/steam 1.0-2 [installed: 1.0-1]\n    Valve\n", { "pacman, pacman -Q": ["git", "steam"] }],
    ["pacman -Qu", "git 2.43.0-1 -> 2.44.0-1\nlinux 6.1.arch1-1 -> 6.2.arch1-1 [ignored]\n", { "pacman, pacman -Q": ["git", "linux"] }],
    ["odd pacman versions", "lib32-glibc 2.40+r16+gaa533d58ff-1\n7zip 24.08-1\ngtk+ 1.2-3.1\ntzdata 1:2024b-1\n", { "pacman, pacman -Q": ["lib32-glibc", "7zip", "gtk+", "tzdata"] }],
    ["apk info -v", "git-2.43.0-r0\npy3-foo-1.2_git20230101-r1\nfont-2-3.0-r1\n", { "apk, apk list, all": ["git", "py3-foo", "font-2"] }],
    ["apk list without -I", "git-2.43-r0 x86_64 {git} (GPL-2.0)\nhtop-3.2-r0 x86_64 {htop} (GPL) [installed]\n", { "apk, apk list, all": ["htop"] }],
    ["dnf list with both halves", "Installed Packages\ngit.x86_64  2.4-1.fc41  @updates\nAvailable Packages\nvim-enhanced.x86_64  9.1-1.fc41  updates\n", { "dnf, dnf list, all": ["git"] }],
    ["zypper se -s", "S  | Name | Type       | Version | Arch   | Repository\n---+------+------------+---------+--------+-----------\ni+ | git  | package    | 2.4-1.1 | x86_64 | Main\nv  | git  | package    | 2.3-1.1 | x86_64 | Main\n   | gitk | package    | 2.3-1.1 | x86_64 | Main\ni+ | kde  | pattern    | 2.3     | noarch | Main\ni+ | patch | package   | 2       | x86_64 | Main\n", { "zypper, zypper": ["git", "patch"] }],
    ["zypper in Portuguese", "Carregando dados do repositório...\n\nE  | Repositório | Nome   | Versão | Arq\n---+-------------+--------+--------+-------\ni+ | Main        | git    | 2.4-1  | x86_64\ni  | Main        | libfoo | 2.4-1  | x86_64\n", { "zypper, zypper": ["git"] }],
    ["zypper search in German", "S  | Name            | Zusammenfassung | Typ\n---+-----------------+-----------------+--------\ni+ | Leap            | openSUSE Leap   | Produkt\ni+ | devel_basis     | Entwicklung     | Schema\ni+ | git             | git | Werkzeuge | Paket\ni+ | jq              | JSON            | Paket\ni  | libjq1          | Bibliothek      | Paket\n", { "zypper, zypper": ["git", "jq"] }],
    ["zypper se -s in Turkish", "S  | Ad   | Tür    | Sürüm   | Mimari | Depo\n---+------+--------+---------+--------+-----\ni+ | git  | paket  | 2.4-1.1 | x86_64 | Main\ni+ | jq   | paket  | 1.7-1.1 | x86_64 | Main\ni+ | kde  | örüntü | 2.3     | noarch | Main\n", { "zypper, zypper": ["git", "jq"] }],
    ["apt list in Turkish", "git/stable,now 1:2.4 amd64 [kurulu]\nperl/stable,now 5.4 amd64 [kurulu,otomatik]\nfoo/now 1 all [kurulu,otomatik-kaldırılabilir]\n", { "apt, apt list": ["git"] }],
    ["apt list in Vietnamese", "git/stable,now 1:2.4 amd64 [đã cài đặt]\nperl/stable,now 5.4 amd64 [đã cài đặt,tự động]\n", { "apt, apt list": ["git"] }],
    ["apt list in Greek", "git/stable,now 1:2.4 amd64 [εγκατεστημένο]\nperl/stable,now 5.4 amd64 [εγκατεστημένα,αυτόματα]\n", { "apt, apt list": ["git"] }],
    ["apt list in Thai", "git/stable,now 1:2.4 amd64 [ติดตั้งอยู่]\nperl/stable,now 5.4 amd64 [ติดตั้งอยู่,อัตโนมัติ]\n", { "apt, apt list": ["git"] }],
    ["apt list in German, with a removed package", "git/stable,now 1:2.4 amd64 [installiert]\nperl/stable,now 5.4 amd64 [Installiert,automatisch]\nold/now 1 amd64 [Konfiguration-verbleibend]\n", { "apt, apt list": ["git"] }],
    ["flatpak refs", "Ref                               Active commit\napp/org.gimp.GIMP/x86_64/stable   abc\nruntime/org.gnome.Platform/x86_64/47  def\n", { "flatpak, flatpak list": ["org.gimp.GIMP"] }],
    ["flatpak in Portuguese", "Nome\tID do aplicativo\tVersão\tRamo\tInstalação\nGIMP\torg.gimp.GIMP\t2.10\tstable\tsystem\nSem versão\tcom.example.app\t\tstable\tuser\n", { "flatpak, flatpak list": ["org.gimp.GIMP", "com.example.app"] }],
    ["snap list in Portuguese", "Nome     Versão  Rev   Tracking         Publicador  Notas\ncode     1.95    172   latest/stable    vscode✓     classic\ncore22   2024    1663  latest/stable    canonical✓  base\nfirefox  132.0   5187  latest/stable/…  mozilla✓    -\nmy-own   1.0     x1    -                -           devmode\n", { "snap, snap list": ["code", "firefox", "my-own"] }],
    ["snap list --all", "Name  Version  Rev  Tracking  Publisher  Notes\nspotify  1.1  10  latest/stable  spotify✓  disabled\nspotify  1.2  12  latest/stable  spotify✓  -\n", { "snap, snap list": ["spotify"] }],
  ] as const)("%s", (_, text, expected) => {
    expect(read(text)).toEqual(expected);
  });

  it("reads flatpak from a narrow terminal, whatever its language, after the list of another manager", () => {
    const rows = [
      "Flatseal                       com.github.tchx84.Flatseal 2.3.1   stable system",
      "GNU Image Manipulation Program org.gimp.GIMP              3.0.6   stable system",
      "Spotify                        com.spotify.Client         1.2.74… stable system",
    ].join("\n");
    for (const header of ["Name Anwendungskennung Version Zweig Installation", "Naam Toepassings-ID Versie Tak Installatie", "Nazwa Identyfikator programu Wersja Gałąź Instalacja", "Ad Uygulama Kimliği Sürüm Dal Kurulum"]) {
      const { lists } = parsePackageText(`me@box:~$ apt-mark showmanual; flatpak list --app\ngit\nmy-own\n${header}\n${rows}\n`, "debian");
      expect(lists.map((list) => [list.manager, list.packages.map((entry) => entry.name)]), header).toEqual([
        ["apt", ["git", "my-own"]],
        ["flatpak", ["com.github.tchx84.Flatseal", "org.gimp.GIMP", "com.spotify.Client"]],
      ]);
    }
  });

  it("tells openSUSE and Fedora apart by their releases, not by the setup", () => {
    const chrome = "google-chrome-stable-131.0.6778.85-1.x86_64\n";
    expect(read(`${chrome}git-2.47.0-1.fc41.x86_64\n`, "opensuse")).toEqual({ "dnf, rpm names": ["google-chrome-stable", "git"] });
    expect(read(`${chrome}MozillaFirefox-128.0-150200.1.1.x86_64\n`, "fedora")).toEqual({ "zypper, rpm names": ["google-chrome-stable", "MozillaFirefox"] });
  });

  it("knows whose names they are by the marks around one of them", () => {
    expect(read("git\nlibc6:i386\n", "arch")).toEqual({ "apt, package names": ["git", "libc6"] });
    expect(read("git\nmy-tool@edge\n!nano\n.deps=20260101.1\n", "arch")).toEqual({ "apk, package names": ["git"], unknown: ["my-tool@edge"] });
    expect(read("git\nvim\n", "alpine")).toEqual({ "apk, package names": ["git", "vim"] });
  });

  it("reads several Flatpak IDs on one line", () => {
    expect(read("com.spotify.Client org.gimp.GIMP, org.videolan.VLC\n")).toEqual({ "flatpak, flatpak list": ["com.spotify.Client", "org.gimp.GIMP", "org.videolan.VLC"] });
  });

  it("keeps runtimes and extensions of Flatpak out, and never an app of the catalog", () => {
    for (const id of ["org.freedesktop.Platform.GL.default", "org.gnome.Sdk", "org.gtk.Gtk3theme.Breeze", "org.mozilla.firefox.Locale", "org.winehq.Wine.gecko"]) expect(isFlatpakRuntime(id), id).toBe(true);
    for (const id of ["com.obsproject.Studio.Plugin.DroidCam", ...CATALOG.flatMap((app) => app.flatpak ?? [])]) expect(isFlatpakRuntime(id), id).toBe(false);
  });

  it("reports an ID that a narrow terminal cut and the catalog cannot complete", () => {
    expect(read("$ flatpak list\nFoo …xample.UnknownThing 1 stable system\n")).toEqual({ unknown: ["Foo …xample.UnknownThing 1 stable system"] });
  });

  it("knows a complete list by the libraries in it", () => {
    expect(read("glibc 2.40-1\ngcc-libs 14-1\nzlib 1.3-1\nreadline 8.2-1\ngit 2.47-1\n")).toHaveProperty(["pacman, pacman -Q, all"]);
    expect(read("$ pacman -Qe\nglibc 2.40-1\ngcc-libs 14-1\nzlib 1.3-1\nreadline 8.2-1\ngit 2.47-1\n")).toHaveProperty(["pacman, pacman -Q"]);
  });
});

describe("a copied terminal", () => {
  it.each(["me@box:~$", "root@box:/#", "[me@box ~]$", "me@box ~>", "me@box ~/src (main)>", "(venv) me@box:~$", "box:~ #", "box%", "bash-5.2$", "/ #", "~/dots $", "➜  ~", "➜  dots git:(main) ✗", "❯", "$", "%", "╰─$", "└─$"])(
    "finds the command after %s",
    (prompt) => {
      expect(read(`${prompt} pacman -Qqe\ngit\nmy-own\n${prompt} ls\n${prompt}\n`)).toEqual({ "pacman, package names": ["git", "my-own"] });
    },
  );

  it("keeps outputs that follow each other apart", () => {
    const session = [
      "me@box:~$ apt-mark showmanual",
      "git",
      "my-tool",
      "me@box:~$ dpkg -l | tail -n1",
      "ii  libfoo1  1.0  amd64  library",
      "me@box:~$ flatpak list --app",
      "Spotify\tcom.spotify.Client\t1\tstable",
      "me@box:~$ snap list",
      "Name  Version  Rev  Tracking  Publisher  Notes",
      "code  1.9  12  latest/stable  vscode**  classic",
      "me@box:~$",
    ].join("\n");
    expect(read(session, "arch")).toEqual({ "apt, package names": ["git", "my-tool"], "apt, dpkg -l, all": ["libfoo1"], "flatpak, flatpak list": ["com.spotify.Client"], "snap, snap list": ["code"] });
  });

  it("reads colors, window titles and Windows line ends", () => {
    expect(read("\u001b]0;me@box: ~\u0007\u001b[01;32mme@box\u001b[00m:\u001b[01;34m~\u001b[00m$ pacman -Qqe\r\n\u001b(B\u001b[mgit\r\nmy-own\r\n")).toEqual({ "pacman, package names": ["git", "my-own"] });
    expect(read("\ufeffgit\r\nvim\r\n\thtop\t\r\n")).toEqual({ "apt, package names": ["git", "vim", "htop"] });
  });

  it("ignores what an installation prints", () => {
    const apt = "me@box:~$ sudo apt install ripgrep\n[sudo] password for me: \nReading package lists... Done\nThe following NEW packages will be installed:\n  libfoo ripgrep\n0 upgraded, 1 newly installed, 0 to remove and 3 not upgraded.\nGet:1 http://deb.debian.org/debian trixie/main amd64 ripgrep amd64 14.1 [1,234 kB]\nUnpacking ripgrep (14.1) ...\nSetting up ripgrep (14.1) ...\nme@box:~$ apt-mark showmanual\ngit\n";
    expect(read(apt)).toEqual({ "apt, install commands": ["ripgrep"], "apt, package names": ["git"] });
    const pacman = "[me@box ~]$ sudo pacman -S vlc\nresolving dependencies...\n\nPackages (2) libfoo-1.0-1  vlc-3.0-1\n\n:: Proceed with installation? [Y/n] y\n(2/2) checking keys in keyring\n[me@box ~]$ pacman -Qe\ngit 2.5-1\n";
    expect(read(pacman)).toEqual({ "pacman, install commands": ["vlc"], "pacman, pacman -Q": ["git"] });
  });

  it.each([
    "zsh: command not found: flatpak",
    "fish: Unknown command: flatpak",
    "fish: Unbekannter Befehl: flatpak",
    "bash: flatpak: command not found",
    "-bash: flatpak: Kommando nicht gefunden.",
    "sh: 1: flatpak: not found",
    "/bin/sh: flatpak: not found",
  ])("does not read packages into %s", (complaint) => {
    expect(read(`me@box ~ % pacman -Qe; flatpak list --app\ngit 2.5-1\nmy-own 1-1\n${complaint}\n`)).toEqual({ "pacman, pacman -Q": ["git", "my-own"] });
    expect(read(`git\nmy-own\n${complaint}\n`)).toEqual({ "apt, package names": ["git", "my-own"] });
  });

  it("still reads a note about a shell", () => {
    expect(read("zsh: my favourite\nfish\n")).toEqual({ "apt, package names": ["zsh", "fish"] });
  });

  it("never turns the prompt or an address into a package", () => {
    expect(read("me@box:~$\nme@example.com\nhttps://example.com\nroot@box:/#\n")).toEqual({ unknown: ["me@example.com", "https://example.com"] });
  });
});

describe("lists written by people", () => {
  it.each([
    ["lines, tabs and empty lines", "git\n\n\tvim\n  my-tool  \n7zip\n0ad\n", ["git", "vim", "my-tool", "7zip", "0ad"]],
    ["commas", "git, vim,htop , neovim", ["git", "vim", "htop", "neovim"]],
    ["one line with names the catalog does not have", "git vim cowsay figlet htop", ["git", "vim", "cowsay", "figlet", "htop"]],
    ["comments and headings", "# Editors\nvim # the best\nneovim\n\nMedia:\nvlc\n", ["vim", "neovim", "vlc"]],
    ["bullets, tasks and Markdown", "- git\n* vim\n• tmux\n1. htop\n2) jq\n- [x] fzf\n- [ ] bat\n> fd\n`ripgrep`\n**curl**\n", ["git", "vim", "tmux", "htop", "jq", "fzf", "bat", "fd", "ripgrep", "curl"]],
    ["descriptions", "vlc - plays everything\nmpv: a player\ngimp (image editor)\nTools: jq, fzf\n", ["vlc", "mpv", "gimp", "jq", "fzf"]],
    ["pinned versions", "git=1:2.3-1\nvim>=9\njq==1.7\nhtop~3\nripgrep@edge\n", ["git", "vim", "jq", "htop", "ripgrep"]],
    ["JSON and YAML", '["git", "vim",\n "htop"]\npackages:\n  - bat\n', ["git", "vim", "htop", "bat"]],
    ["names of commands", "sudo\nsed\ngrep\nmake\nwhich\ntime\napt\nflatpak\n", ["sudo", "sed", "grep", "make", "which", "time", "apt", "flatpak"]],
    ["counts and links", "      1 git\n      2 vim\n- [jq](https://jqlang.org)\n- [Htop](https://htop.dev)\n", ["git", "vim", "jq", "htop"]],
    ["a sentence", "Please install git, vim and htop", ["git", "vim", "htop"]],
    ["names of object members", "constructor\n__proto__\ntoString\n", ["constructor", "__proto__", "toString"]],
  ] as const)("%s", (_, text, names) => {
    expect(Object.values(read(text).valueOf()).flat()).toEqual(names);
  });

  it("knows apps by the name people use", () => {
    const { lists, unknown } = parsePackageText("VS Code\nGoogle Chrome, Firefox and Node.js\nI use Visual Studio Code with foo-tool\n", "debian");
    expect(unknown).toEqual(["foo-tool"]);
    expect(lists.flatMap((list) => list.packages.map((entry) => entry.app ?? entry.name))).toEqual(["vscode", "chrome", "firefox", "nodejs", "vscode"]);
  });

  it("knows every app of the catalog by its name and by its ID", () => {
    for (const app of CATALOG) {
      for (const text of [app.name, app.id]) {
        const result = importInto(text, setup({ distro: "debian" }));
        expect(result.apps.map((entry) => entry.id), text).toEqual([app.id]);
        expect(result.unknown, text).toEqual([]);
      }
    }
  });

  it("does not read packages into prose", () => {
    const diary = "Dear diary,\ntoday was a good day.\nThis script will remove vim for good.\nhello world\nlorem ipsum dolor sit amet";
    expect(read(diary)).toEqual({ unknown: diary.split("\n") });
    expect(readImport(diary, "debian")).toEqual({ kind: "nothing" });
  });

  it("does not take versions and files for packages", () => {
    const lines = ["1.2.3", "2.45-1.fc40", "42", "packages.txt", "README.md", "~/dots", ".bashrc"];
    expect(read(lines.join("\n"))).toEqual({ unknown: lines });
  });
});

describe("install scripts", () => {
  it.each([
    ["sudo and chains", "sudo apt update && sudo apt install -y git curl; echo done", { "apt, install commands": ["git", "curl"] }],
    ["variables in front of the command", "DEBIAN_FRONTEND=noninteractive apt-get -qq install -y git\nsudo DEBIAN_FRONTEND=noninteractive apt-get install vim\n", { "apt, install commands": ["git", "vim"] }],
    ["flags with values", "apt-get install -t bookworm-backports -o Dpkg::Options::=--force-confold git\ndnf --setopt install_weak_deps=False install vim\n", { "apt, install commands": ["git"], "dnf, install commands": ["vim"] }],
    ["continued lines with comments", "sudo apt install -y \\\n  git \\\n  # curl \\\n  vim \\\n  tmux\n", { "apt, install commands": ["git", "vim", "tmux"] }],
    ["a string", 'PKGS="git vim"\nPKGS="$PKGS tmux"\napt install $PKGS\n', { "apt, install commands": ["git", "vim", "tmux"] }],
    ["a string on several lines", 'PKGS="\n  git\n  vim\n"\napt install -y ${PKGS}\n', { "apt, install commands": ["git", "vim"] }],
    ["a string on the same line", 'PKGS="git vim" && apt install $PKGS', { "apt, install commands": ["git", "vim"] }],
    ["arrays", "packages=(\n  git # version control (dvcs)\n  \"neovim\"\n  'tmux'\n  # curl\n)\npackages+=(jq)\nsudo pacman -S --needed \"${packages[@]}\"\n", { "pacman, install commands": ["git", "neovim", "tmux", "jq"] }],
    ["a loop", 'for pkg in git vim; do\n  sudo dnf install -y "$pkg"\ndone\n', { "dnf, install commands": ["git", "vim"] }],
    ["a loop over an array", 'tools=(git vim)\nfor tool in "${tools[@]}"; do sudo zypper in -y "$tool"; done\n', { "zypper, install commands": ["git", "vim"] }],
    ["a function", 'install() {\n  sudo pacman -S --noconfirm "$@"\n}\ninstall git vim\ninstall tmux\n', { "pacman, install commands": ["git", "vim", "tmux"] }],
    ["a function with a name for its argument", 'add() { local pkg="$1"; sudo apt install -y "$pkg"; }\nadd git\nadd vim\n', { "apt, install commands": ["git", "vim"] }],
    ["conditions", "if ! command -v git >/dev/null 2>&1; then sudo apt-get install -y git; fi\ncommand -v jq || sudo apt install jq\n[ -f x ] && apt install vim\n", { "apt, install commands": ["git", "jq", "vim"] }],
    ["one branch per distro", 'case "$ID" in\n  debian|ubuntu) sudo apt install -y fd-find ;;\n  arch) sudo pacman -S fd ;;\nesac\n', { "apt, install commands": ["fd-find"], "pacman, install commands": ["fd"] }],
    ["a package manager in a variable", 'PM="sudo dnf install -y"\n$PM git vim\n$SUDO apt install jq\n', { "dnf, install commands": ["git", "vim"], "apt, install commands": ["jq"] }],
    ["another user", 'sudo -u me yay -S --noconfirm spotify\nsu - me -c "paru -S my-aur-thing"\n', { "pacman, install commands": ["spotify"], "aur, install commands": ["my-aur-thing"] }],
    ["versions, repositories and architectures", "apt install git=1:2.4 vim/stable jq:amd64\npacman -S extra/fd aur/my-thing cachyos/htop\ndnf install curl.x86_64 mesa-libGL.i686\napk add --no-cache --virtual .deps 'nodejs>18' ripgrep@edge\n", { "apt, install commands": ["git", "vim", "jq"], "pacman, install commands": ["fd", "my-thing", "htop"], "dnf, install commands": ["curl", "mesa-libGL.i686"], "apk, install commands": ["nodejs", "ripgrep"] }],
    ["redirections", "sudo apt install git &>/dev/null\nsudo apt install vim > log 2>&1 &\napt install jq >/dev/null\n", { "apt, install commands": ["git", "vim", "jq"] }],
    ["Flatpak", "flatpak install -y flathub org.gimp.GIMP org.videolan.VLC//stable\nflatpak install com.spotify.Client\nflatpak install flathub org.freedesktop.Platform//23.08\nflatpak remote-add --if-not-exists flathub https://x/y\n", { "flatpak, install commands": ["org.gimp.GIMP", "org.videolan.VLC", "com.spotify.Client"] }],
    ["Dockerfile", "FROM debian:13\nRUN apt-get update && apt-get install -y --no-install-recommends \\\n    git \\\n    curl=7.88.1-10 \\\n && rm -rf /var/lib/apt/lists/*\n", { "apt, install commands": ["git", "curl"] }],
    ["GitHub Actions", "- uses: actions/checkout@v4\n- run: sudo apt-get install -y ripgrep\n- name: more\n  run: |\n    sudo apt-get install jq\n", { "apt, install commands": ["ripgrep", "jq"] }],
    ["installing Arch", "pacstrap -K /mnt base git\narch-chroot /mnt pacman -S --noconfirm firefox\narch-chroot /mnt /bin/bash <<EOF\npacman -S vim\nEOF\n", { "pacman, install commands": ["base", "git", "firefox", "vim"] }],
    ["Dockerfile with here documents", "FROM debian:13\nRUN <<EOF\napt-get update\napt-get install -y git ripgrep\nEOF\nRUN --mount=type=cache,target=/var/cache/apt <<-\"EOT\"\n\tapt-get install -y tmux\nEOT\nRUN cat <<EOF > /etc/motd\napt install fake\nEOF\n", { "apt, install commands": ["git", "ripgrep", "tmux"] }],
    ["what people do with their programs", "sudo apt install ripgrep\ngit status\ngit pull\ngit push origin main\ndocker ps\ndocker compose up -d\nnpm run dev\nnpm test\nmake build\nnode server.js\nsudo ufw enable\nsudo apt install fd-find\n", { "apt, install commands": ["ripgrep", "fd-find"] }],
    ["the AUR by hand", "git clone https://aur.archlinux.org/yay.git\ncd yay\nmakepkg -si\n", { "aur, install commands": ["yay"] }],
    ["the history of a shell", "  501  sudo apt install git\n  502  ls -la\n  503  2026-01-02 10:11:12 sudo apt install vim\n: 1700000000:0;sudo apt install jq\n", { "apt, install commands": ["git", "vim", "jq"] }],
    ["the history of apt", "Start-Date: 2026-01-02  10:11:12\nCommandline: apt install git\nRequested-By: me (1000)\nInstall: git:amd64 (1:2.4), git-man:amd64 (1:2.4, automatic)\nEnd-Date: 2026-01-02  10:11:13\n", { "apt, install commands": ["git"] }],
    ["Markdown", "Run this:\n\n```bash\nsudo apt install git\n```\n\n1. `sudo apt install vim`\n", { "apt, install commands": ["git", "vim"] }],
  ] as const)("%s", (_, script, expected) => {
    expect(read(script, "arch")).toEqual(expected);
  });

  it("still reads programs next to each other as a list", () => {
    expect(Object.values(read("git docker npm curl\ndocker compose\n")).flat()).toEqual(["git", "docker", "npm", "curl", "compose"]);
  });

  it("skips the text of here documents, unless it is a script or a list", () => {
    expect(read("cat > ~/.zshrc <<EOF\napt install fake\ngit\nEOF\napt install real\n")).toEqual({ "apt, install commands": ["real"] });
    expect(read("sudo -u me bash <<'EOF'\nyay -S spotify\nEOF\n")).toEqual({ "pacman, install commands": ["spotify"] });
    expect(read("xargs sudo apt install -y <<EOF\ngit\nvim\nEOF\n")).toEqual({ "apt, install commands": ["git", "vim"] });
    // Not here documents: a here string, a shift and one that never ends.
    expect(read('read -r x <<< "git"\nx=$((1 << 2))\ncat <<END\napt install git\n')).toEqual({ "apt, install commands": ["git"] });
  });

  it("uses the branch of the distro in use for a function that knows several", () => {
    const script = 'install() {\n  if command -v apt; then sudo apt install -y "$@"\n  elif command -v pacman; then sudo pacman -S "$@"\n  fi\n}\ninstall git\n';
    expect(read(script, "arch")).toEqual({ "pacman, install commands": ["git"] });
    expect(read(script, "ubuntu")).toEqual({ "apt, install commands": ["git"] });
  });

  it("says what it cannot follow", () => {
    const lines = [
      "sudo pacman -S --needed - < list.txt",
      "xargs apt-get install -y < list.txt",
      "sudo apt install $(cat list.txt)",
      "curl -fsSL https://example.com/install.sh | sudo bash",
      'bash -c "$(curl -fsSL https://example.com/x.sh)"',
      "pip install --user black",
      "npm install -g typescript",
      "cargo install eza",
      "sudo dpkg -i thing.deb",
      "sudo pacman -U https://example.com/x.pkg.tar.zst",
      "sudo add-apt-repository ppa:a/b",
      "git clone https://github.com/me/dots",
      'sudo dnf group install "Development Tools"',
      "sudo zypper in -t pattern devel_basis",
      "sudo make install",
      "./install-apps.sh",
    ];
    expect(read(lines.join("\n"))).toEqual({ unknown: lines });
    expect(read("sudo apt install git ./chrome.deb https://example.com/x.deb linux-headers-$(uname -r)\nsudo dnf install @development-tools\nflatpak install firefox\n")).toMatchObject({
      "apt, install commands": ["git"],
      unknown: ["./chrome.deb", "https://example.com/x.deb", "linux-headers-$(uname -r)", "@development-tools", "firefox"],
    });
  });

  it("stays quiet about the rest of a script", () => {
    const script = [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      "log() {",
      "  printf '%s\\n' \"$1\"",
      "}",
      "mkdir -p ~/.config && cd ~/dots",
      "if [ ! -d ~/x ]; then",
      "  git config --global init.defaultBranch main",
      "fi",
      "sudo systemctl enable --now docker",
      'sudo usermod -aG docker "$USER"',
      'echo "Now run: sudo apt install fake"',
      "sudo pacman -Syu --noconfirm",
      "sudo pacman -S git",
      "stow */",
      "zsh",
      "reboot",
    ].join("\n");
    expect(read(script)).toEqual({ "pacman, install commands": ["git"] });
  });
});

describe("importPackages", () => {
  it("translates a Debian list into an Arch setup through the catalog", () => {
    const result = importInto("$ apt-mark showmanual\nfd-find\nfirefox-esr\nbuild-essential\ncowsay\nlinux-image-amd64\n", setup());
    expect(result.apps.map(({ id, packages, becomes, selection }) => [id, packages, becomes?.packages, selection])).toEqual([
      ["firefox", ["firefox-esr"], ["firefox"], { id: "firefox" }],
      ["build-tools", ["build-essential"], ["base-devel"], { id: "build-tools" }],
      ["fd", ["fd-find"], ["fd"], { id: "fd" }],
    ]);
    expect(result.packages).toEqual([{ key: "custom:pacman:cowsay", custom: { manager: "pacman", name: "cowsay" }, from: "apt", present: false, dependency: false, problem: null }]);
    expect(result.system).toEqual(["linux-image-amd64"]);
  });

  it("loses no name on the way: each one is an app, a package, part of the system or unknown", () => {
    for (const file of readdirSync(LISTS, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".txt"))) {
      for (const distro of DISTRO_IDS) {
        const { lists, unknown } = parsePackageText(fixture(file), distro);
        const result = importPackages(lists, unknown, setup({ distro }));
        const seen = new Set([...result.apps.flatMap((app) => app.packages), ...result.packages.map((entry) => entry.custom.name), ...result.system, ...result.unknown]);
        expect(lists.flatMap((list) => list.packages.map((entry) => entry.name)).filter((name) => !seen.has(name)), `${file} to ${distro}`).toEqual([]);
      }
    }
  });

  it("keeps libraries somebody asked for, and leaves out those that others bring", () => {
    const chosen = ["libfuse2", "libimage-exiftool-perl", "libnotify-bin", "libpq-dev", "libreoffice-calc", "libvirt-daemon-system"];
    const result = importInto(`#!/bin/sh\nsudo apt install -y ${chosen.join(" ")} libc6 libssl3t64\n`, setup({ distro: "debian" }));
    expect(result.packages.map((entry) => entry.custom.name)).toEqual(chosen);
    expect(result.system).toEqual(["libc6", "libssl3t64"]);
  });

  it("knows the few names of the Arch repositories that look like the AUR", () => {
    const result = importInto("$ pacman -Qe\ntexlive-bin 2026.0-4\nmy-tool-bin 1-1\nmy-tool-git 1-1\n", setup());
    expect(result.packages.map((entry) => entry.key)).toEqual(["custom:pacman:texlive-bin", "custom:aur:my-tool-bin", "custom:aur:my-tool-git"]);
  });

  it("only names packages that were in the list", () => {
    const docker = importInto("$ apt-mark showmanual\ndocker-ce\n", setup({ distro: "debian" })).apps.find((app) => app.id === "docker");
    expect(docker?.packages).toEqual(["docker-ce"]);
  });

  it("reports names no package manager accepts", () => {
    const list = { manager: "apt" as const, format: "x", packages: [{ name: "bad name", classic: false }, { name: "-rf", classic: false }], includesDependencies: false };
    expect(importPackages([list], ["line"], setup())).toMatchObject({ packages: [], unknown: ["line", "bad name", "-rf"] });
  });

  it("keeps Flathub and the Snap Store, which were a choice, and forgets apt, which was not", () => {
    const result = importInto("$ apt-mark showmanual\ngimp\n$ flatpak list\norg.videolan.VLC\n$ snap list\ncode  1.9  12  latest/stable  vscode**  classic\n", setup());
    expect(Object.fromEntries(result.apps.map((app) => [app.id, app.selection.source]))).toEqual({ gimp: undefined, vlc: "flatpak", vscode: "snap" });
  });

  it("matches snaps on a distro that has none, and says what comes instead", () => {
    const [app] = importInto("$ snap list\ncode  1.9  12  latest/stable  vscode**  classic\n", setup({ distro: "opensuse" })).apps;
    expect(app).toMatchObject({ id: "vscode", source: "snap", selection: { id: "vscode" } });
    expect(app?.becomes?.source).not.toBe("snap");
  });

  it("does not pin a package of the same manager that is something else on this distro", () => {
    // Ubuntu's own firefox package only installs the snap.
    const [app] = importInto("$ apt-mark showmanual\nfirefox-esr\n", setup({ distro: "ubuntu" })).apps;
    expect(app).toMatchObject({ id: "firefox", selection: { id: "firefox" } });
  });

  it("keeps the AUR as the source on Arch when something else would be chosen", () => {
    const flatpakFirst = setup({ preferences: { ...createProfile().preferences, sources: ["flatpak", "native", "vendor", "aur", "snap", "script"] } });
    const result = importInto("$ pacman -Qm\nspotify 1-1\n$ pacman -Qe\nvlc 3-1\n", flatpakFirst);
    expect(result.apps.map((app) => app.selection)).toEqual([{ id: "spotify", source: "aur" }, { id: "vlc", source: "native" }]);
    // A name somebody typed says nothing about sources.
    expect(importInto("VLC\nSpotify\nVisual Studio Code\n", flatpakFirst).apps.find((app) => app.id === "vscode")?.selection).toEqual({ id: "vscode" });
  });

  it("counts a package of the AUR once when both lists have it", () => {
    const result = importInto("$ pacman -Qe\ngit 2-1\nmy-aur-tool 1-1\n$ pacman -Qm\nmy-aur-tool 1-1\n", setup());
    expect(result.packages.map((entry) => entry.key)).toEqual(["custom:aur:my-aur-tool"]);
  });

  it("knows what is there already, however it was written", () => {
    const profile = setup({ stacks: ["base"], custom: [{ manager: "native", name: "cowsay" }, { manager: "aur", name: "x-bin" }] });
    const result = importInto("$ pacman -Qe\ngit 2-1\nvlc 3-1\ncowsay 3-1\nx-bin 1-1\nfiglet 1-1\n", profile);
    expect(Object.fromEntries(result.apps.map((app) => [app.id, app.present]))).toEqual({ git: true, vlc: false });
    expect(result.packages.map((entry) => [entry.custom.name, entry.present])).toEqual([["cowsay", true], ["x-bin", true], ["figlet", false]]);
  });

  it("lists what the setup has and the other machine does not", () => {
    const profile = setup({ apps: [{ id: "git" }, { id: "vlc" }], custom: [{ manager: "pacman", name: "cowsay" }, { manager: "pacman", name: "figlet" }] });
    expect(importInto("$ pacman -Qe\ngit 2-1\ncowsay 1-1\n", profile).absent.map((entry) => entry.name)).toEqual(["VLC", "figlet"]);
  });

  it("recognizes a machine that was installed from a setup", () => {
    const origin: Partial<Record<string, ImportManager>> = { flatpak: "flatpak", snap: "snap", aur: "aur" };
    for (const distro of DISTRO_IDS) {
      for (const stack of STACKS) {
        const profile = setup({ distro, stacks: [stack.id] });
        const { items } = createPlan(profile);
        const installed = items.flatMap(({ key, resolution }) => (resolution && resolution.source !== "script" ? [{ key, ...resolution }] : []));
        const lists = installed.map(({ source, packages }) => ({ manager: origin[source] ?? DISTROS[distro].manager, format: "x", includesDependencies: false, packages: packages.map((name) => ({ name, classic: false })) }));
        const result = importPackages(lists, [], setup({ distro }));
        const expected = installed.map(({ key }) => key.slice("app:".length));
        expect(result.apps.map((app) => app.id).sort(), `${stack.id} on ${distro}`).toEqual(expected.sort());
        expect(result.apps.filter((app) => app.selection.source), `${stack.id} on ${distro}`).toEqual([]);
        expect(result.packages).toEqual([]);
      }
    }
  });
});

describe("names from another distro", () => {
  const fedora = (fields: Partial<Profile> = {}) => setup({ distro: "fedora", ...fields });
  const packagesOf = (text: string, profile: Profile) => importInto(text, profile).packages.map(({ custom, from, partOf }) => [`${custom.manager}:${custom.name}`, from, partOf]);

  it("offers them under the same name, and says where they come from", () => {
    const list = "$ pacman -Qe\ngit 2-1\nhyprland 0.53-1\ncups 2:2.4-1\n";
    const profile = fedora();
    const result = importInto(list, profile);
    expect(result.packages.map(({ custom, from, problem }) => [custom, from, problem])).toEqual([
      [{ manager: "dnf", name: "hyprland" }, "pacman", null],
      [{ manager: "dnf", name: "cups" }, "pacman", null],
    ]);
    expect(applyImport(profile, result, defaultImportChoice(result)).custom).toEqual([]);
    const next = applyImport(profile, result, defaultImportChoice(result, { sameNames: true }));
    expect(createPlan(next).items.map((item) => [item.name, item.status])).toEqual([["Git", "ready"], ["hyprland", "ready"], ["cups", "ready"]]);

    // Once they are in the setup, replacing it with the same list keeps them.
    const again = importInto(list, next);
    expect(again.packages.every((entry) => entry.present)).toBe(true);
    expect(applyImport(next, again, { ...defaultImportChoice(again), mode: "replace" }).custom).toEqual(next.custom);
  });

  it("refuses only what cannot come, with the reason", () => {
    const text = "$ pacman -Qe\nmy-tool-bin 1-1\ncowsay 1-1\n$ snap list\nmy-snap  1.9  12  latest/stable  me  -\n$ flatpak list\nMine\torg.example.Mine\t1\tstable\n";
    const problems = (distro: DistroId) => Object.fromEntries(importInto(text, setup({ distro })).packages.map((entry) => [entry.custom.name, entry.problem]));
    expect(problems("fedora")).toEqual({ "my-tool-bin": "An AUR package cannot be installed on Fedora", cowsay: null, "my-snap": null, "org.example.Mine": null });
    expect(problems("alpine")).toMatchObject({ cowsay: null, "my-snap": expect.stringContaining("Snap is not available on Alpine Linux") });
  });

  it("keeps one part of an app as a package when the catalog has the same name here", () => {
    expect(packagesOf("$ pacman -Qe\nunzip 6.0-23\n", fedora())).toEqual([["dnf:unzip", undefined, "archive-tools"]]);
    expect(packagesOf("$ pacman -Qe\nunzip 6.0-23\n", setup())).toEqual([["pacman:unzip", undefined, "archive-tools"]]);
    // On RHEL the app needs EPEL, and nothing says which of its packages do.
    expect(packagesOf("$ pacman -Qe\nunzip 6.0-23\n", setup({ distro: "rhel" }))).toEqual([["dnf:unzip", "pacman", "archive-tools"]]);
    expect(packagesOf("$ pacman -Qe\nunzip 6.0-23\n7zip 25-1\n", fedora())).toEqual([]);
  });

  it("brings the whole app for a part that is no use alone", () => {
    const appsOf = (text: string, distro: DistroId) => importInto(text, setup({ distro })).apps.map(({ id, packages, becomes }) => [id, packages, becomes?.packages]);
    expect(appsOf("$ pacman -Qe\npython-pip 25-1\n", "fedora")).toEqual([["python", ["python-pip"], ["python3", "python3-pip"]]]);
    expect(appsOf("$ apt-mark showmanual\nnpm\n", "opensuse")).toEqual([["nodejs", ["npm"], ["nodejs-default", "npm-default"]]]);
    expect(appsOf("$ dnf repoquery --userinstalled\ngcc-c++-15.2-1.fc43.x86_64\n", "arch")).toEqual([["build-tools", ["gcc-c++"], ["base-devel"]]]);
    // With its app in another list, a part has nothing of its own to add.
    expect(appsOf("$ apt-mark showmanual\ndocker.io\n$ pacman -Qe\ndocker-buildx 0.30-1\n", "fedora")).toEqual([["docker", ["docker.io", "docker-buildx"], ["moby-engine", "docker-compose"]]]);
  });

  it("does not bring an app for a program that also works without it", () => {
    const result = importInto("$ pacman -Qe\ndnsmasq 2.91-1\nlibvirt 1:11-1\ndocker-compose 5.0-1\n", setup({ distro: "ubuntu" }));
    expect(result.apps).toEqual([]);
    expect(result.packages.map((entry) => [entry.custom.name, entry.from, entry.partOf])).toEqual([["dnsmasq", "pacman", "virt-manager"], ["libvirt", "pacman", "virt-manager"], ["docker-compose", "pacman", "docker"]]);
  });

  it("never passes a name off as checked that was not", () => {
    const checked: Record<string, readonly string[]> = verification.native;
    for (const origin of DISTRO_IDS) {
      const { manager } = DISTROS[origin];
      const parts = new Set(CATALOG.flatMap((app) => sourcesFor(app, origin).flatMap((source) => source.packages.slice(1))));
      for (const distro of DISTRO_IDS.filter((id) => DISTROS[id].manager !== manager)) {
        // One list for each, so that no app claims them.
        for (const name of parts) {
          const [entry] = importPackages([{ manager, format: "x", includesDependencies: false, packages: [{ name, classic: false }] }], [], setup({ distro })).packages;
          if (entry && !entry.from) expect(checked[distro], `${name} from ${origin} on ${distro}`).toContain(name);
        }
      }
    }
  });

  it("knows a part that an app in the setup already brings", () => {
    const profile = fedora({ apps: [{ id: "archive-tools" }] });
    const result = importInto("$ pacman -Qe\nunzip 6.0-23\n", profile);
    expect(result.packages).toMatchObject([{ present: true }]);
    expect(applyImport(profile, result, defaultImportChoice(result))).toBe(profile);
  });

  it("takes the word of the list that knows more", () => {
    const text = "$ apt-mark showmanual\ncowsay\n$ pacman -Qe\ncowsay 3-1\n";
    expect(packagesOf(text, setup())).toEqual([["pacman:cowsay", undefined, undefined]]);
    expect(packagesOf(text, fedora())).toEqual([["dnf:cowsay", "apt", undefined]]);
  });

  it("takes them out of a setup, to import them like a list", () => {
    const profile = fedora({ apps: [{ id: "git" }], custom: [{ manager: "pacman", name: "fd" }, { manager: "dnf", name: "cowsay" }, { manager: "native", name: "figlet" }, { manager: "pacman", name: "hyprland" }, { manager: "aur", name: "my-tool-bin" }] });
    const { rest, lists } = takeForeign(profile);
    expect(rest.custom.map((item) => item.name)).toEqual(["cowsay", "figlet", "my-tool-bin"]);
    expect(lists.map((list) => [list.manager, list.packages.map((entry) => entry.name)])).toEqual([["pacman", ["fd", "hyprland"]]]);
    const result = importPackages(lists, [], rest);
    const next = applyImport(rest, result, defaultImportChoice(result, { sameNames: true }));
    expect(idsOf(next)).toEqual(["fd", "git"]);
    expect(next.custom.at(-1)).toEqual({ manager: "dnf", name: "hyprland" });
    expect(takeForeign(next)).toEqual({ rest: next, lists: [] });
  });

  it("names every distro that the package managers may stand for", () => {
    expect(describeSameNames(["pacman", "pacman"], "fedora")).toBe("Names from Arch, which may differ on Fedora. The script reports those that dnf cannot find");
    expect(describeSameNames(["pacman", "apt"], "opensuse")).toBe("Names from Debian, Ubuntu or Arch, which may differ on openSUSE. The script reports those that zypper cannot find");
  });
});

describe("applyImport", () => {
  const list = "$ pacman -Qe\ngit 2-1\nvlc 3-1\ncowsay 1-1\n";

  it("adds what was chosen and nothing else", () => {
    const profile = setup({ apps: [{ id: "htop" }] });
    const result = deepFreeze(importInto(list, profile));
    expect(applyImport(profile, result, { apps: ["vlc"], packages: [], mode: "merge" })).toEqual({ ...profile, apps: [{ id: "htop" }, { id: "vlc" }] });
    expect(applyImport(profile, result, { apps: [], packages: ["custom:pacman:cowsay"], mode: "merge" }).custom).toEqual([{ manager: "pacman", name: "cowsay" }]);
    expect(applyImport(profile, result, { apps: ["nothing-like-this"], packages: ["custom:pacman:nope"], mode: "merge" })).toBe(profile);
  });

  it("changes nothing when it is done twice", () => {
    const profile = setup();
    const once = applyImport(profile, importInto(list, profile), everything(importInto(list, profile)));
    const again = importInto(list, once);
    expect(applyImport(once, again, everything(again))).toBe(once);
  });

  it("replaces apps and packages, also with those that were there before", () => {
    const profile = setup({ name: "Mine", stacks: ["base"], exclude: ["curl"], apps: [{ id: "vlc", source: "flatpak" }], custom: [{ manager: "pacman", name: "cowsay" }, { manager: "pacman", name: "figlet" }], steps: [{ type: "shell", shell: "zsh" }] });
    const result = importInto(list, profile);
    expect(result.packages).toMatchObject([{ present: true }]);
    expect(applyImport(profile, result, everything(result, "replace"))).toEqual({ ...profile, stacks: [], exclude: [], apps: [{ id: "git" }, { id: "vlc" }], custom: [{ manager: "pacman", name: "cowsay" }] });
  });

  it("brings back an app that was left out of a stack, without a second entry", () => {
    const profile = setup({ stacks: ["base"], exclude: ["git", "curl"] });
    const next = applyImport(profile, importInto(list, profile), { apps: ["git"], packages: [], mode: "merge" });
    expect(next).toEqual({ ...profile, exclude: ["curl"] });
    // With another source than the stack would use, it needs an entry of its own.
    const flatpak = importInto("$ flatpak list\norg.mozilla.firefox\n", setup({ stacks: ["creator"], exclude: ["vlc"] }));
    expect(flatpak.apps[0]?.selection).toEqual({ id: "firefox", source: "flatpak" });
  });

  it("stays inside the limits of the format", () => {
    const text = `$ pacman -Qe\n${Array.from({ length: LIMITS.custom + 50 }, (_, index) => `package-${index} 1-1`).join("\n")}\n`;
    const profile = setup();
    const result = importInto(text, profile);
    const next = applyImport(profile, result, everything(result));
    expect(next.custom).toHaveLength(LIMITS.custom);
    expect(validateProfile(next).ok).toBe(true);
    const beyond = importOverLimit(next, result, everything(result));
    expect(beyond.map((item) => item.name)).toEqual(Array.from({ length: 50 }, (_, index) => `package-${LIMITS.custom + index}`));
    expect(describeOverLimit(beyond.length)).toBe("A setup holds 2000 packages, so 50 were left out");
  });

  it("says that nothing was left out when everything fits or was there before", () => {
    const profile = setup({ custom: [{ manager: "native", name: "cowsay" }] });
    const result = importInto(list, profile);
    expect(importOverLimit(applyImport(profile, result, everything(result)), result, everything(result))).toEqual([]);
    const full = setup({ custom: Array.from({ length: LIMITS.custom }, (_, index) => ({ manager: "native" as const, name: index === 0 ? "cowsay" : `package-${index}` })) });
    const again = importInto(list, full);
    expect(importOverLimit(applyImport(full, again, everything(again)), again, everything(again))).toEqual([]);
    expect(overLimit(full, [...full.custom, { manager: "snap", name: "one-more" }])).toEqual([{ manager: "snap", name: "one-more" }]);
  });

  it("gives a valid setup with the chosen apps, whatever the setup and the list", () => {
    const random = createRandom(11);
    const lines = readdirSync(LISTS, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".txt"))
      .map((name) => fixture(name));
    for (const profile of randomProfiles(60, 12)) {
      deepFreeze(profile);
      const result = importInto(`${random.pick(lines)}\n${random.pick(lines)}`, profile);
      for (const mode of ["merge", "replace"] as const) {
        const choice = { ...defaultImportChoice(result), mode };
        const next = applyImport(profile, result, choice);
        expect(validateProfile(next)).toMatchObject({ ok: true });
        const before = mode === "merge" ? idsOf(profile) : [];
        expect(idsOf(next)).toEqual([...new Set([...before, ...choice.apps])].sort());
        expect(next.steps).toEqual(profile.steps);
      }
    }
  });
});

describe("defaultImportChoice", () => {
  it("takes the packages of a list with dependencies only when another one says they were chosen", () => {
    const result = importInto("$ dpkg -l\nii  cowsay  1  all  x\nii  libthing1  1  amd64  x\nii  thing-data  1  all  x\n$ apt-mark showmanual\ncowsay\n", setup({ distro: "debian" }));
    expect(result.packages.map((entry) => entry.custom.name)).toEqual(["cowsay", "thing-data"]);
    expect(defaultImportChoice(result).packages).toEqual(["custom:apt:cowsay"]);
  });

  it("does not confuse the same name in two managers", () => {
    const result = importInto("$ dpkg -l\nii  foo-tool  1  all  x\n$ snap list\nfoo-tool  1.9  12  latest/stable  me  -\n", setup({ distro: "debian" }));
    expect(defaultImportChoice(result).packages).toEqual(["custom:snap:foo-tool"]);
  });

  it("leaves out what the distro cannot install, and what nobody knows about it", () => {
    const result = importInto("$ apt-mark showmanual\ncowsay\ngit\n$ snap list\nmy-snap  1.9  12  latest/stable  me  -\n", setup({ distro: "opensuse" }));
    expect(defaultImportChoice(result)).toEqual({ apps: ["git"], packages: [], mode: "merge" });
    expect(defaultImportChoice(result, { sameNames: true }).packages).toEqual(["custom:zypper:cowsay"]);
  });

  it("does not take dependencies under the same name either", () => {
    const result = importInto("$ dpkg -l\nii  cowsay  1  all  x\nii  thing-data  1  all  x\n$ apt-mark showmanual\ncowsay\n", setup());
    expect(result.packages.map((entry) => [entry.custom.name, entry.dependency])).toEqual([["cowsay", false], ["thing-data", true]]);
    expect(defaultImportChoice(result, { sameNames: true }).packages).toEqual(["custom:pacman:cowsay"]);
  });
});

describe("readImport", () => {
  const profile = setup({ name: "Shared", apps: [{ id: "git" }, { id: "vlc", source: "flatpak" }] });
  const link = buildShareUrl(profile);

  it("tells setups from lists", () => {
    const json = JSON.stringify(profile, null, 2);
    for (const text of [link, `\n ${link} \n`, json, `\ufeff${json}`, `\`\`\`json\n${json}\n\`\`\``]) {
      const result = readImport(text, "debian");
      expect(result.kind === "setup" && result.result.ok && result.result.profile, text.slice(0, 40)).toEqual(profile);
    }
    expect(readImport("git\n", "debian").kind).toBe("packages");
    expect(readImport("{ sudo apt install git; }", "debian").kind).toBe("packages");
  });

  it("finds a link inside a message or a script", () => {
    for (const text of [`Try my setup: ${link}. It is nice`, `#!/bin/sh\n# Made with BootStack\n# ${link}\napt install git\n`, `[setup](${link})`]) {
      const result = readImport(text, "debian");
      expect(result.kind === "setup" && result.result.ok && result.result.profile.name, text).toBe("Shared");
    }
    expect(readImport("# https://example.com/page#install\napt install git\n", "debian").kind).toBe("packages");
  });

  it("reads links written by hand, for the distro in use", () => {
    const result = readImport("https://bootstack.vercel.app/dashboard#stacks=terminal&apps=docker", "fedora");
    expect(result).toMatchObject({ kind: "setup", result: { ok: true, profile: { name: stacksName(["terminal"]), distro: "fedora", stacks: ["terminal"], apps: [{ id: "docker" }] } } });
  });

  it("explains a damaged link or file, unless the text has packages too", () => {
    const broken = link.slice(0, -12);
    expect(readImport(broken, "debian")).toMatchObject({ kind: "setup", result: { ok: false } });
    expect(readImport(`see ${broken}`, "debian")).toMatchObject({ kind: "setup", result: { ok: false } });
    expect(readImport(`# ${broken}\napt install git\n`, "debian").kind).toBe("packages");
    expect(readImport('{"version": 1,', "debian")).toMatchObject({ kind: "setup", result: { ok: false } });
    expect(readImport("{}", "debian")).toMatchObject({ kind: "setup", result: { ok: false } });
  });

  it.each(DISTRO_IDS)("reads back what its own scripts install on %s, from the same sources", (distro) => {
    const parts = (own: Profile) =>
      new Set(createPlan(own).items.flatMap(({ resolution, kind, id, name }) => (resolution ? [`${kind === "app" ? id : name} from ${resolution.source}: ${resolution.packages.join(" ")}`] : [])));
    for (const [name, overrides] of Object.entries(setupsFor(distro))) {
      // It has packages of its own that the catalog knows as apps.
      if (name === "step-with-its-tools") continue;
      const original = createProfile(overrides);
      const plan = createPlan(original);
      const text = readImport(generateScript(plan), distro);
      const steps = plan.steps.filter((step) => step.status === "ready");
      if (text.kind !== "nothing" || steps.length > 0) expect(text, name).toMatchObject({ script: { distro } });
      if (text.kind !== "packages") {
        expect(text, name).toMatchObject({ kind: "nothing" });
        expect(parts(original).size, name).toBe(0);
        continue;
      }
      expect(text.script?.steps, name).toHaveLength(steps.length);
      expect(text.unknown, name).toEqual([]);
      const start = setup({ distro });
      const result = importPackages(text.lists, text.unknown, start);
      expect(parts(applyImport(start, result, defaultImportChoice(result))), name).toEqual(parts(original));
    }
  });

  it("keeps everything a script of BootStack lists, and names the steps it cannot bring back", () => {
    const original = setup({
      distro: "debian",
      apps: [{ id: "git" }, { id: "nvm" }],
      custom: [{ manager: "native", name: "flatpak" }, { manager: "native", name: "libssl3t64" }, { manager: "snap", name: "hello-world", classic: true }],
      steps: [{ type: "shell", shell: "zsh" }, { type: "command", run: "native_install apt fake \\" }],
    });
    const script = generateScript(createPlan(original));
    for (const text of [script, script.replace(/\n/g, "\r\n"), `\`\`\`sh\n${script}\`\`\`\n`]) {
      const read = readImport(text, "debian");
      if (read.kind !== "packages") throw new Error(read.kind);
      expect(read.script).toEqual({ distro: "debian", steps: ["Make zsh your login shell", "native_install apt fake \\"] });
      expect(read.lists.map(({ manager, format }) => [manager, format])).toEqual([["apt", "BootStack script"], ["snap", "BootStack script"]]);
      const result = importPackages(read.lists, read.unknown, setup({ distro: "debian" }));
      expect(result.apps.map(({ id, source }) => [id, source])).toEqual([["git", "native"], ["nvm", "script"]]);
      expect(result.packages.map((entry) => entry.custom)).toEqual([{ manager: "apt", name: "flatpak" }, { manager: "apt", name: "libssl3t64" }, { manager: "snap", name: "hello-world", classic: true }]);
      expect(result.system).toEqual([]);
    }
    expect(readImport(script.replace("script_install nvm", "script_install from-the-future"), "debian")).toMatchObject({ unknown: ["script_install from-the-future"] });
  });

  it("says when a script of BootStack only has steps", () => {
    const script = generateScript(createPlan(setup({ steps: [{ type: "shell", shell: "zsh" }] })));
    expect(readImport(script, "arch")).toEqual({ kind: "nothing", script: { distro: "arch", steps: ["Make zsh your login shell"] } });
  });

  it("says when there is nothing", () => {
    for (const text of ["", " \n\t\n", "\ufeff", "🎉🎉🎉", "=====\n-----", "????", "\u0000\u0001"]) expect(readImport(text, "debian"), JSON.stringify(text)).toEqual({ kind: "nothing" });
  });

  it("never fails or repeats a name, whatever is pasted", () => {
    const random = createRandom(21);
    const pieces = ["git", "apt install", "sudo", "$(", ")", "(", '"', "'", "`", "\\", "\n", "\n\n", "|", "&&", ";", "<<EOF", "EOF", "x=(", "x=\"", "${x[@]}", "$x", "#", "me@box:~$ ", "pacman -Qe", "ii  a  1  b", "i+ | a | b | package", "---+---", "org.a.B", "…", "\u001b[", "\u001b]", "\r", "\t", "{", "}", "[", "for i in", "do", "f() {", "$@", "1.2-3", "é", "\ud83d", "flatpak list", "Name  Version  Rev"];
    for (let round = 0; round < 1500; round += 1) {
      const text = Array.from({ length: 1 + random.below(25) }, () => `${random.pick(pieces)}${random.chance(0.6) ? " " : ""}`).join("");
      const { lists, unknown } = parsePackageText(text, random.pick(DISTRO_IDS));
      for (const { packages } of lists) expect(new Set(packages.map((entry) => entry.name)).size, JSON.stringify(text)).toBe(packages.length);
      const result = importPackages(lists, unknown, setup());
      for (const { custom } of result.packages) expect(customPackageError(custom.manager, custom.name), JSON.stringify(text)).toBeNull();
    }
  });

  it("reads thousands of lines without a noticeable pause", () => {
    const lines = (line: (index: number) => string) => Array.from({ length: 5000 }, (_, index) => line(index)).join("\n");
    const inputs = {
      names: lines((index) => `package-${index}`),
      pacman: lines((index) => `package-${index} 1.${index}-1`),
      dpkg: lines((index) => `ii  package-${index}  1.${index}-1  amd64  what it does`),
      "one command": `apt install \\\n${lines((index) => `  package-${index} \\`)}`,
      "arrays that never close": lines((index) => `a${index}=(`),
    };
    for (const [name, text] of Object.entries(inputs)) {
      // Processor time, and the best of a few runs: the machine that runs the tests may be busy.
      const times = Array.from({ length: 5 }, () => {
        const start = process.cpuUsage();
        readImport(text, "arch");
        const { user, system } = process.cpuUsage(start);
        return (user + system) / 1000;
      });
      expect(Math.min(...times), name).toBeLessThan(200);
    }
  });
});

describe("diffProfiles", () => {
  const base = setup({ name: "One", stacks: ["base"], custom: [{ manager: "snap", name: "thing" }], steps: [{ type: "shell", shell: "zsh" }] });

  it("finds nothing between equal setups, however they are written", () => {
    expect(diffProfiles(base, structuredClone(base))).toEqual([]);
    const spelled = setup({ ...base, name: "Two", stacks: [], apps: effectiveApps(base).map(({ id }) => ({ id })) });
    expect(diffProfiles(base, spelled)).toEqual([]);
    const { sources, aurHelper } = base.preferences;
    expect(diffProfiles(base, setup({ ...base, preferences: { aurHelper, sources: [...sources] } }))).toEqual([]);
  });

  it("reports each kind of change once, with a reason", () => {
    const other = setup({
      ...base,
      distro: "fedora",
      exclude: ["git"],
      apps: [{ id: "vlc", source: "flatpak" }, { id: "curl", source: "native" }],
      custom: [{ manager: "snap", name: "thing", classic: true }, { manager: "dnf", name: "cowsay" }],
      steps: [{ type: "shell", shell: "fish" }, { type: "service", name: "docker" }],
      preferences: { aurHelper: "paru", sources: [...base.preferences.sources].reverse() },
    });
    const changes = diffProfiles(base, other);
    expect(changes).toEqual([
      { key: "distro", name: "Distro", change: "changed", detail: "Arch Linux to Fedora" },
      { key: "app:curl", name: "curl", change: "changed", detail: "automatic source to Distro repositories" },
      { key: "app:vlc", name: "VLC", change: "added", detail: "Flathub" },
      { key: "app:git", name: "Git", change: "removed", detail: "" },
      { key: "custom:snap:thing", name: "thing", change: "changed", detail: "strict to classic confinement" },
      { key: "custom:dnf:cowsay", name: "cowsay", change: "added", detail: "dnf" },
      expect.objectContaining({ key: "shell", change: "changed" }),
      expect.objectContaining({ change: "added", name: expect.stringContaining("Docker") }),
      expect.objectContaining({ key: "preferences", name: "Source order", change: "changed" }),
      { key: "aur-helper", name: "AUR helper", change: "changed", detail: "automatic to paru" },
    ]);
  });

  it("swaps added and removed when the setups swap places", () => {
    const opposite = { added: "removed", removed: "added", changed: "changed" } as const;
    const profiles = randomProfiles(60, 31);
    for (const [index, from] of profiles.entries()) {
      const to = profiles[(index + 1) % profiles.length] ?? from;
      const there = diffProfiles(from, to);
      expect(new Set(there.map((change) => change.key)).size).toBe(there.length);
      expect(diffProfiles(to, from).map(({ key, change }) => `${key} ${change}`).sort()).toEqual(there.map(({ key, change }) => `${key} ${opposite[change]}`).sort());
      expect(diffProfiles(from, from)).toEqual([]);
    }
  });
});
