import { CATALOG, CUSTOM_MANAGERS, SERVICES, SOURCE_TYPES, STACKS, type CustomPackage, type DistroId, type ProfileInput, type ServiceInfo, type StepInput } from "../src";

export type Overrides = Partial<Omit<ProfileInput, "version">>;

export const everyApp = CATALOG.map(({ id }) => ({ id }));

/** Text that breaks a script as soon as one place forgets to quote. */
export const HOSTILE = [
  "$(touch pwned) `touch pwned` ${HOME}",
  "'; touch pwned; '",
  '" ; touch pwned ; "',
  "\\' \\\" \\\\ \\n %s %d \\",
  "it’s “fine” – 日本語 ✓ é",
  "PLAN",
  "NOTES",
  "STEP",
  "run:    touch pwned",
  "# shellcheck disable=SC2086",
  "-n --help",
  "*  ~ ? [a] {b,c} ! & | > <<EOF",
] as const;

/** A service that needs preparation before its first start, whatever the real table has. */
export const EXAMPLE_SERVICE: ServiceInfo = {
  id: "example-db",
  name: "Example DB",
  app: "example-db",
  scope: "system",
  units: { debian: "example-db.service", arch: "exampled.service", fedora: "exampled.service", alpine: "example-db" },
  automatic: ["debian"],
  init: {
    fedora: { command: ["example-setup", "--initdb"], done: "/var/lib/example/VERSION" },
    arch: { command: ["su", "-", "example", "-c", "initdb -D '/var/lib/example' \"$LANG\""], done: "/var/lib/example/VERSION" },
    alpine: { command: ["example-setup"], done: "/var/lib/example/VERSION" },
  },
};
(SERVICES as ServiceInfo[]).push(EXAMPLE_SERVICE);

const repo = "https://example.com/you/dotfiles.git";

/** One step of every type and method, and every service with a name of its own. */
export const everyStep: StepInput[] = [
  { type: "group", name: "docker" },
  { type: "group", name: "video" },
  ...SERVICES.map((service): StepInput => ({ type: "service", name: service.id, ...(service.scope === "user" ? { user: true } : {}) })),
  { type: "service", name: "example.service" },
  { type: "service", name: "example@1.timer" },
  { type: "service", name: "for-you.service", user: true },
  { type: "shell", shell: "zsh" },
  { type: "dotfiles", repo },
  { type: "dotfiles", repo: "git@example.com:you/dotfiles.git", method: "stow", branch: "main", directory: "~/src/dot-files", packages: ["zsh", "nvim"] },
  { type: "dotfiles", repo: "ssh://git@example.com:2222/you/dotfiles", method: "bare", branch: "release/1.x", directory: "~/.dotfiles.git" },
  { type: "dotfiles", repo, method: "bare", directory: "~/.other" },
  { type: "dotfiles", repo, method: "clone", directory: "~/clone" },
  { type: "dotfiles", repo, method: "chezmoi", branch: "main" },
  { type: "command", run: "true" },
  { type: "command", run: "$EDITOR", name: "One word with a dollar" },
  { type: "command", run: "echo \"$HOME\" 'and' `date` >/dev/null", name: "Say it", unless: "test -e \"$HOME/said\"" },
  { type: "command", run: "sysctl -w vm.swappiness=10", root: true, unless: "grep -q '^10$' /proc/sys/vm/swappiness" },
];

/** The first step of each kind: a script with only that one has the fewest parts, so anything it lacks shows. */
const stepKinds = new Map(
  [...everyStep]
    .reverse()
    .map((step) => [[step.type, "method" in step && step.method, "user" in step && step.user && "user", "root" in step && step.root && "root"].filter(Boolean).join("-"), step]),
);

export const hostileSteps: StepInput[] = HOSTILE.flatMap((text): StepInput[] => [
  { type: "command", run: text },
  { type: "command", run: `: ${text}`, name: text, unless: text },
  { type: "command", run: text, name: text, root: true },
]);

const customs = CUSTOM_MANAGERS.flatMap((manager): CustomPackage[] =>
  manager === "flatpak"
    ? [{ manager, name: "org.example.App" }, { manager, name: "_x.y.z-1" }]
    : [{ manager, name: `example-${manager}` }, { manager, name: "g++" }, ...(manager === "snap" ? [{ manager, name: "classic-one", classic: true }] : [])],
);

/** Every combination that changes which parts of the runtime a script needs, or what they are given. */
export function setupsFor(distro: DistroId): Record<string, Overrides> {
  return {
    empty: { distro },
    everything: { distro, apps: everyApp, custom: customs, steps: everyStep },
    paru: { distro, apps: everyApp, preferences: { aurHelper: "paru" } },
    hostile: { distro, name: HOSTILE.join(" ").slice(0, 80), apps: [{ id: "git" }, { id: "gone" }], steps: hostileSteps },
    "every stack": { distro, stacks: STACKS.map((stack) => stack.id), exclude: ["firefox"] },
    "only steps": { distro, steps: everyStep },
    ...Object.fromEntries(
      [...stepKinds].map(([kind, step]) => [`step-${kind}`, { distro, steps: [step] }]),
    ),
    // The setup brings a tool that the step would otherwise install.
    "step-with-its-tools": { distro, custom: ["git", "stow", "shadow", "flatpak", "snapd"].map((name) => ({ manager: "native" as const, name })), steps: everyStep },
    "step-shell-bash": { distro, steps: [{ type: "shell", shell: "bash" }] },
    ...Object.fromEntries(customs.map((custom) => [`custom-${custom.manager}-${custom.name}`, { distro, custom: [custom] }])),
    ...Object.fromEntries(STACKS.map((stack) => [`stack-${stack.id}`, { distro, stacks: [stack.id] }])),
    ...Object.fromEntries(SOURCE_TYPES.map((type) => [`only-${type}`, { distro, apps: everyApp, preferences: { sources: [type] } }])),
    ...Object.fromEntries(
      SOURCE_TYPES.map((type) => [
        `prefer-${type}`,
        { distro, apps: everyApp, preferences: { sources: [type, ...SOURCE_TYPES.filter((other) => other !== type)] } },
      ]),
    ),
  };
}
