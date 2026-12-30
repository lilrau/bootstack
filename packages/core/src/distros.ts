/** Distros BootStack can target. Derivatives map onto one of these (see `detectDistro`). */
export const DISTRO_IDS = ["debian", "ubuntu", "arch", "fedora", "rhel", "opensuse", "alpine"] as const;
export type DistroId = (typeof DISTRO_IDS)[number];

export const NATIVE_MANAGERS = ["apt", "pacman", "dnf", "zypper", "apk"] as const;
export type NativeManager = (typeof NATIVE_MANAGERS)[number];

export interface Distro {
  id: DistroId;
  name: string;
  /** Short label for tight UI. */
  shortName: string;
  manager: NativeManager;
  /** Releases whose package indexes the catalog is verified against. */
  releases: readonly string[];
  /** Oldest VERSION_ID the catalog is verified against; older hosts get a warning. */
  minVersion?: string;
  /** The release to ask a vendor for when it does not know the one of the machine. */
  codename?: string;
  /** Releases before `minVersion`, by the name that derivatives give for their base. */
  oldCodenames?: readonly string[];
  /** os-release IDs that map to this target. */
  derivatives: readonly string[];
  derivativesLabel: string;
  /** What else people call it or its derivatives. Only for the search. */
  searchNames?: readonly string[];
  /** How snapd can be installed, or why it cannot. */
  snap: { supported: true; via: "native" | "epel" | "aur" } | { supported: false; reason: string };
}

export const DISTROS: Record<DistroId, Distro> = {
  debian: {
    id: "debian",
    name: "Debian",
    shortName: "Debian",
    manager: "apt",
    releases: ["debian-13"],
    minVersion: "13",
    codename: "trixie",
    oldCodenames: ["buster", "bullseye", "bookworm"],
    derivatives: ["raspbian", "kali", "mx", "devuan", "parrot", "lmde", "pureos", "deepin", "sparky"],
    derivativesLabel: "Kali, MX Linux, Raspberry Pi OS",
    searchNames: ["Kali Linux", "Parrot OS"],
    snap: { supported: true, via: "native" },
  },
  ubuntu: {
    id: "ubuntu",
    name: "Ubuntu",
    shortName: "Ubuntu",
    manager: "apt",
    releases: ["ubuntu-24.04", "ubuntu-26.04"],
    minVersion: "24.04",
    codename: "noble",
    oldCodenames: ["bionic", "focal", "jammy", "mantic"],
    derivatives: ["linuxmint", "pop", "elementary", "zorin", "neon", "tuxedo"],
    derivativesLabel: "Linux Mint, Pop!_OS, Zorin OS",
    searchNames: ["Pop OS", "KDE neon", "elementary OS"],
    snap: { supported: true, via: "native" },
  },
  arch: {
    id: "arch",
    name: "Arch Linux",
    shortName: "Arch",
    manager: "pacman",
    releases: ["arch"],
    derivatives: ["manjaro", "endeavouros", "cachyos", "garuda", "artix", "arcolinux", "archarm"],
    derivativesLabel: "Manjaro, EndeavourOS, CachyOS",
    snap: { supported: true, via: "aur" },
  },
  fedora: {
    id: "fedora",
    name: "Fedora",
    shortName: "Fedora",
    manager: "dnf",
    releases: ["fedora"],
    derivatives: ["nobara", "ultramarine", "fedora-asahi-remix"],
    derivativesLabel: "Nobara, Ultramarine",
    snap: { supported: true, via: "native" },
  },
  rhel: {
    id: "rhel",
    name: "RHEL / Enterprise Linux",
    shortName: "RHEL",
    manager: "dnf",
    releases: ["rhel-9", "rhel-10"],
    minVersion: "9",
    derivatives: ["centos", "rocky", "almalinux", "ol"],
    derivativesLabel: "Rocky, AlmaLinux, CentOS Stream",
    searchNames: ["Red Hat", "Rocky Linux", "Oracle Linux"],
    snap: { supported: true, via: "epel" },
  },
  opensuse: {
    id: "opensuse",
    name: "openSUSE",
    shortName: "openSUSE",
    manager: "zypper",
    releases: ["opensuse-leap-16", "opensuse-tumbleweed"],
    derivatives: ["opensuse-tumbleweed", "opensuse-leap", "opensuse-slowroll", "sles", "suse"],
    derivativesLabel: "Tumbleweed, Leap, Slowroll",
    snap: { supported: false, reason: "snapd is not in the openSUSE repositories" },
  },
  alpine: {
    id: "alpine",
    name: "Alpine Linux",
    shortName: "Alpine",
    manager: "apk",
    releases: ["alpine"],
    derivatives: ["postmarketos"],
    derivativesLabel: "postmarketOS",
    snap: { supported: false, reason: "snapd needs systemd, which Alpine does not use" },
  },
};

export const DISTRO_LIST: readonly Distro[] = DISTRO_IDS.map((id) => DISTROS[id]);

export function isDistroId(value: unknown): value is DistroId {
  return typeof value === "string" && (DISTRO_IDS as readonly string[]).includes(value);
}

/** Resolves a user-typed name ("Pop", "manjaro", "arch") to a target distro. */
export function matchDistro(value: string): DistroId | null {
  const id = value.trim().toLowerCase();
  if (isDistroId(id)) return id;
  return DISTRO_LIST.find((distro) => distro.derivatives.includes(id))?.id ?? null;
}

export interface DetectedDistro {
  target: DistroId | null;
  /** The os-release ID as reported by the machine. */
  rawId: string;
  prettyName: string;
  /** True when the machine is a derivative rather than the target distro itself. */
  derivative: boolean;
  /** Older than the release the package names were verified on. */
  old: boolean;
}

export function parseOsRelease(content: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match?.[1] === undefined || match[2] === undefined) continue;
    fields[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return fields;
}

/** A derivative of Debian or Ubuntu counts versions its own way, so the name of its base decides. Scripts do the same. */
function isOldRelease({ id, minVersion, oldCodenames }: Distro, rawId: string, fields: Record<string, string>): boolean {
  if (minVersion === undefined) return false;
  if (oldCodenames && rawId !== id) return oldCodenames.includes(fields.UBUNTU_CODENAME || fields.DEBIAN_CODENAME || fields.VERSION_CODENAME || "");
  return Number.parseInt(fields.VERSION_ID ?? "", 10) < Number.parseInt(minVersion, 10);
}

/** Maps /etc/os-release onto a supported target, following ID first and ID_LIKE second. */
export function detectDistro(osRelease: string): DetectedDistro {
  const fields = parseOsRelease(osRelease);
  const rawId = (fields.ID ?? "").toLowerCase();
  const like = (fields.ID_LIKE ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  // Linux Mint has an Ubuntu and a Debian edition, and only ID_LIKE tells them apart.
  let target = rawId === "linuxmint" && like.join() === "debian" ? "debian" : matchDistro(rawId);
  // Ubuntu derivatives declare ID_LIKE="ubuntu debian", RHEL clones "rhel centos fedora":
  // the first match is always the closest relative.
  for (const id of like) {
    if (target) break;
    target = matchDistro(id);
  }
  return {
    target,
    rawId,
    prettyName: fields.PRETTY_NAME ?? fields.NAME ?? (rawId || "Unknown Linux"),
    derivative: target !== null && rawId !== target && !rawId.startsWith("opensuse"),
    old: target !== null && isOldRelease(DISTROS[target], rawId, fields),
  };
}
