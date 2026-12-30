import type { DistroId } from "./distros";

export interface ServiceInfo {
  /** What people write in a setup. The unit names of every distro work too. */
  id: string;
  name: string;
  /** Catalog app that ships it. */
  app: string;
  scope: "system" | "user";
  units: Partial<Record<DistroId, string>>;
  /** Distros where installing the package already starts it. */
  automatic: readonly DistroId[];
  /** Group that gives a user access to it. */
  group?: string;
  /** One-time preparation before the first start. `done` exists afterwards. */
  init?: Partial<Record<DistroId, { command: readonly string[]; done: string }>>;
}

const SYSTEMD: readonly DistroId[] = ["debian", "ubuntu", "arch", "fedora", "rhel", "opensuse"];
/** The same unit name on every distro in the list. */
const unit = (name: string, distros: readonly DistroId[]) => Object.fromEntries(distros.map((distro) => [distro, name])) as ServiceInfo["units"];
const everywhere = (name: string, overrides: ServiceInfo["units"] = {}): ServiceInfo["units"] => ({ ...unit(name, [...SYSTEMD, "alpine"]), ...overrides });

/** Debian and Ubuntu start services as soon as their package is installed. */
const DEB: readonly DistroId[] = ["debian", "ubuntu"];
const POSTGRES_SETUP = { command: ["postgresql-setup", "--initdb"], done: "/var/lib/pgsql/data/PG_VERSION" };

/**
 * Background services of catalog apps, read from the packages of each distro:
 * the unit names, what presets and install scripts enable, and the commands
 * that a first start needs. Left out are services that do nothing useful until
 * somebody configures them, like Fail2ban, or that could lock people out, like
 * a firewall. Any other unit still works by its own name.
 */
export const SERVICES: readonly ServiceInfo[] = [
  { id: "docker", name: "Docker", app: "docker", scope: "system", units: everywhere("docker"), automatic: DEB, group: "docker" },
  {
    id: "libvirtd",
    name: "libvirt",
    app: "virt-manager",
    scope: "system",
    // Fedora and openSUSE split the daemon, and their presets enable the parts.
    units: { ...unit("libvirtd", ["debian", "ubuntu", "arch", "alpine"]), ...unit("virtqemud.socket", ["fedora", "opensuse"]) },
    automatic: [...DEB, "fedora", "opensuse"],
    group: "libvirt",
  },
  { id: "vboxdrv", name: "the VirtualBox kernel module", app: "virtualbox", scope: "system", units: { ubuntu: "virtualbox", opensuse: "vboxdrv" }, automatic: ["ubuntu"] },
  {
    id: "sshd",
    name: "the SSH server",
    app: "openssh-server",
    scope: "system",
    units: everywhere("sshd", { debian: "ssh", ubuntu: "ssh.socket" }),
    // Fedora's desktop editions turn it off again.
    automatic: [...DEB, "rhel"],
  },
  {
    id: "postgresql",
    name: "PostgreSQL",
    app: "postgresql",
    scope: "system",
    units: everywhere("postgresql"),
    automatic: DEB,
    init: {
      // The account is locked, so `su` refuses it.
      arch: {
        command: ["runuser", "-u", "postgres", "--", "initdb", "--locale=C.UTF-8", "--encoding=UTF8", "-D", "/var/lib/postgres/data"],
        done: "/var/lib/postgres/data/PG_VERSION",
      },
      fedora: POSTGRES_SETUP,
      rhel: POSTGRES_SETUP,
    },
  },
  {
    id: "mariadb",
    name: "MariaDB",
    app: "mariadb",
    scope: "system",
    units: everywhere("mariadb"),
    automatic: DEB,
    init: {
      arch: { command: ["mariadb-install-db", "--user=mysql", "--basedir=/usr", "--datadir=/var/lib/mysql"], done: "/var/lib/mysql/mysql" },
      alpine: { command: ["/etc/init.d/mariadb", "setup"], done: "/var/lib/mysql/mysql" },
    },
  },
  {
    id: "redis",
    name: "Redis",
    app: "redis",
    scope: "system",
    units: { debian: "redis-server", ubuntu: "redis-server", opensuse: "redis@default", alpine: "redis" },
    automatic: DEB,
    init: {
      opensuse: { command: ["install", "-m", "640", "-g", "redis", "/etc/redis/redis.default.conf.template", "/etc/redis/default.conf"], done: "/etc/redis/default.conf" },
    },
  },
  {
    id: "valkey",
    name: "Valkey",
    app: "valkey",
    scope: "system",
    units: everywhere("valkey", { debian: "valkey-server", ubuntu: "valkey-server", opensuse: "valkey@default" }),
    automatic: DEB,
    init: {
      opensuse: {
        // Leap and Tumbleweed name the sample file differently.
        command: [
          "sh",
          "-c",
          "for sample in valkey.default.conf.template default.conf.example; do if [ -f /etc/valkey/$sample ]; then install -m 640 -g valkey /etc/valkey/$sample /etc/valkey/default.conf; break; fi; done; systemd-tmpfiles --create valkey.conf",
        ],
        done: "/etc/valkey/default.conf",
      },
    },
  },
  { id: "nginx", name: "nginx", app: "nginx", scope: "system", units: everywhere("nginx"), automatic: DEB },
  { id: "caddy", name: "Caddy", app: "caddy", scope: "system", units: everywhere("caddy"), automatic: DEB },
  // The installer that the other distros use enables the service itself.
  { id: "ollama", name: "Ollama", app: "ollama", scope: "system", units: unit("ollama", SYSTEMD), automatic: [...DEB, "rhel"] },
  { id: "tailscaled", name: "Tailscale", app: "tailscale", scope: "system", units: everywhere("tailscaled", { alpine: "tailscale" }), automatic: DEB },
  { id: "mullvad-daemon", name: "Mullvad VPN", app: "mullvad-vpn", scope: "system", units: unit("mullvad-daemon", ["debian", "ubuntu", "arch", "fedora"]), automatic: [...DEB, "fedora"] },
  { id: "syncthing", name: "Syncthing", app: "syncthing", scope: "user", units: unit("syncthing", ["debian", "ubuntu", "arch", "fedora", "opensuse"]), automatic: [] },
  { id: "tlp", name: "TLP", app: "tlp", scope: "system", units: unit("tlp", ["debian", "ubuntu", "arch", "fedora", "opensuse", "alpine"]), automatic: DEB },
  {
    id: "smartd",
    name: "disk health monitoring",
    app: "smartmontools",
    scope: "system",
    units: everywhere("smartd", { debian: "smartmontools", ubuntu: "smartmontools" }),
    automatic: [...DEB, "fedora", "rhel", "opensuse"],
  },
  {
    id: "freshclam",
    name: "ClamAV signature updates",
    app: "clamav",
    scope: "system",
    units: { ...unit("clamav-freshclam", ["debian", "ubuntu", "arch"]), opensuse: "freshclam.timer", alpine: "freshclam" },
    automatic: ["debian"],
  },
  {
    id: "cron",
    name: "cron, for scheduled snapshots",
    app: "timeshift",
    scope: "system",
    units: { debian: "cron", ubuntu: "cron", arch: "cronie", fedora: "crond" },
    automatic: [...DEB, "fedora"],
  },
];

const plainName = (unit: string) => unit.replace(/\.service$/, "");

/** A known service by its name here, or by the name its unit has on any distro. */
export function findService(name: string): ServiceInfo | undefined {
  const plain = plainName(name);
  return SERVICES.find((service) => service.id === plain) ?? SERVICES.find((service) => Object.values(service.units).some((unit) => plainName(unit) === plain));
}

export function serviceOf(app: string): ServiceInfo | undefined {
  return SERVICES.find((service) => service.app === app);
}

/** The unit a step enables: the distro's own name for known services, the text as written otherwise. */
export function serviceUnit(step: { name: string }, distro: DistroId): string {
  const unit = findService(step.name)?.units[distro];
  // "ssh.service" on Ubuntu asks for that one, and not for the socket Ubuntu starts by default.
  if (unit === undefined || (step.name.endsWith(".service") && /\.(?:socket|timer)$/.test(unit))) return step.name;
  return unit;
}
