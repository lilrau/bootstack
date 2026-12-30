import type { DistroId } from "../distros";
import type { ExtraRepoId } from "./types";

export interface AptRepo {
  uri: string;
  /** `{codename}` is replaced by the machine's release codename at run time. */
  suite: string;
  components: string;
  keyUrl: string;
  /** False when the key is served as a binary keyring instead of ASCII armor. */
  armored: boolean;
  /** Base name of the sources.list.d entry; matches what the package itself manages. */
  file: string;
}

export interface RpmRepo {
  /** May use dnf/zypper variables such as $releasever and $basearch. */
  baseUrl: string;
  keyUrl: string;
  file: string;
}

export interface VendorRepo {
  id: string;
  name: string;
  homepage: string;
  apt?: Partial<Record<"debian" | "ubuntu", AptRepo>>;
  rpm?: Partial<Record<"fedora" | "rhel" | "opensuse", RpmRepo>>;
}

const sameApt = (repo: AptRepo) => ({ debian: repo, ubuntu: repo });
const sameRpm = (repo: RpmRepo) => ({ fedora: repo, rhel: repo, opensuse: repo });
const rpmExceptRhel = (repo: RpmRepo) => ({ fedora: repo, opensuse: repo });

const list: VendorRepo[] = [
  {
    id: "vscode",
    name: "Microsoft (VS Code)",
    homepage: "https://code.visualstudio.com/docs/setup/linux",
    apt: sameApt({
      uri: "https://packages.microsoft.com/repos/code",
      suite: "stable",
      components: "main",
      keyUrl: "https://packages.microsoft.com/keys/microsoft.asc",
      armored: true,
      file: "vscode",
    }),
    rpm: sameRpm({
      baseUrl: "https://packages.microsoft.com/yumrepos/vscode",
      keyUrl: "https://packages.microsoft.com/keys/microsoft.asc",
      file: "vscode",
    }),
  },
  {
    id: "edge",
    name: "Microsoft (Edge)",
    homepage: "https://www.microsoft.com/edge/download",
    apt: sameApt({
      uri: "https://packages.microsoft.com/repos/edge",
      suite: "stable",
      components: "main",
      keyUrl: "https://packages.microsoft.com/keys/microsoft.asc",
      armored: true,
      file: "microsoft-edge",
    }),
    rpm: sameRpm({
      baseUrl: "https://packages.microsoft.com/yumrepos/edge",
      keyUrl: "https://packages.microsoft.com/keys/microsoft.asc",
      file: "microsoft-edge",
    }),
  },
  {
    id: "google-chrome",
    name: "Google (Chrome)",
    homepage: "https://www.google.com/linuxrepositories/",
    apt: sameApt({
      uri: "https://dl.google.com/linux/chrome/deb/",
      suite: "stable",
      components: "main",
      keyUrl: "https://dl.google.com/linux/linux_signing_key.pub",
      armored: true,
      file: "google-chrome",
    }),
    rpm: sameRpm({
      baseUrl: "https://dl.google.com/linux/chrome/rpm/stable/$basearch",
      keyUrl: "https://dl.google.com/linux/linux_signing_key.pub",
      file: "google-chrome",
    }),
  },
  {
    id: "brave",
    name: "Brave",
    homepage: "https://brave.com/linux/",
    apt: sameApt({
      uri: "https://brave-browser-apt-release.s3.brave.com/",
      suite: "stable",
      components: "main",
      keyUrl: "https://brave-browser-apt-release.s3.brave.com/brave-browser-archive-keyring.gpg",
      armored: false,
      file: "brave-browser-release",
    }),
    rpm: sameRpm({
      baseUrl: "https://brave-browser-rpm-release.s3.brave.com/$basearch",
      keyUrl: "https://brave-browser-rpm-release.s3.brave.com/brave-core.asc",
      file: "brave-browser",
    }),
  },
  {
    id: "vivaldi",
    name: "Vivaldi",
    homepage: "https://help.vivaldi.com/desktop/install-update/manual-setup-vivaldi-linux-repositories/",
    apt: sameApt({
      uri: "https://repo.vivaldi.com/archive/deb/",
      suite: "stable",
      components: "main",
      keyUrl: "https://repo.vivaldi.com/archive/linux_signing_key.pub",
      armored: true,
      file: "vivaldi",
    }),
    rpm: sameRpm({
      baseUrl: "https://repo.vivaldi.com/archive/rpm/$basearch",
      keyUrl: "https://repo.vivaldi.com/archive/linux_signing_key.pub",
      file: "vivaldi",
    }),
  },
  {
    id: "mullvad",
    name: "Mullvad",
    homepage: "https://mullvad.net/download/vpn/linux",
    apt: sameApt({
      uri: "https://repository.mullvad.net/deb/stable",
      suite: "stable",
      components: "main",
      keyUrl: "https://repository.mullvad.net/deb/mullvad-keyring.asc",
      armored: true,
      file: "mullvad",
    }),
    rpm: {
      fedora: {
        baseUrl: "https://repository.mullvad.net/rpm/stable/$basearch",
        keyUrl: "https://repository.mullvad.net/rpm/mullvad-keyring.asc",
        file: "mullvad",
      },
    },
  },
  {
    id: "docker",
    name: "Docker",
    homepage: "https://docs.docker.com/engine/install/",
    apt: {
      debian: {
        uri: "https://download.docker.com/linux/debian",
        suite: "{codename}",
        components: "stable",
        keyUrl: "https://download.docker.com/linux/debian/gpg",
        armored: true,
        file: "docker",
      },
      ubuntu: {
        uri: "https://download.docker.com/linux/ubuntu",
        suite: "{codename}",
        components: "stable",
        keyUrl: "https://download.docker.com/linux/ubuntu/gpg",
        armored: true,
        file: "docker",
      },
    },
    rpm: {
      fedora: {
        baseUrl: "https://download.docker.com/linux/fedora/$releasever/$basearch/stable",
        keyUrl: "https://download.docker.com/linux/fedora/gpg",
        file: "docker-ce",
      },
      rhel: {
        baseUrl: "https://download.docker.com/linux/rhel/$releasever/$basearch/stable",
        keyUrl: "https://download.docker.com/linux/rhel/gpg",
        file: "docker-ce",
      },
    },
  },
  {
    id: "hashicorp",
    name: "HashiCorp",
    homepage: "https://www.hashicorp.com/official-packaging-guide",
    apt: sameApt({
      uri: "https://apt.releases.hashicorp.com",
      suite: "{codename}",
      components: "main",
      keyUrl: "https://apt.releases.hashicorp.com/gpg",
      armored: true,
      file: "hashicorp",
    }),
    rpm: {
      fedora: {
        baseUrl: "https://rpm.releases.hashicorp.com/fedora/$releasever/$basearch/stable",
        keyUrl: "https://rpm.releases.hashicorp.com/gpg",
        file: "hashicorp",
      },
      rhel: {
        baseUrl: "https://rpm.releases.hashicorp.com/RHEL/$releasever/$basearch/stable",
        keyUrl: "https://rpm.releases.hashicorp.com/gpg",
        file: "hashicorp",
      },
    },
  },
  {
    id: "tailscale",
    name: "Tailscale",
    homepage: "https://tailscale.com/download/linux",
    apt: {
      debian: {
        uri: "https://pkgs.tailscale.com/stable/debian",
        suite: "{codename}",
        components: "main",
        keyUrl: "https://pkgs.tailscale.com/stable/debian/trixie.noarmor.gpg",
        armored: false,
        file: "tailscale",
      },
      ubuntu: {
        uri: "https://pkgs.tailscale.com/stable/ubuntu",
        suite: "{codename}",
        components: "main",
        keyUrl: "https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg",
        armored: false,
        file: "tailscale",
      },
    },
    rpm: {
      rhel: {
        baseUrl: "https://pkgs.tailscale.com/stable/rhel/$releasever/$basearch",
        keyUrl: "https://pkgs.tailscale.com/stable/rhel/9/repo.gpg",
        file: "tailscale",
      },
    },
  },
  {
    id: "signal",
    name: "Signal",
    homepage: "https://signal.org/download/linux/",
    apt: sameApt({
      uri: "https://updates.signal.org/desktop/apt",
      suite: "xenial",
      components: "main",
      keyUrl: "https://updates.signal.org/desktop/apt/keys.asc",
      armored: true,
      file: "signal-desktop",
    }),
  },
  {
    id: "1password",
    name: "1Password",
    homepage: "https://support.1password.com/install-linux/",
    apt: sameApt({
      uri: "https://downloads.1password.com/linux/debian/amd64",
      suite: "stable",
      components: "main",
      keyUrl: "https://downloads.1password.com/linux/keys/1password.asc",
      armored: true,
      file: "1password",
    }),
    rpm: sameRpm({
      baseUrl: "https://downloads.1password.com/linux/rpm/stable/$basearch",
      keyUrl: "https://downloads.1password.com/linux/keys/1password.asc",
      file: "1password",
    }),
  },
  {
    id: "vscodium",
    name: "VSCodium (community)",
    homepage: "https://vscodium.com/#install",
    apt: sameApt({
      uri: "https://download.vscodium.com/debs",
      suite: "vscodium",
      components: "main",
      keyUrl: "https://gitlab.com/paulcarroty/vscodium-deb-rpm-repo/raw/master/pub.gpg",
      armored: true,
      file: "vscodium",
    }),
    rpm: sameRpm({
      baseUrl: "https://download.vscodium.com/rpms/",
      keyUrl: "https://gitlab.com/paulcarroty/vscodium-deb-rpm-repo/raw/master/pub.gpg",
      file: "vscodium",
    }),
  },
  {
    id: "sublime",
    name: "Sublime HQ",
    homepage: "https://www.sublimetext.com/docs/linux_repositories.html",
    apt: sameApt({
      uri: "https://download.sublimetext.com/",
      suite: "apt/stable/",
      components: "",
      keyUrl: "https://download.sublimetext.com/sublimehq-pub.gpg",
      armored: true,
      file: "sublime-text",
    }),
    rpm: rpmExceptRhel({
      baseUrl: "https://download.sublimetext.com/rpm/stable/$basearch",
      keyUrl: "https://download.sublimetext.com/sublimehq-rpm-pub.gpg",
      file: "sublime-text",
    }),
  },
  {
    id: "cursor",
    name: "Cursor",
    homepage: "https://cursor.com/download",
    apt: sameApt({
      uri: "https://downloads.cursor.com/aptrepo",
      suite: "stable",
      components: "main",
      keyUrl: "https://downloads.cursor.com/keys/anysphere.asc",
      armored: true,
      file: "cursor",
    }),
    rpm: sameRpm({
      baseUrl: "https://downloads.cursor.com/yumrepo",
      keyUrl: "https://downloads.cursor.com/keys/anysphere.asc",
      file: "cursor",
    }),
  },
  {
    id: "warp",
    name: "Warp",
    homepage: "https://docs.warp.dev/getting-started/installation",
    apt: sameApt({
      uri: "https://releases.warp.dev/linux/deb",
      suite: "stable",
      components: "main",
      keyUrl: "https://releases.warp.dev/linux/keys/warp.asc",
      armored: true,
      file: "warpdotdev",
    }),
    rpm: rpmExceptRhel({
      baseUrl: "https://releases.warp.dev/linux/rpm/stable",
      keyUrl: "https://releases.warp.dev/linux/keys/warp.asc",
      file: "warpdotdev",
    }),
  },
];

export const VENDOR_REPOS: ReadonlyMap<string, VendorRepo> = new Map(list.map((repo) => [repo.id, repo]));

export interface ExtraRepo {
  id: ExtraRepoId;
  name: string;
  distro: DistroId;
  homepage: string;
  description: string;
}

export const EXTRA_REPOS: Record<ExtraRepoId, ExtraRepo> = {
  epel: {
    id: "epel",
    name: "EPEL",
    distro: "rhel",
    homepage: "https://docs.fedoraproject.org/en-US/epel/",
    description: "Extra Packages for Enterprise Linux, with the CRB repository it depends on",
  },
  rpmfusion: {
    id: "rpmfusion",
    name: "RPM Fusion",
    distro: "fedora",
    homepage: "https://rpmfusion.org",
    description: "RPM Fusion free and nonfree, for software Fedora does not ship",
  },
  multilib: {
    id: "multilib",
    name: "multilib",
    distro: "arch",
    homepage: "https://wiki.archlinux.org/title/Official_repositories#multilib",
    description: "Arch's official 32-bit repository, disabled by default",
  },
};
