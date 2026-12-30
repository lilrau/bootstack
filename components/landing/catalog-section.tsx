import { CATALOG, DISTRO_LIST, SOURCE_LABELS, SOURCE_TYPES } from "@bootstack/core";
import { DistroIcon } from "@/components/brand-icon";
import type { Wall } from "@/lib/landing";
import { Section } from "./section";

const RELEASE_NAMES: Record<string, string> = {
  "debian-13": "13",
  "ubuntu-24.04": "24.04",
  "ubuntu-26.04": "26.04",
  arch: "rolling",
  fedora: "current release",
  "rhel-9": "9",
  "rhel-10": "10",
  "opensuse-leap-16": "Leap 16",
  "opensuse-tumbleweed": "Tumbleweed",
  alpine: "current release",
};

/** Every number here is computed from the catalog when the site is built. */
export function CatalogSection({ wall }: { wall: Wall }) {
  return (
    <Section
      id="catalog"
      title="No guessed package names"
      lead={`All ${CATALOG.length} apps are checked against the x86_64 package index of each release below, and against Flathub, the Snap Store and the AUR. Where a distro does not package an app, you see what installs it instead.`}
    >
      <ul>
        {DISTRO_LIST.map((distro) => {
          const counts = wall.distros.find((entry) => entry.id === distro.id)?.counts ?? [];
          const total = counts.reduce((sum, entry) => sum + entry.count, 0);
          return (
            <li key={distro.id} className="grid items-center gap-x-8 gap-y-2.5 border-t py-4 md:grid-cols-[280px_minmax(0,1fr)_88px]">
              <div className="flex items-start gap-3">
                <DistroIcon id={distro.id} className="mt-0.5" />
                <div className="min-w-0">
                  <h3 className="text-sm font-medium">
                    {distro.name} <span className="font-normal text-soft">{distro.releases.map((release) => RELEASE_NAMES[release] ?? release).join(", ")}</span>
                  </h3>
                  {/* openSUSE's releases are its own "derivatives". */}
                  {distro.id === "opensuse" ? null : <p className="text-[13px] text-pretty text-faint">Also {distro.derivativesLabel}</p>}
                </div>
              </div>
              <ul aria-label={`Where ${distro.name} gets them`} className="flex h-8 gap-0.5">
                {counts.map(({ source, label, count }) => (
                  <li key={source} data-source={source} title={`${count} from ${label}`} className="relative min-w-1.5 bg-src first:rounded-l-sm last:rounded-r-sm" style={{ flexGrow: count, flexBasis: 0 }}>
                    <span className="sr-only">
                      {count} from {label}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-right font-mono text-[11px] text-soft max-md:hidden">
                {total} of {CATALOG.length}
              </p>
            </li>
          );
        })}
      </ul>
      <Legend />
    </Section>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 border-t pt-4 text-[13px] text-soft">
      {SOURCE_TYPES.map((source) => (
        <li key={source} data-source={source} className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 bg-src" />
          {SOURCE_LABELS[source]}
        </li>
      ))}
    </ul>
  );
}
