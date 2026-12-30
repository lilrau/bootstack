import { DISTRO_IDS, type DistroId } from "../distros";
import { EXTRA_REPO_IDS, type AppDefinition, type ExtraRepoId, type NativePackages } from "./types";

function parseSpec(spec: string): NativePackages {
  const [prefix, rest] = spec.split(":", 2);
  if (rest !== undefined && (EXTRA_REPO_IDS as readonly string[]).includes(prefix ?? "")) {
    return { packages: rest.trim().split(/\s+/), extraRepo: prefix as ExtraRepoId };
  }
  return { packages: spec.trim().split(/\s+/) };
}

type Overrides = Partial<Record<DistroId, string | null>>;

/**
 * Same package name everywhere, with per-distro overrides. `null` means the
 * distro does not package it. A `repo:` prefix ("epel:htop") names the extra
 * repository it lives in.
 */
export function everywhere(base: string, overrides: Overrides = {}): AppDefinition["native"] {
  const native: Partial<Record<DistroId, NativePackages>> = {};
  for (const distro of DISTRO_IDS) {
    const spec = distro in overrides ? overrides[distro] : base;
    if (spec) native[distro] = parseSpec(spec);
  }
  return native;
}

/** Only packaged by the listed distros. */
export function only(specs: Partial<Record<DistroId, string>>): AppDefinition["native"] {
  const native: Partial<Record<DistroId, NativePackages>> = {};
  for (const [distro, spec] of Object.entries(specs)) native[distro as DistroId] = parseSpec(spec);
  return native;
}

/** The same note for the packages of several distros. */
export const noteOn = (distros: readonly DistroId[], text: string): AppDefinition["notes"] => Object.fromEntries(distros.map((distro) => [distro, text]));

export const strictSnap = (name: string) => ({ name, classic: false });
export const classicSnap = (name: string) => ({ name, classic: true });

const DEB: readonly DistroId[] = ["debian", "ubuntu"];
const RPM: readonly DistroId[] = ["fedora", "rhel", "opensuse"];

export const vendorDeb = (repo: string, ...packages: string[]) => ({ repo, packages, distros: DEB });
export const vendorAll = (repo: string, ...packages: string[]) => ({
  repo,
  packages,
  distros: [...DEB, ...RPM],
});
export const vendorOn = (repo: string, distros: readonly DistroId[], ...packages: string[]) => ({
  repo,
  packages,
  distros,
});
/** Signing keys that still rely on SHA-1, which Enterprise Linux refuses to import. */
export const vendorExceptRhel = (repo: string, ...packages: string[]) => ({
  repo,
  packages,
  distros: [...DEB, "fedora", "opensuse"] satisfies DistroId[],
});
