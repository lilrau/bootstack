import { CATALOG, sourcesFor, type AppDefinition, type SourceType } from "./catalog";
import { DISTROS, type DistroId } from "./distros";
import { resolveApp } from "./resolver";
import {
  createProfile,
  customPackageError,
  LIMITS,
  type AppSelection,
  type CustomPackage,
  type Preferences,
  type Profile,
} from "./schema";

/**
 * Raw output of the package managers on a machine. Collecting it is the CLI's
 * job; everything here is pure text processing, so it can be tested with
 * fixtures from any distro.
 */
export interface ScanInput {
  distro: DistroId;
  /** Packages the user asked for, one manager-specific listing. */
  native?: string;
  /** Extra listing used to recognize what came with the system. */
  nativeBase?: string;
  /** `pacman -Qqem`: packages from outside the repositories. */
  foreign?: string;
  /** `flatpak list --app --columns=application`. */
  flatpak?: string;
  /** `snap list`. */
  snap?: string;
  /** Catalog IDs whose install script left its files behind. */
  scripts?: readonly string[];
}

export interface ScanResult {
  profile: Profile;
  /**
   * `source` is where it is installed from today. `alias` marks the ones
   * recognized by another package than the one that restoring them installs.
   */
  matched: { id: string; name: string; source: SourceType; packages: string[]; alias?: true }[];
  custom: CustomPackage[];
  /** Installed packages left out because they belong to the base system. */
  ignored: string[];
  counts: Partial<Record<SourceType, number>>;
}

const lines = (text: string | undefined) =>
  (text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** `apt-mark showmanual` prints `name` or `name:arch`. */
export function parseAptManual(text: string): string[] {
  return lines(text).map((line) => line.replace(/:(?:amd64|arm64|i386|armhf|all)$/, ""));
}

/** `dpkg-query -W -f '${Package}\t${Priority}\t${Essential}\n'` → packages that ship with every install. */
export function parseDpkgBase(text: string): Set<string> {
  const base = new Set<string>();
  for (const line of lines(text)) {
    const [name, priority, essential] = line.split("\t");
    if (!name) continue;
    if (essential === "yes" || ["required", "important", "standard"].includes(priority ?? "")) base.add(name);
  }
  return base;
}

/** `pacman -Qqen`, `pacman -Qqem` and `dnf repoquery --userinstalled --qf '%{name}\n'`: one name per line. */
export function parseNameList(text: string): string[] {
  return lines(text)
    .filter((line) => !/\s/.test(line))
    .map((line) => line.replace(/\.(?:x86_64|aarch64|noarch|i686)$/, ""));
}

/** `zypper --quiet search --installed-only --type package`: `i+` marks packages the user asked for. */
export function parseZypper(text: string): string[] {
  return lines(text).flatMap((line) => {
    const [status, name] = line.split("|").map((cell) => cell.trim());
    return status === "i+" && name ? [name] : [];
  });
}

/** /etc/apk/world: names with optional version constraints and repository tags. */
export function parseApkWorld(text: string): string[] {
  return text
    .split(/\s+/)
    .filter((entry) => entry && !entry.startsWith("!") && !entry.startsWith("."))
    .map((entry) => entry.replace(/[<>=~@].*$/, ""));
}

export function parseFlatpakList(text: string): string[] {
  return lines(text)
    .map((line) => line.split(/\s+/)[0] ?? "")
    .filter((id) => id.includes(".") && customPackageError("flatpak", id) === null);
}

/** snapd itself, the runtimes other snaps pull in and what an Ubuntu install comes with. */
export const isSnapRuntime = (name: string, notes: readonly string[]) =>
  notes.includes("base") ||
  notes.includes("snapd") ||
  /^(?:snapd|bare|core\d*|gtk-common-themes|gnome-\d.*|kf\d.*|mesa-\d.*|kde-frameworks.*|snapd-desktop-integration|desktop-security-center|prompting-client|firmware-updater|ubuntu-desktop-installer)$/.test(name);

/** `snap list`, without what `isSnapRuntime` knows. */
export function parseSnapList(text: string): { name: string; classic: boolean }[] {
  return lines(text).flatMap((line) => {
    const cells = line.split(/\s+/);
    const name = cells[0] ?? "";
    const notes = (cells.at(-1) ?? "").split(",");
    if (cells.length < 6 || name === "Name") return [];
    return isSnapRuntime(name, notes) ? [] : [{ name, classic: notes.includes("classic") }];
  });
}

/**
 * Packages that come with the system or belong to one specific machine: kernels,
 * boot loaders, firmware, drivers. Restoring them elsewhere ranges from
 * pointless to harmful. Of the libraries only the shared ones count, which come
 * back with whatever needs them: on Debian and openSUSE their names end in the
 * version of their interface, as in `libssl3`.
 */
const SYSTEM_PACKAGES: Record<DistroId, RegExp> = (() => {
  const debian =
    /^(?:linux-(?:image|headers|modules|generic|firmware|base|oem|tools|libc).*|grub.*|shim.*|firmware-.*|base-(?:files|passwd)|ubuntu-(?:minimal|standard|desktop|server|desktop-minimal|drivers-common|restricted-addons|wallpapers|session|pro.*|advantage.*).*|task-.*|tasksel.*|language-.*|hunspell-.*|hyphen-.*|mythes-.*|wbritish|wamerican|libc-(?:bin|l10n|gconv-modules-extra)|libpam-(?:modules(?:-bin)?|runtime|systemd|cap)|libnss-systemd|lib(?:audit|semanage)-common|libsasl2-modules-db|lib(?!.*-dev\b).*\d(?:t64|g)?(?:-(?:gnutls|gcrypt|db))?|nvidia-(?:driver|dkms|kernel).*|xserver-xorg.*|initramfs-tools.*|cryptsetup.*|lvm2|mdadm|efibootmgr|os-prober|systemd.*|locales.*|keyboard-configuration|console-setup.*|intel-microcode|amd64-microcode|apt|dpkg|snapd|flatpak|ca-certificates|cloud-(?:init|guest|utils).*|open-vm-tools.*|netplan.*|network-manager|bootstack.*|adduser|bash|bsdutils|(?:gnu-|rust-)?coreutils(?:-from-.*)?|dash|debconf|debian-archive-keyring|debianutils|diffutils|e2fsprogs|findutils|gcc-\d+-base|gpgv|grep|gzip|hostname|init|init-system-helpers|login(?:\.defs)?|logsave|mawk|mount|ncurses-(?:base|bin)|openssl-provider-legacy|passwd|perl-base|procps|sed|sensible-utils|sysvinit-utils|tar|tzdata|ubuntu-keyring|unminimize|util-linux|zlib1g)$/;
  const rpm =
    /^(?:kernel.*|grub2?.*|shim.*|dracut.*|.*-firmware|linux-firmware.*|microcode_ctl|basesystem|filesystem|setup|fedora-(?:release|repos|logos).*|centos-.*|rocky-.*|almalinux-.*|redhat-.*|epel-release|rpmfusion-.*-release|dnf.*|libdnf.*|yum|rpm|glibc.*|systemd.*|langpacks.*|glibc-langpack.*|NetworkManager.*|akmod-.*|kmod-.*|xorg-x11-drv-.*|libgcc|libstdc\+\+|libcurl-minimal|libselinux|libxcrypt|libsysfs|libva-(?:intel|nvidia)-.*|flatpak|snapd|cloud-init|efibootmgr|efi-.*|cryptsetup|lvm2|selinux-policy.*|policycoreutils|passwd|sudo|rootfiles|plymouth.*|authselect|audit|chrony|firewalld|initscripts.*|irqbalance|man-db|ncurses|parted|procps-ng|util-linux.*|coreutils.*|bash|bzip2|crypto-policies.*|findutils|gawk|grep|gzip|hostname|iputils|krb5-libs|python3-dnf.*|sed|shadow-utils|tar|tzdata|vim-minimal|xz)$/;
  return {
    debian,
    ubuntu: debian,
    arch: /^(?:base|linux(?:-lts|-zen|-hardened|-rt|-cachyos.*)?(?:-headers)?|linux-firmware.*|linux\d+.*|grub|efibootmgr|os-prober|refind|limine|(?:intel|amd)-ucode|mkinitcpio.*|dracut|nvidia(?:-(?:dkms|open|open-dkms|lts|utils|open-lts))?|lib32-nvidia-utils|mesa|lib32-mesa|vulkan-(?:radeon|intel|nouveau)|xf86-.*|btrfs-progs|dosfstools|e2fsprogs|ntfs-3g|cryptsetup|lvm2|mdadm|sudo|networkmanager|iwd|wpa_supplicant|wireless_tools|dhcpcd|sof-firmware|zram-generator|pacman-contrib|reflector|flatpak|yay|yay-bin|yay-git|paru|paru-bin|paru-git|snapd|(?:yay|paru)(?:-bin|-git)?-debug|.*-keyring|.*-mirrorlist|manjaro-.*|endeavouros-.*|eos-.*|cachyos-.*|mhwd.*|.*-debug)$/,
    fedora: rpm,
    rhel: rpm,
    opensuse:
      /^(?:kernel-.*|grub2.*|shim|dracut.*|ucode-.*|aaa_base.*|(?:openSUSE|Leap)-.*|patterns-.*|branding-.*|.*-branding-.*|systemd.*|filesystem|glibc.*|zypper.*|libzypp.*|rpm|snapper.*|btrfs.*|lib.*\d(?:-32bit)?|NetworkManager.*|flatpak|cryptsetup.*|lvm2|mdadm|efibootmgr|os-prober|yast2.*|ca-certificates.*|bash|coreutils|util-linux.*|sudo|shadow|nvidia-.*|cracklib-dict.*|gzip|lsb-release|netcfg|procps|system-user-.*|tar|timezone|zypp-.*)$/,
    alpine:
      /^(?:alpine-.*|linux-(?:lts|virt|edge|rpi|firmware).*|busybox.*|openrc|apk-tools|grub.*|syslinux|efibootmgr|mkinitfs|e2fsprogs|dosfstools|btrfs-progs|cryptsetup|lvm2|musl.*|doas|sudo|chrony|eudev|udev.*|dbus.*|kbd.*|flatpak|ca-certificates)$/,
  };
})();

/** Named like the base system, but no system comes with them: somebody chose these. */
const CHOSEN_BY_HAND =
  /^(?:gnome-keyring|libreoffice.*|libfuse2.*|libdvdcss2|systemd-(?:container|coredump|cron|homed|journal-remote)|task-spooler|NetworkManager-(?:fortisslvpn|iodine|l2tp|libreswan|openconnect|openvpn|pptp|ssh|sstp|strongswan|vpnc).*|patterns-(?:devel|server)-.*)$/;

export function isSystemPackage(distro: DistroId, name: string): boolean {
  return SYSTEM_PACKAGES[distro].test(name) && !CHOSEN_BY_HAND.test(name);
}

function parseNative(input: ScanInput): { packages: string[]; base: Set<string> } {
  const text = input.native ?? "";
  switch (DISTROS[input.distro].manager) {
    case "apt":
      return { packages: parseAptManual(text), base: parseDpkgBase(input.nativeBase ?? "") };
    case "zypper":
      return { packages: parseZypper(text), base: new Set() };
    case "apk":
      return { packages: parseApkWorld(text), base: new Set() };
    default:
      return { packages: parseNameList(text), base: new Set() };
  }
}

/** What one package system installed. */
export interface Pool {
  names: ReadonlySet<string>;
  /** Not yet explained by a catalog app. */
  left: Set<string>;
}
export type Pools = Record<"native" | "aur" | "flatpak" | "snap", Pool>;
export const newPool = (names: readonly string[]): Pool => ({ names: new Set(names), left: new Set(names) });

export interface CatalogMatch {
  id: string;
  name: string;
  source: SourceType;
  packages: string[];
  /** Recognized by another package that provides the same app, which is not what gets installed. */
  alias: boolean;
}

/**
 * Finds the catalog apps in a set of installed packages. `origins` are the
 * distros the packages may come from; names that several apps share go to the
 * one that installs them, and aliases only get what is left.
 */
export function matchCatalog(pools: Pools, origins: readonly DistroId[], scripts: ReadonlySet<string> = new Set()): CatalogMatch[] {
  const matches: CatalogMatch[] = [];
  const direct = (app: AppDefinition): CatalogMatch | null => {
    for (const distro of origins) {
      for (const source of sourcesFor(app, distro)) {
        const main = source.packages[0];
        if (!main) continue;
        if (source.type === "script") {
          if (!scripts.has(app.id)) continue;
        } else {
          // Vendor packages are installed by the native manager; the rest have their own list.
          const pool = pools[source.type === "vendor" ? "native" : source.type];
          if (!pool.names.has(main)) continue;
          for (const name of source.packages) pool.left.delete(name);
        }
        return { id: app.id, name: app.name, source: source.type, packages: [...source.packages], alias: false };
      }
    }
    return null;
  };
  const unmatched = CATALOG.filter((app) => {
    const match = direct(app);
    if (match) matches.push(match);
    return !match;
  });
  // Second pass, so an alias never claims a package that belongs to another app.
  for (const app of unmatched) {
    const pool = [pools.native, pools.aur].find(({ left }) => app.aliases?.some((name) => left.has(name)));
    if (!pool) continue;
    const packages = (app.aliases ?? []).filter((name) => pool.left.delete(name));
    matches.push({ id: app.id, name: app.name, source: pool === pools.aur ? "aur" : "native", packages, alias: true });
  }
  return matches;
}

export interface ScanOptions {
  name?: string;
  description?: string;
  createdAt?: string;
  /** Leave packages outside the catalog out of the profile. */
  catalogOnly?: boolean;
}

/** Matches what is installed against the catalog and builds a profile from it. */
export function buildScan(input: ScanInput, options: ScanOptions = {}): ScanResult {
  const { distro } = input;
  const preferences: Preferences = createProfile().preferences;
  const native = parseNative(input);
  const snaps = parseSnapList(input.snap ?? "");
  const found: Pools = {
    native: newPool(native.packages),
    aur: newPool(parseNameList(input.foreign ?? "")),
    flatpak: newPool(parseFlatpakList(input.flatpak ?? "")),
    snap: newPool(snaps.map((snap) => snap.name)),
  };

  const matched: ScanResult["matched"] = [];
  const selections: AppSelection[] = [];
  const counts: ScanResult["counts"] = {};
  for (const { alias, ...match } of matchCatalog(found, [distro], new Set(input.scripts ?? []))) {
    const automatic = resolveApp({ id: match.id }, distro, preferences).resolution?.source;
    if (alias && !automatic) {
      // Nothing in the catalog could restore it, so the package itself is the better record.
      for (const name of match.packages) found[match.source === "aur" ? "aur" : "native"].left.add(name);
      continue;
    }
    // Pin the source only when the resolver would have chosen another one.
    selections.push(alias || automatic === match.source ? { id: match.id } : { id: match.id, source: match.source });
    matched.push(alias ? { ...match, alias } : match);
    counts[match.source] = (counts[match.source] ?? 0) + 1;
  }

  const ignored: string[] = [];
  const custom: CustomPackage[] = [];
  const add = (item: CustomPackage) => {
    if (customPackageError(item.manager, item.name) === null) custom.push(item);
    else ignored.push(item.name);
  };
  for (const name of found.native.left) {
    if (native.base.has(name) || isSystemPackage(distro, name)) ignored.push(name);
    else add({ manager: DISTROS[distro].manager, name });
  }
  for (const name of found.aur.left) {
    if (isSystemPackage(distro, name)) ignored.push(name);
    else add({ manager: "aur", name });
  }
  for (const name of found.flatpak.left) add({ manager: "flatpak", name });
  for (const { name, classic } of snaps) {
    if (found.snap.left.has(name)) add(classic ? { manager: "snap", name, classic } : { manager: "snap", name });
  }
  custom.sort((a, b) => a.manager.localeCompare(b.manager) || a.name.localeCompare(b.name));

  const kept = options.catalogOnly ? [] : custom.slice(0, LIMITS.custom);
  return {
    profile: createProfile({
      name: options.name ?? `${DISTROS[distro].name} snapshot`,
      ...(options.description ? { description: options.description } : {}),
      ...(options.createdAt ? { createdAt: options.createdAt } : {}),
      distro,
      apps: selections.slice(0, LIMITS.apps),
      custom: kept,
    }),
    matched,
    custom,
    ignored: ignored.sort(),
    counts,
  };
}
