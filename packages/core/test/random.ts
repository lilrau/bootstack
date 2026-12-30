import {
  AUR_HELPERS,
  CATALOG,
  createProfile,
  CUSTOM_MANAGERS,
  DISTRO_IDS,
  effectiveApps,
  getStack,
  SHELLS,
  SOURCE_TYPES,
  STACKS,
  stepKey,
  type CustomPackage,
  type Profile,
  type Step,
  type StepInput,
} from "../src";

/** Repeatable random choices: a failing seed can be run again. */
export interface Random {
  /** From 0 up to, but not including, `max`. */
  below(max: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** Different items, in random order. */
  sample<T>(items: readonly T[], count: number): T[];
}

/** mulberry32 */
export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (max: number) => Math.floor(next() * max);
  const sample = <T>(items: readonly T[], count: number): T[] => {
    const left = [...items];
    return Array.from({ length: Math.min(count, left.length) }, () => left.splice(below(left.length), 1)).flat();
  };
  return {
    below,
    chance: (probability) => next() < probability,
    sample,
    pick: (items) => {
      const [item] = sample(items, 1);
      if (item === undefined) throw new Error("Nothing to pick from");
      return item;
    },
  };
}

const TEXTS = [
  "Work laptop",
  "Máquina do trabalho 🐧",
  "工作站",
  "Tom's \"$(setup)\" `id`",
  "a | b * c _d_ [e](f) <g> #h ~~i~~ \\",
  "- 1. not a list",
  "x".repeat(80),
] as const;
const PACKAGES = ["cowsay", "g++", "libc6:i386", "python3.12", "gtk+3.0", "_x", "0ad", "7zip", "lib32-mesa", "a".repeat(128), "fd-find", "git", "docker.io"] as const;
const APP_IDS = ["org.videolan.VLC", "io.github.example.Tool", "com.example._under-score.App2"] as const;
const COMMANDS = ["echo hi", "printf '%s\\n' \"$HOME\" | tee -a ~/x", "curl -fsSL https://example.com/a | sh", "mkdir -p ~/src && cd ~/src", "é ` `` ' \" \\"] as const;

function randomCustom(random: Random): CustomPackage {
  const manager = random.pick(CUSTOM_MANAGERS);
  if (manager === "flatpak") return { manager, name: random.pick(APP_IDS) };
  const name = random.pick(PACKAGES);
  return manager === "snap" && random.chance(0.5) ? { manager, name, classic: random.chance(0.5) } : { manager, name };
}

function randomStep(random: Random): StepInput {
  switch (random.below(5)) {
    case 0:
      return { type: "group", name: random.pick(["docker", "libvirt", "wheel", "_x-1"]) };
    case 1:
      return { type: "service", name: random.pick(["docker", "ssh", "syncthing", "foo@bar.service", "a.timer"]), ...(random.chance(0.3) ? { user: random.chance(0.5) } : {}) };
    case 2:
      return { type: "shell", shell: random.pick(SHELLS) };
    case 3: {
      const method = random.pick(["stow", "chezmoi", "bare", "clone"] as const);
      return {
        type: "dotfiles",
        repo: random.pick(["https://github.com/you/dotfiles", "git@github.com:you/dotfiles.git", "ssh://git@example.com:2222/~you/dots"]),
        method,
        ...(random.chance(0.3) ? { branch: "feature/x" } : {}),
        ...(method !== "chezmoi" && random.chance(0.3) ? { directory: random.pick(["~/dots", "~/.config/dots", "~/...x"]) } : {}),
        ...(method === "stow" && random.chance(0.3) ? { packages: ["zsh", "nvim"] } : {}),
      };
    }
    default:
      return {
        type: "command",
        run: random.pick(COMMANDS),
        ...(random.chance(0.4) ? { name: random.pick(TEXTS) } : {}),
        ...(random.chance(0.3) ? { unless: "test -e /tmp/x" } : {}),
        ...(random.chance(0.3) ? { root: random.chance(0.5) } : {}),
      };
  }
}

const uniqueBy = <T>(items: readonly T[], key: (item: T) => string): T[] => [...new Map(items.map((item) => [key(item), item])).values()];

/** Any valid setup, as somebody could have built it with the edits in setup.ts. */
export function randomProfile(random: Random): Profile {
  const stacks = random.chance(0.7) ? random.sample(STACKS, 1 + random.below(4)).map((stack) => stack.id) : [];
  const brought = [...new Set(stacks.flatMap((id) => getStack(id)?.apps ?? []))];
  const exclude = random.chance(0.5) ? random.sample(brought, random.below(5)) : [];
  const apps = random
    .sample(CATALOG, random.below(12))
    .filter((app) => !exclude.includes(app.id))
    .map((app) => ({ id: app.id, ...(random.chance(0.4) ? { source: random.pick(SOURCE_TYPES) } : {}) }));
  if (random.chance(0.05)) apps.push({ id: "from-the-future" });
  if (random.chance(0.05)) stacks.push("stack-from-the-future");
  const steps = Array.from({ length: random.chance(0.6) ? random.below(6) : 0 }, () => randomStep(random));
  return createProfile({
    distro: random.pick(DISTRO_IDS),
    ...(random.chance(0.7) ? { name: random.pick(TEXTS) } : {}),
    ...(random.chance(0.3) ? { description: random.pick(TEXTS) } : {}),
    ...(random.chance(0.2) ? { createdAt: "2026-01-31T12:00:00Z" } : {}),
    ...(random.chance(0.3) ? { preferences: { sources: random.sample(SOURCE_TYPES, 1 + random.below(SOURCE_TYPES.length)), aurHelper: random.pick(AUR_HELPERS) } } : {}),
    stacks,
    exclude,
    apps,
    custom: uniqueBy(Array.from({ length: random.below(6) }, () => randomCustom(random)), (item) => `${item.manager}:${item.name}`),
    steps: uniqueBy(steps, (step) => stepKey(createProfile({ steps: [step] }).steps[0] as Step)),
  });
}

/** `count` setups, the same ones on every run. */
export const randomProfiles = (count: number, seed = 1): Profile[] => Array.from({ length: count }, (_, index) => randomProfile(createRandom(seed * 10_000 + index)));

/** Makes a mutation of a shared object throw instead of going unnoticed. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** What a setup installs, whatever the order: app IDs with their pins. */
export const appSet = (profile: Profile): Record<string, string> =>
  Object.fromEntries(
    effectiveApps(profile)
      .map((app): [string, string] => [app.id, app.source ?? "automatic"])
      .sort(([a], [b]) => a.localeCompare(b)),
  );
