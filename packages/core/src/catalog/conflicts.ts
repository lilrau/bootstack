import type { DistroId } from "../distros";

export interface Conflict {
  a: string;
  b: string;
  distros: readonly DistroId[];
  /** What is wrong, when "they do not go together" would not say it. */
  title?: string;
  /** Shown to users. */
  why: string;
  /** Both of them work, only not the way most people expect. */
  mild?: true;
}

const EVERYWHERE: readonly DistroId[] = ["debian", "ubuntu", "arch", "fedora", "rhel", "opensuse", "alpine"];

/**
 * Apps that get in each other's way. No two apps of the catalog have packages
 * that refuse each other: every package manager resolves the whole catalog in
 * one transaction. These install fine and then fight over a port or a firewall.
 */
export const CONFLICTS: readonly Conflict[] = [
  {
    a: "nginx",
    b: "caddy",
    // Alpine's Caddy listens to nothing until it is configured.
    distros: EVERYWHERE.filter((distro) => distro !== "alpine"),
    title: "nginx and Caddy both want port 80",
    why: "The one that starts second fails until you change its port",
  },
  {
    a: "redis",
    b: "valkey",
    distros: ["debian", "ubuntu", "opensuse", "alpine"],
    title: "Redis and Valkey both want port 6379",
    why: "They are two versions of the same database, and the one that starts second fails until you change its port",
  },
  {
    a: "ufw",
    b: "fail2ban",
    distros: ["fedora", "rhel"],
    title: "UFW and Fail2ban bring two firewalls",
    why: "Fail2ban installs firewalld here and sends its bans there, but UFW and firewalld cannot run at the same time",
  },
  {
    a: "docker",
    b: "ufw",
    distros: EVERYWHERE,
    title: "Docker opens ports that UFW does not block",
    why: "A port published by a container is reachable from the network whatever your UFW rules say. Publish it on 127.0.0.1 to keep it private",
    mild: true,
  },
  {
    a: "mullvad-vpn",
    b: "tailscale",
    distros: ["debian", "ubuntu", "arch", "fedora"],
    title: "Mullvad VPN can cut off Tailscale",
    why: "Its kill switch is always on, and drops the traffic to your Tailscale devices while the VPN is connected",
    mild: true,
  },
];

export interface Preinstalled {
  app: string;
  distros: readonly DistroId[];
  title: string;
  why: string;
}

/** Apps whose package refuses one that desktop editions of the distro come with. */
export const PREINSTALLED: readonly Preinstalled[] = [
  {
    app: "tlp",
    distros: ["fedora"],
    title: "TLP cannot be installed next to tuned",
    why: "Fedora desktops come with tuned for the same job. Remove it before you run the script: sudo dnf remove tuned tuned-ppd",
  },
  {
    app: "tlp",
    distros: ["opensuse"],
    title: "TLP cannot be installed next to tuned or power-profiles-daemon",
    why: "openSUSE desktops come with one of them for the same job. Remove yours before you run the script, for example: sudo zypper remove tuned",
  },
];
