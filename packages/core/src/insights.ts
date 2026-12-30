import { CATALOG, getApp, sourcePlace, SOURCE_TYPES, sourcesFor, type AppSource, type SourceType } from "./catalog";
import { CONFLICTS, PREINSTALLED } from "./catalog/conflicts";
import { DISTRO_IDS, DISTROS, NATIVE_MANAGERS, type DistroId, type NativeManager } from "./distros";
import { describeSameNames } from "./import";
import { resolveApp, resolveCustom, type Plan, type PlanItem } from "./resolver";
import { stepKey, type CustomPackage, type Profile, type Shell, type Step } from "./schema";
import { findService, serviceOf, SERVICES } from "./services";
import { addApp, addCustom, customKey, putStep, removeApp, removeCustom, removeStep, setAppSource } from "./setup";
import { resolveStep } from "./steps";

export type FixAction =
  | { type: "add-app"; id: string }
  | { type: "remove-app"; id: string }
  | { type: "set-source"; id: string; source: SourceType | null }
  | { type: "replace-custom"; manager: CustomPackage["manager"]; name: string; id: string }
  | { type: "remove-custom"; manager: CustomPackage["manager"]; name: string }
  /** The same name, but for this package manager. */
  | { type: "move-custom"; manager: CustomPackage["manager"]; name: string; to: NativeManager }
  | { type: "put-step"; step: Step }
  | { type: "remove-step"; key: string };

export interface Fix {
  label: string;
  /** Catalog ID of the app the label names, so an interface can show its logo. */
  app?: string;
  actions: readonly FixAction[];
}

export interface Insight {
  /** Stable, so an interface can remember that it was dismissed. */
  id: string;
  /**
   * `conflict`: part of the setup will fail. `improve`: it works, but another
   * choice is better. `finish`: something is needed before an app is useful.
   */
  kind: "conflict" | "improve" | "finish";
  title: string;
  /** Why it matters, in one or two sentences. */
  why: string;
  /** Keys of the plan items and steps it is about. */
  items: readonly string[];
  /** Ways out, best first. Empty when it is only good to know. */
  fixes: readonly Fix[];
  /** It depends on what the machine comes with, so somebody who knows theirs can hide it. */
  maybe?: true;
}

export function applyFix(profile: Profile, fix: Fix): Profile {
  return fix.actions.reduce((current, action) => {
    switch (action.type) {
      case "add-app":
        return addApp(current, action.id);
      case "remove-app":
        return removeApp(current, action.id);
      case "set-source":
        return setAppSource(current, action.id, action.source);
      case "replace-custom":
        return addApp(removeCustom(current, action), action.id);
      case "remove-custom":
        return removeCustom(current, action);
      case "move-custom":
        return addCustom(removeCustom(current, action), { manager: action.to, name: action.name });
      case "put-step":
        return putStep(current, action.step);
      case "remove-step":
        return removeStep(current, action.key);
    }
  }, profile);
}

const SHELL_APPS: Partial<Record<Shell, string>> = { zsh: "zsh", fish: "fish", nu: "nushell" };

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const hasItToo = (type: SourceType, distro: DistroId) => `${capitalize(sourcePlace(type, distro))} ${type === "native" ? "have" : "has"} it too`;

/** An app that is on the system itself, not in a sandbox. It may also be a package typed by hand. */
interface Provider {
  key: string;
  remove: FixAction;
}

type Rule = (context: Context) => Insight[];
interface Context {
  profile: Profile;
  plan: Plan;
  distro: DistroId;
  apps: ReadonlyMap<string, PlanItem>;
  providers: ReadonlyMap<string, readonly Provider[]>;
  /** Steps that can run on this distro. The plan already says why the others cannot. */
  steps: readonly Step[];
}

const nameOf = (id: string) => getApp(id)?.name ?? id;
const onSystem = (type: SourceType | undefined) => type === "native" || type === "vendor" || type === "aur";

/** Whether adding this app would start a conflict that is not there yet. */
const clashes = ({ distro, providers }: Context, id: string) =>
  CONFLICTS.some(({ a, b, distros, mild }) => !mild && distros.includes(distro) && ((a === id && providers.has(b)) || (b === id && providers.has(a))));

/** What a step needs from the setup, as catalog IDs. Any one of them is enough. */
export function requirementsOf(step: Step): readonly string[] {
  switch (step.type) {
    case "service":
      return [findService(step.name)?.app ?? []].flat();
    case "group":
      return SERVICES.filter((service) => service.group === step.name).map((service) => service.app);
    case "shell":
      return [SHELL_APPS[step.shell] ?? []].flat();
    case "dotfiles":
      // Git and stow come with the script. chezmoi is not packaged everywhere.
      return step.method === "chezmoi" ? ["chezmoi"] : [];
    case "command":
      return [];
  }
}

const dropSteps = (steps: readonly Step[]): FixAction[] => steps.map((step) => ({ type: "remove-step", key: stepKey(step) }));

/** Taking an app out, together with the steps that would fail without it. */
function dropApp({ providers, steps }: Context, id: string): FixAction[] {
  const orphans = steps.filter((step) => {
    const needed = requirementsOf(step);
    return needed.includes(id) && !needed.some((app) => app !== id && providers.has(app));
  });
  return [...(providers.get(id) ?? []).map((provider) => provider.remove), ...dropSteps(orphans)];
}

/** Ways out for steps whose app is not there. Adding it comes first, unless that cannot work. */
function repairSteps(context: Context, steps: readonly Step[], app: string, needsSystem: boolean): Fix[] {
  const { distro, apps, profile } = context;
  const { preferences } = profile;
  const drop: Fix = { label: steps.length === 1 ? "Drop the step" : "Drop the steps", actions: dropSteps(steps) };
  const definition = getApp(app);
  const automatic = resolveApp({ id: app }, distro, preferences).resolution?.source;
  const source =
    needsSystem && !onSystem(automatic) && definition
      ? sourcesFor(definition, distro).find((entry) => onSystem(entry.type) && !entry.caveat && preferences.sources.includes(entry.type))?.type
      : automatic;
  if (!source || clashes(context, app)) return [drop];
  const label = apps.get(app)?.resolution ? { label: `Use ${sourcePlace(source, distro)}` } : { label: `Add ${nameOf(app)}`, app };
  return [{ ...label, actions: [{ type: "set-source", id: app, source: source === automatic ? null : source }] }, drop];
}

/** Two apps whose packages refuse each other, or that fight over one job. */
const conflicts: Rule = (context) =>
  CONFLICTS.flatMap(({ a, b, distros, title, why, mild }) => {
    // A sandboxed copy does not clash with the package.
    const first = context.providers.get(a);
    const second = context.providers.get(b);
    if (!distros.includes(context.distro) || !first || !second) return [];
    return {
      id: `conflict:${a}:${b}`,
      kind: mild ? "improve" : "conflict",
      title: title ?? `${nameOf(a)} and ${nameOf(b)} do not go together`,
      why,
      items: [...first, ...second].map((provider) => provider.key),
      // Both work, so taking one out would be no improvement.
      fixes: mild
        ? []
        : [
            { label: `Keep ${nameOf(a)}`, app: a, actions: dropApp(context, b) },
            { label: `Keep ${nameOf(b)}`, app: b, actions: dropApp(context, a) },
          ],
    };
  });

const refusedBy = (app: string, distro: DistroId) => PREINSTALLED.some((entry) => entry.app === app && entry.distros.includes(distro));

/** Apps that the desktops of this distro leave no room for. */
const preinstalled: Rule = (context) =>
  PREINSTALLED.flatMap(({ app, distros, title, why }) => {
    const mine = context.providers.get(app);
    if (!distros.includes(context.distro) || !mine) return [];
    return {
      id: `preinstalled:${app}`,
      kind: "conflict",
      title,
      why,
      maybe: true,
      items: mine.map((provider) => provider.key),
      fixes: [{ label: `Leave ${nameOf(app)} out`, app, actions: dropApp(context, app) }],
    };
  });

/** A package typed by hand that the catalog knows: it gets a source per distro that way. */
const knownCustom: Rule = (context) =>
  context.profile.custom.flatMap((custom) => {
    const { profile, distro, apps } = context;
    const known = recognize(custom, distro);
    if (!known) return [];
    const { app, source, problem } = known;
    const name = nameOf(app);
    const replace: FixAction = { type: "replace-custom", manager: custom.manager, name: custom.name, id: app };
    const insight = { id: `known:${customKey(custom)}`, kind: "improve" as const };
    const present = apps.get(app)?.resolution;
    // A copy from a sandbox does not stand in for the package: a step may need its service.
    if (present && (onSystem(present.source) || !onSystem(source?.type))) {
      return {
        ...insight,
        title: `${custom.name} is in your setup twice`,
        why: `This package already comes with ${name}`,
        items: [customKey(custom), `app:${app}`],
        fixes: [{ label: "Remove the duplicate", actions: [replace] }],
      };
    }
    const automatic = resolveApp({ id: app }, distro, profile.preferences).resolution?.source;
    if (!source && (!automatic || clashes(context, app))) return [];
    // Changing how something is written should not change where it comes from.
    const keep = source && source.type !== automatic && !(source.caveat && automatic) ? source.type : null;
    return {
      ...insight,
      title: `${custom.name} is ${name} in the catalog`,
      why: problem ?? "As a catalog app it also works on other distros, where the package may have another name",
      items: [customKey(custom)],
      fixes: [{ label: `Use ${name}`, app, actions: [replace, { type: "set-source", id: app, source: keep }] }],
    };
  });

/** Packages that came along from another distro. Nobody checked their names on this one, so it takes a click. */
const foreignNames: Rule = ({ profile, distro }) => {
  const { manager: here } = DISTROS[distro];
  const foreign = profile.custom.flatMap((custom) => {
    const manager = NATIVE_MANAGERS.find((entry) => entry === custom.manager && entry !== here);
    // What the catalog knows has advice of its own, or does not exist here.
    return manager && !recognize(custom, distro) ? [{ manager, name: custom.name }] : [];
  });
  const [first] = foreign;
  if (!first) return [];
  const single = foreign.length === 1;
  return [
    {
      id: "foreign-names",
      kind: "improve",
      title: single ? `${first.name} was added for another distro` : `${foreign.length} packages were added for another distro`,
      why: describeSameNames(foreign.map(({ manager }) => manager), distro),
      items: foreign.map(customKey),
      fixes: [{ label: `Try the same ${single ? "name" : "names"} with ${here}`, actions: foreign.map((custom) => ({ type: "move-custom" as const, ...custom, to: here })) }],
    },
  ];
};

interface CatalogPackage {
  app: string;
  /** How this distro installs exactly this package. */
  source: AppSource;
}
interface Recognized extends Partial<CatalogPackage> {
  app: string;
  /** Why the package cannot be installed as it was typed. */
  problem?: string;
}

/** The catalog app behind a custom package. */
function recognize(custom: CustomPackage, distro: DistroId): Recognized | undefined {
  const { manager, name } = custom;
  const pool = manager === "flatpak" || manager === "snap" || manager === "aur" ? manager : "native";
  const here = manager === "native" || resolveCustom(custom, distro).resolution !== null;
  if (here) {
    const found = catalogByPackage(distro).get(`${pool}:${name}`);
    if (found?.source.type === "vendor") return { ...found, problem: "This package is in the vendor repository, which only the catalog app sets up" };
    if (found || pool !== "native") return found;
    const inAur = catalogByPackage(distro).get(`aur:${name}`);
    return inAur && { app: inAur.app, problem: "This package is in the AUR, not in the distro repositories" };
  }
  const { reason } = resolveCustom(custom, distro);
  const origins = DISTRO_IDS.filter((id) => resolveCustom(custom, id).resolution);
  const found = origins.map((id) => catalogByPackage(id).get(`${pool}:${name}`)).find(Boolean);
  return found && { app: found.app, problem: `${reason.text}. As ${nameOf(found.app)} it can be installed` };
}

const packageIndexes = new Map<DistroId, ReadonlyMap<string, CatalogPackage>>();
function catalogByPackage(distro: DistroId): ReadonlyMap<string, CatalogPackage> {
  const known = packageIndexes.get(distro);
  if (known) return known;
  const index = new Map<string, CatalogPackage>();
  for (const app of CATALOG) {
    for (const source of sourcesFor(app, distro)) {
      const key = `${source.type === "vendor" ? "native" : source.type}:${source.packages[0]}`;
      if (source.type !== "script" && !index.has(key)) index.set(key, { app: app.id, source });
    }
  }
  packageIndexes.set(distro, index);
  return index;
}

/** A pin that is worse than what the resolver would pick, with the reason. */
const weakPins: Rule = (context) =>
  [...context.apps.values()].flatMap((item) => {
    const app = getApp(item.id);
    if (item.reason.code !== "override" || !app) return [];
    const { profile, plan, distro } = context;
    const find = (type: SourceType | undefined) => sourcesFor(app, distro).find((source) => source.type === type);
    const pinned = find(item.resolution?.source);
    const automatic = find(resolveApp({ id: item.id }, distro, profile.preferences).resolution?.source);
    if (!pinned || !automatic || automatic.caveat || automatic.type === pinned.type) return [];
    if (onSystem(automatic.type) && !onSystem(pinned.type) && clashes(context, item.id)) return [];
    const insight = {
      kind: "improve" as const,
      items: [item.key],
      fixes: [{ label: `Use ${sourcePlace(automatic.type, distro)}`, actions: [{ type: "set-source" as const, id: item.id, source: null }] }],
    };
    if (pinned.caveat) return { ...insight, id: `caveat:${item.id}`, title: `${item.name} works better from ${sourcePlace(automatic.type, distro)}`, why: pinned.caveat };
    if (pinned.type === "snap" && plan.counts.snap === 1 && (automatic.type === "native" || automatic.type === "flatpak")) {
      return {
        ...insight,
        id: `snap:${item.id}`,
        title: `snapd is set up only for ${item.name}`,
        why: `${hasItToo(automatic.type, distro)}, and that saves a background service and a second update system`,
      };
    }
    return [];
  });

/** A whole package system for a single app that something already in use also offers. */
const loneSource: Rule = (context) => {
  const { plan, distro, apps, profile } = context;
  // An order somebody changed was a decision, and so were pins; weakPins covers the ones worth questioning.
  if (profile.preferences.sources.join() !== SOURCE_TYPES.join()) return [];
  const systems: SourceType[] = ["flatpak", "snap", "aur"];
  return systems.flatMap((type) => {
    if (plan.counts[type] !== 1) return [];
    const item = [...apps.values()].find((entry) => entry.resolution?.source === type);
    // So was going around a drawback of the usual source, such as a package that only installs a snap.
    if (!item || item.reason.code === "override" || item.reason.code === "avoids-caveat") return [];
    const app = getApp(item.id);
    // Snaps come after Flathub in the usual order for a reason: they keep a service of their own running.
    const other = app && sourcesFor(app, distro).find((source) => source.type !== type && !source.caveat && source.type !== "script" && source.type !== "snap" && plan.counts[source.type] > 0);
    if (!other || (onSystem(other.type) && !onSystem(type) && clashes(context, item.id))) return [];
    return {
      id: `lone:${type}:${item.id}`,
      kind: "improve" as const,
      title: `${capitalize(sourcePlace(type, distro))} is set up only for ${item.name}`,
      why: `${hasItToo(other.type, distro)}, and your setup uses ${other.type === "native" ? "them" : "it"} anyway`,
      items: [item.key],
      fixes: [{ label: `Use ${sourcePlace(other.type, distro)}`, actions: [{ type: "set-source" as const, id: item.id, source: other.type }] }],
    };
  });
};

const putSteps = (...steps: readonly (Step | null)[]): FixAction[] => steps.flatMap((step) => (step ? [{ type: "put-step" as const, step }] : []));

/** Docker without its service is a package that does nothing. */
const idleServices: Rule = ({ apps, steps, distro }) => {
  const installed = [...apps.values()].flatMap((item) => {
    const service = serviceOf(item.id);
    const source = item.resolution?.source;
    if (!service || (source !== "native" && source !== "vendor") || !service.units[distro] || refusedBy(item.id, distro)) return [];
    const serviceStep: Step = { type: "service", name: service.id, ...(service.scope === "user" ? { user: true } : {}) };
    const runs = service.automatic.includes(distro) || steps.some((step) => step.type === "service" && findService(step.name) === service) || resolveStep(serviceStep, distro).status !== "ready";
    const groupStep: Step | null = service.group && !steps.some((step) => step.type === "group" && step.name === service.group) ? { type: "group", name: service.group } : null;
    const [risk] = groupStep ? resolveStep(groupStep, distro).notices : [];
    return { item, service, serviceStep, runs, groupStep, risk };
  });

  const joinable: Insight[] = installed.flatMap(({ item, service, runs, groupStep, risk }) =>
    runs && groupStep
      ? {
          id: `group:${item.id}`,
          kind: "finish",
          title: `${item.name} needs root until you join its group`,
          why: risk ?? `Members of the ${service.group} group can use it directly`,
          items: [item.key],
          fixes: [{ label: `Join ${service.group}`, actions: putSteps(groupStep) }],
        }
      : [],
  );

  const idle = installed.filter(({ runs }) => !runs);
  const [only] = idle;
  if (!only) return joinable;
  const place = DISTROS[distro].name;
  if (idle.length > 1) {
    // One card for all of them. Joining a group is a decision about each app, so it comes up later.
    return [
      {
        id: `service:${idle.map(({ item }) => item.id).join("+")}`,
        kind: "finish",
        title: `${idle.length} services are installed but not started`,
        why: `${place} leaves them off until you enable them: ${idle.map(({ item }) => item.name).join(", ")}`,
        items: idle.map(({ item }) => item.key),
        fixes: [
          { label: `Start all ${idle.length} at boot`, actions: putSteps(...idle.map(({ serviceStep }) => serviceStep)) },
          ...idle.map(({ item, serviceStep }) => ({ label: `Start ${item.name}`, app: item.id, actions: putSteps(serviceStep) })),
        ],
      },
      ...joinable,
    ];
  }
  const { item, serviceStep, groupStep, risk } = only;
  return [
    {
      id: `service:${item.id}`,
      kind: "finish",
      title: `${item.name} is installed but not started`,
      why: `${place} leaves its service off until you enable it${groupStep ? `, and only root can use it${risk ? `. ${risk}` : ""}` : ""}`,
      items: [item.key],
      fixes: [
        { label: groupStep ? "Start it and give me access" : "Start it at boot", actions: putSteps(groupStep, serviceStep) },
        ...(groupStep ? [{ label: "Only start it", actions: putSteps(serviceStep) }] : []),
      ],
    },
    ...joinable,
  ];
};

/** A shell that is installed but never opens, or one that opens but is not installed. */
const loginShell: Rule = (context) => {
  const { apps, providers, steps } = context;
  const step = steps.find((entry) => entry.type === "shell");
  if (step?.type === "shell") {
    const app = SHELL_APPS[step.shell];
    if (!app || apps.get(app)?.resolution || providers.has(app)) return [];
    return [
      {
        id: `shell-missing:${step.shell}`,
        kind: "conflict",
        title: `${step.shell} is your login shell, but nothing installs it`,
        why: "The step fails unless the machine already has it",
        items: ["shell"],
        fixes: repairSteps(context, [step], app, false),
      },
    ];
  }
  const installed = (Object.entries(SHELL_APPS) as [Shell, string][]).filter(([, app]) => apps.get(app)?.resolution?.source === "native");
  const [first] = installed;
  // With several shells there is no telling which one should open.
  if (!first || installed.length > 1) return [];
  const [shell, app] = first;
  return [
    {
      id: `shell:${shell}`,
      kind: "finish",
      title: `${nameOf(app)} is installed, but your terminal still opens the old shell`,
      why: "The login shell is a setting of your account, not of the package",
      items: [`app:${app}`],
      fixes: [{ label: `Make ${nameOf(app)} my login shell`, app, actions: [{ type: "put-step", step: { type: "shell", shell } }] }],
    },
  ];
};

/** Dotfiles for a tool that is not there. */
const dotfilesTools: Rule = (context) =>
  context.steps.flatMap((step) => {
    if (step.type !== "dotfiles" || step.method !== "chezmoi" || context.apps.get("chezmoi")?.resolution || context.providers.has("chezmoi")) return [];
    return {
      id: "dotfiles:chezmoi",
      kind: "conflict" as const,
      title: "Your dotfiles need chezmoi, but nothing installs it",
      why: "The step fails unless the machine already has it",
      items: [stepKey(step)],
      fixes: repairSteps(context, [step], "chezmoi", false),
    };
  });

/** Services and groups whose app is not there, or is in a sandbox and brings neither. */
const orphans: Rule = (context) => {
  const missing = new Map<string, Step[]>();
  for (const step of context.steps) {
    if (step.type !== "service" && step.type !== "group") continue;
    const needed = requirementsOf(step);
    // An installer of its own may well set up the service too.
    const covered = needed.some((app) => context.providers.has(app) || context.apps.get(app)?.resolution?.source === "script");
    if (needed[0] !== undefined && !covered) missing.set(needed[0], [...(missing.get(needed[0]) ?? []), step]);
  }
  return [...missing].map(([app, steps]) => {
    const present = context.apps.get(app)?.resolution;
    const starting = steps.some((step) => step.type === "service");
    return {
      id: `orphan:${app}`,
      kind: "conflict",
      title: present
        ? `${nameOf(app)} from ${sourcePlace(present.source, context.distro)} brings no ${starting ? "service to start" : "group to join"}`
        : `Nothing installs ${nameOf(app)}, but a step ${starting ? "starts it" : "adds you to its group"}`,
      why: present ? "Only the package for the whole system comes with one" : "The step fails unless the machine already has it",
      items: steps.map(stepKey),
      fixes: repairSteps(context, steps, app, true),
    };
  });
};

const RULES: readonly Rule[] = [conflicts, preinstalled, loginShell, dotfilesTools, orphans, knownCustom, foreignNames, weakPins, loneSource, idleServices];
const ORDER: Record<Insight["kind"], number> = { conflict: 0, improve: 1, finish: 2 };

/** What an experienced friend would point out before you run the script. Pure and deterministic. */
export function analyze(profile: Profile, plan: Plan): Insight[] {
  const apps = new Map(plan.items.filter((item) => item.kind === "app").map((item) => [item.id, item]));
  const providers = new Map<string, Provider[]>();
  const provide = (app: string, provider: Provider) => providers.set(app, [...(providers.get(app) ?? []), provider]);
  for (const { id, key, resolution } of apps.values()) if (onSystem(resolution?.source)) provide(id, { key, remove: { type: "remove-app", id } });
  for (const custom of profile.custom) {
    const known = recognize(custom, plan.distro);
    if (known && onSystem(known.source?.type)) provide(known.app, { key: customKey(custom), remove: { type: "remove-custom", manager: custom.manager, name: custom.name } });
  }
  const steps = plan.steps.filter((step) => step.status === "ready").map(({ step }) => step);
  const context: Context = { profile, plan, distro: plan.distro, apps, providers, steps };
  return RULES.flatMap((rule) => rule(context)).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
}

