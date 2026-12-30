import {
  addApp,
  addCustom,
  addStack,
  applyFix,
  cleanText,
  createProfile,
  customKey,
  DISTROS,
  effectiveApps,
  getApp,
  getStack,
  hasApp,
  isEmptySetup,
  parseProfile,
  previewStack,
  putStep,
  readDistroLink,
  readLink,
  removeApp,
  removeCustom,
  removeStack,
  removeStep,
  resolveStep,
  retarget,
  sameSetup,
  serializeProfile,
  setAppSource,
  sourceName,
  type CustomPackage,
  type DistroId,
  type Fix,
  type Preferences,
  type Profile,
  type ProfileIssue,
  type SourceType,
  type Step,
} from "@bootstack/core";

/**
 * The setup being edited in this browser. Every edit is one of the core's pure
 * functions; this file only adds history, storage and messages.
 */
const STORAGE_KEY = "bootstack:setup";
/** The own setup that an opened one took the place of, until somebody goes back to it. */
const REPLACED_KEY = "bootstack:replaced";
/** Of this tab only: a setup from a link that nobody has changed yet. The own one stays stored as it is. */
const VISITING_KEY = "bootstack:visiting";
/** Stored text that could not be read, so that nothing overwrites it. */
const UNREADABLE_KEY = "bootstack:unreadable";
const DISMISSED_KEY = "bootstack:dismissed";
const DEFAULT_NAME = "My setup";
const HISTORY_LIMIT = 200;

export interface SetupEvent {
  id: number;
  message: string;
  detail?: string;
  /** Small edits are only announced to screen readers; the page shows them anyway. */
  quiet: boolean;
  undoable: boolean;
}

/** A setup that could not be opened: the one of a link, or the one stored in this browser. */
export interface SetupProblem {
  from: "link" | "storage";
  errors: readonly ProfileIssue[];
  /** What was stored, to take it somewhere else. */
  text?: string;
}

export interface SetupState {
  profile: Profile;
  past: readonly Profile[];
  future: readonly Profile[];
  problem: SetupProblem | null;
  event: SetupEvent | null;
  /** False when the browser refuses to store the setup. */
  saved: boolean;
  /** Insights the user has waved away, for this setup. */
  dismissed: ReadonlySet<string>;
}

let state: SetupState | null = null;
let eventId = 0;
/** Consecutive edits with the same key, such as typing a name, are undone at once. */
let lastKey: string | null = null;
const listeners = new Set<() => void>();

export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function describeSetup(profile: Profile): string {
  const parts = [
    plural(effectiveApps(profile).length, "app"),
    ...(profile.custom.length > 0 ? [plural(profile.custom.length, "other package")] : []),
    ...(profile.steps.length > 0 ? [plural(profile.steps.length, "step")] : []),
  ];
  return `${parts.join(", ")} for ${DISTROS[profile.distro].name}`;
}

type Area = () => Storage;
/** Survives the browser. */
const browser: Area = () => localStorage;
/** Survives a reload of this tab, and nothing else sees it. */
const thisTab: Area = () => sessionStorage;

/** `null` removes the entry. */
function store(key: string, value: string | null, area: Area = browser): boolean {
  try {
    if (value === null) area().removeItem(key);
    else area().setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function read(key: string, area: Area = browser): string | null {
  try {
    return area().getItem(key);
  } catch {
    return null;
  }
}

const parsed = (text: string | null): Profile | null => {
  const result = text ? parseProfile(text) : null;
  return result?.ok ? result.profile : null;
};

/** The field may be empty while somebody types; what is stored has to open again. */
const textOf = (profile: Profile) => serializeProfile({ ...profile, name: profile.name.trim() || DEFAULT_NAME });

/** The last setup that came from a link, which redo can bring back. */
let linked: string | null = null;

/** Stores the setup being edited. One that came from a link becomes the own one with the first change. */
function keep(profile: Profile): boolean {
  const text = textOf(profile);
  if (isVisiting() || text === linked) {
    store(VISITING_KEY, null, thisTab);
    const own = read(STORAGE_KEY);
    if (own !== null && own !== text) store(REPLACED_KEY, own);
  }
  if (text === read(REPLACED_KEY)) store(REPLACED_KEY, null);
  return store(STORAGE_KEY, text);
}

const isVisiting = () => read(VISITING_KEY, thisTab) !== null;

/** Looking at the setup of a link leaves alone what was hidden in the own one. */
function keepDismissed(ids: ReadonlySet<string>): void {
  if (!isVisiting()) store(DISMISSED_KEY, ids.size > 0 ? JSON.stringify([...ids]) : null);
}

function restoreDismissed(): ReadonlySet<string> {
  try {
    const value: unknown = JSON.parse(read(DISMISSED_KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** Some browsers name the distro in the user agent, which saves the visitor one choice. */
function guessDistro(): DistroId {
  const agent = navigator.userAgent.toLowerCase();
  if (agent.includes("fedora")) return "fedora";
  if (agent.includes("suse")) return "opensuse";
  if (agent.includes("debian")) return "debian";
  return "ubuntu";
}

function publish(next: Partial<SetupState>): void {
  if (!state) return;
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

/** Publishes an edit and stores it. */
function set(next: Partial<SetupState>): void {
  if (!state) return;
  const changed = next.profile !== undefined && next.profile !== state.profile;
  publish(changed && next.profile ? { ...next, saved: keep(next.profile) } : next);
  if (changed || next.dismissed) keepDismissed(state.dismissed);
}

type Message = Partial<Omit<SetupEvent, "id">> & { message: string };
const event = (message: Message): SetupEvent => ({ id: ++eventId, quiet: false, undoable: false, ...message });

/** A link that only names a distro takes the setup that is there to it. */
function startOn(distro: DistroId, { profile, past }: Pick<SetupState, "profile" | "past">): Partial<SetupState> {
  window.history.replaceState(null, "", window.location.pathname);
  const next = retarget(profile, distro);
  if (next === profile) return {};
  lastKey = null;
  const started = !isEmptySetup(profile);
  return {
    profile: next,
    past: started ? [...past.slice(1 - HISTORY_LIMIT), profile] : past,
    future: [],
    saved: keep(next),
    ...(started ? { event: event({ message: `Now for ${DISTROS[distro].name}`, undoable: true }) } : {}),
  };
}

/**
 * Opens the setup in the address bar, if there is one, and cleans the address.
 * Looking at a link costs nobody their own setup: it stays stored until the
 * opened one is changed.
 */
function openLink(current: Pick<SetupState, "profile" | "past">): Partial<SetupState> {
  const distro = readDistroLink(window.location.href);
  if (distro) return startOn(distro, current);
  const result = readLink(window.location.href, current.profile.distro);
  if (!result) return {};
  window.history.replaceState(null, "", window.location.pathname);
  if (!result.ok) return { problem: { from: "link", errors: result.errors } };
  const { profile, warnings } = result;
  const replaced = !isEmptySetup(current.profile) && !sameSetup(current.profile, profile);
  const own = parsed(read(STORAGE_KEY));
  const visiting = own !== null && !isEmptySetup(own) && !sameSetup(own, profile);
  linked = textOf(profile);
  const saved = visiting ? store(VISITING_KEY, linked, thisTab) : keep(profile);
  lastKey = null;
  keepDismissed(new Set());
  return {
    dismissed: new Set(),
    profile,
    past: replaced ? [...current.past, current.profile] : current.past,
    future: [],
    saved,
    problem: null,
    event: event({
      message: `Opened "${profile.name}"`,
      detail: [describeSetup(profile), ...warnings.map((issue) => issue.message), ...(visiting ? [`"${own.name}" stays saved until you change this one`] : [])].join(". "),
      undoable: replaced,
    }),
  };
}

/**
 * Opens whatever the address asks for, now and whenever its fragment changes:
 * pasting a link into the same tab does not load the page again. Returns a
 * function that stops looking.
 */
export function watchAddress(onImport: () => void): () => void {
  const look = () => {
    if (window.location.hash === "#import") {
      window.history.replaceState(null, "", window.location.pathname);
      onImport();
    } else {
      const opened = openLink(getSnapshot());
      if (Object.keys(opened).length > 0) publish(opened);
    }
  };
  look();
  window.addEventListener("hashchange", look);
  return () => window.removeEventListener("hashchange", look);
}

/** Takes over what another tab stores, so that two of them never overwrite each other. */
export function watchOtherTabs(): () => void {
  const adopt = ({ key, oldValue, newValue }: StorageEvent) => {
    const other = key === STORAGE_KEY ? parsed(newValue) : null;
    if (!other || !state) return;
    // Somebody looking at a link goes on with that; only the setup behind it is a newer one.
    if (isVisiting()) return publish({ past: state.past.map((profile) => (textOf(profile) === oldValue ? other : profile)) });
    if (sameSetup(other, state.profile)) return;
    lastKey = null;
    publish({ profile: other, past: [...state.past.slice(1 - HISTORY_LIMIT), state.profile], future: [], event: event({ message: "Updated from another tab", detail: describeSetup(other), quiet: true }) });
  };
  window.addEventListener("storage", adopt);
  return () => window.removeEventListener("storage", adopt);
}

function start(): SetupState {
  const text = read(STORAGE_KEY);
  const stored = text === null ? null : parseProfile(text);
  const own = stored?.ok ? stored.profile : null;
  let problem: SetupProblem | null = null;
  if (text !== null && stored?.ok === false) {
    store(UNREADABLE_KEY, text);
    problem = { from: "storage", errors: stored.errors, text };
  }
  const visited = parsed(read(VISITING_KEY, thisTab));
  const replaced = parsed(read(REPLACED_KEY));
  const profile = visited ?? own ?? createProfile({ distro: guessDistro() });
  // What a link took the place of can be brought back after a reload too.
  const past = visited ? (own ? [own] : []) : replaced ? [replaced] : [];
  return {
    profile,
    past,
    future: [],
    problem,
    event: null,
    saved: true,
    dismissed: visited ? new Set() : restoreDismissed(),
    // Already here when the page loads with a link, so that no other setup shows first.
    ...openLink({ profile, past }),
  };
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSnapshot(): SetupState {
  return (state ??= start());
}

/** On the server there is no setup yet: the page renders its loading state. */
export function getServerSnapshot(): null {
  return null;
}

function edit(change: (profile: Profile) => Profile, message?: Message | ((next: Profile) => Message), key: string | null = null): void {
  const { profile, past } = getSnapshot();
  const next = change(profile);
  if (next === profile) return;
  const merged = key !== null && key === lastKey;
  lastKey = key;
  set({
    profile: next,
    past: merged ? past : [...past.slice(1 - HISTORY_LIMIT), profile],
    future: [],
    ...(message ? { event: event({ quiet: true, ...(typeof message === "function" ? message(next) : message) }) } : {}),
  });
}

const appName = (id: string) => getApp(id)?.name ?? id;

export const setup = {
  toggleApp(id: string) {
    edit(
      (profile) => (hasApp(profile, id) ? removeApp(profile, id) : addApp(profile, id)),
      (next) => ({ message: `${hasApp(next, id) ? "Added" : "Removed"} ${appName(id)}` }),
    );
  },

  removeApp(id: string) {
    edit((profile) => removeApp(profile, id), { message: `Removed ${appName(id)}` });
  },

  /** Pins an app to a source, adding the app if needed. `null` goes back to the automatic choice. */
  setSource(id: string, source: SourceType | null) {
    edit(
      (profile) => setAppSource(profile, id, source),
      (next) => ({ message: `${appName(id)}: ${source ? sourceName(source, next.distro) : "automatic source"}` }),
    );
  },

  toggleStack(id: string) {
    const stack = getStack(id);
    if (!stack) return;
    const { profile } = getSnapshot();
    if (profile.stacks.includes(id)) {
      const before = effectiveApps(profile).length;
      edit(
        (current) => removeStack(current, id),
        (next) => ({ message: `Took out ${stack.name}`, detail: `${plural(before - effectiveApps(next).length, "app")} left with it`, quiet: false, undoable: true }),
      );
      return;
    }
    const { added, shared } = previewStack(profile, id);
    const detail = shared.length > 0 ? `${plural(added.length, "new app")}, ${shared.length} you already had` : plural(added.length, "app");
    edit((current) => addStack(current, id), { message: `Added ${stack.name}`, detail, quiet: false, undoable: true });
  },

  addCustom(item: CustomPackage) {
    edit((profile) => addCustom(profile, item), { message: `Added ${item.name}` });
  },

  removeCustom(item: Pick<CustomPackage, "manager" | "name">) {
    edit((profile) => removeCustom(profile, item), { message: `Removed ${item.name}` });
  },

  removeCustomByKey(key: string) {
    const item = getSnapshot().profile.custom.find((entry) => customKey(entry) === key);
    if (item) setup.removeCustom(item);
  },

  /** `replaces` is the key of the step being edited, which may change its identity. */
  putStep(step: Step, replaces?: string) {
    edit(
      (profile) => putStep(profile, step, replaces),
      (next) => ({ message: `Step saved: ${resolveStep(step, next.distro).title}` }),
    );
  },

  removeStep(key: string) {
    edit((profile) => removeStep(profile, key), { message: "Step removed" });
  },

  setDistro(distro: DistroId) {
    edit((profile) => retarget(profile, distro), { message: `Now for ${DISTROS[distro].name}` });
  },

  setPreferences(preferences: Preferences) {
    edit((profile) => ({ ...profile, preferences }), { message: "Source order saved" });
  },

  rename(name: string) {
    const clean = cleanText(name);
    edit((profile) => (clean === profile.name ? profile : { ...profile, name: clean }), undefined, "name");
  },

  applyFix(fix: Fix) {
    edit((profile) => applyFix(profile, fix), { message: fix.label, quiet: false, undoable: true });
  },

  dismiss(insight: string) {
    set({ dismissed: new Set([...getSnapshot().dismissed, insight]), event: event({ message: "Hidden. The end of the list brings it back", quiet: true }) });
  },

  restoreDismissed() {
    set({ dismissed: new Set(), event: event({ message: "Showing all advice", quiet: true }) });
  },

  replace(profile: Profile, message: string, detail: string = describeSetup(profile)) {
    const undoable = !isEmptySetup(getSnapshot().profile);
    edit(() => profile, { message, detail, quiet: false, undoable });
    set({ dismissed: new Set(), problem: null });
  },

  clear() {
    edit((profile) => ({ ...createProfile({ distro: profile.distro }), preferences: profile.preferences }), {
      message: "Setup cleared",
      quiet: false,
      undoable: true,
    });
    set({ dismissed: new Set() });
  },

  undo() {
    const { past, future, profile } = getSnapshot();
    const previous = past.at(-1);
    if (!previous) return;
    lastKey = null;
    set({ profile: previous, past: past.slice(0, -1), future: [profile, ...future], event: event({ message: "Change undone", detail: describeSetup(previous) }) });
  },

  redo() {
    const { past, future, profile } = getSnapshot();
    const [next, ...rest] = future;
    if (!next) return;
    lastKey = null;
    set({ profile: next, past: [...past, profile], future: rest, event: event({ message: "Change repeated", detail: describeSetup(next) }) });
  },

  dismissProblem() {
    if (getSnapshot().problem?.from === "storage") store(UNREADABLE_KEY, null);
    set({ problem: null });
  },
};
