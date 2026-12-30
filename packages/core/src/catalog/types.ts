import type { DistroId } from "../distros";

export const CATEGORY_IDS = [
  "browsers",
  "development",
  "cli",
  "editors",
  "terminals",
  "containers",
  "databases",
  "communication",
  "media",
  "graphics",
  "productivity",
  "gaming",
  "system",
  "security",
] as const;
export type CategoryId = (typeof CATEGORY_IDS)[number];

export interface Category {
  id: CategoryId;
  name: string;
}

/**
 * Where a package can come from, in the default order of preference:
 * the distro's own repositories, the vendor's signed repository, Flathub,
 * the AUR, the Snap Store and, last, an official install script.
 */
export const SOURCE_TYPES = ["native", "vendor", "flatpak", "aur", "snap", "script"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

/** Distro-maintained repositories that are not enabled on a default install. */
export const EXTRA_REPO_IDS = ["epel", "rpmfusion", "multilib"] as const;
export type ExtraRepoId = (typeof EXTRA_REPO_IDS)[number];

export interface NativePackages {
  packages: readonly string[];
  extraRepo?: ExtraRepoId;
}

export interface ScriptInstaller {
  url: string;
  shell: "sh" | "bash";
  /** Arguments that make the installer non-interactive. A leading `~/` means $HOME. */
  args?: readonly string[];
  /** Present after a successful install: an absolute path, or `~/` for $HOME. */
  creates: string;
  /** Commands the installer needs beyond curl. */
  requires?: readonly string[];
  /** Distros where the installer is known not to work (usually musl). */
  excludes?: readonly DistroId[];
}

export type CaveatKey = SourceType | `native:${DistroId}`;

export interface AppDefinition {
  id: string;
  name: string;
  description: string;
  category: CategoryId;
  tags: readonly string[];
  /**
   * Other names people type for it, such as "ms edge". Only used by the search,
   * which already ignores spaces, dashes and dots.
   */
  searchNames?: readonly string[];
  homepage: string;
  native?: Partial<Record<DistroId, NativePackages>>;
  vendor?: { repo: string; packages: readonly string[]; distros: readonly DistroId[] };
  aur?: readonly string[];
  flatpak?: string;
  snap?: { name: string; classic: boolean };
  script?: ScriptInstaller;
  /**
   * Other packages that provide the same app. Only used to recognize it when
   * scanning a machine; never installed.
   */
  aliases?: readonly string[];
  /**
   * Known drawbacks of a source. A source with a caveat is only picked
   * automatically when nothing without one is available.
   */
  caveats?: Partial<Record<CaveatKey, string>>;
  /**
   * Manual follow-up steps shown after installing. Those under a distro or
   * `native` are about the package in the repositories. `all` is for any source.
   */
  notes?: Partial<Record<DistroId | "native" | "all", string>>;
}

/** A source that applies to one app on one distro. */
export type AppSource =
  | { type: "native"; packages: readonly string[]; extraRepo?: ExtraRepoId; caveat?: string }
  | { type: "vendor"; packages: readonly string[]; repo: string; caveat?: string }
  | { type: "flatpak"; packages: readonly string[]; caveat?: string }
  | { type: "aur"; packages: readonly string[]; caveat?: string }
  | { type: "snap"; packages: readonly string[]; classic: boolean; caveat?: string }
  | { type: "script"; packages: readonly string[]; installer: ScriptInstaller; caveat?: string };
