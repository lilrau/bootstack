import { z } from "zod";
import { getApp, SOURCE_TYPES } from "./catalog";
import { DISTRO_IDS } from "./distros";
import { findService } from "./services";
import { getStack } from "./stacks";

export const PROFILE_VERSION = 1;
export const PROFILE_SCHEMA_URL = "https://bootstack.vercel.app/schema/profile.v1.json";

export const LIMITS = {
  apps: 500,
  custom: 2000,
  name: 80,
  description: 400,
  packageName: 128,
  stacks: 32,
  steps: 100,
  command: 1000,
  /** Setups one setup may name under "extends". */
  extends: 16,
  /** How many setups may build on each other in a row, and how many may go into one altogether. */
  depth: 8,
  bases: 32,
  /** Upper bound for a profile file or a decompressed share link. Above the largest valid profile, so a saved setup always opens again. */
  bytes: 2 * 1024 * 1024,
} as const;

export const CUSTOM_MANAGERS = [
  "native",
  "apt",
  "pacman",
  "dnf",
  "zypper",
  "apk",
  "flatpak",
  "aur",
  "snap",
] as const;
export type CustomManager = (typeof CUSTOM_MANAGERS)[number];

export const AUR_HELPERS = ["auto", "yay", "paru"] as const;
export type AurHelper = (typeof AUR_HELPERS)[number];

/**
 * Package names end up as arguments of a root shell command, so the accepted
 * alphabet is deliberately small. A leading dash would be read as an option and
 * a trailing one means "remove" to apt.
 */
const PACKAGE_NAME = /^[A-Za-z0-9@_](?:[A-Za-z0-9@._+:-]*[A-Za-z0-9_+])?$/;
const FLATPAK_ID = /^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+){2,}$/;

export function customPackageError(manager: CustomManager, name: string): string | null {
  if (name.length === 0) return "Enter a package name";
  if (name.length > LIMITS.packageName) return `Package names can have at most ${LIMITS.packageName} characters`;
  if (manager === "flatpak") {
    return FLATPAK_ID.test(name) ? null : "Flatpak needs the full app ID, like org.videolan.VLC";
  }
  return PACKAGE_NAME.test(name)
    ? null
    : "Use only letters, numbers and . _ + : @ - in a package name, without spaces or a dash at either end";
}

export const SHELLS = ["bash", "zsh", "fish", "nu"] as const;
export type Shell = (typeof SHELLS)[number];

/**
 * How a dotfiles repository is put in place: `stow` links its folders into the
 * home directory, `chezmoi` applies it, `bare` checks it out over the home
 * directory and `clone` only downloads it.
 */
export const DOTFILES_METHODS = ["stow", "chezmoi", "bare", "clone"] as const;
export type DotfilesMethod = (typeof DOTFILES_METHODS)[number];
export const DEFAULT_DOTFILES_DIRECTORY = "~/.dotfiles";

/** Control characters, line separators and the marks that reorder text, which can make a command look like another one. */
const HIDDEN = "\\p{Cc}\\u2028-\\u202e\\u2066-\\u2069";
const HIDDEN_CHARACTERS = new RegExp(`[${HIDDEN}]`, "u");
const HIDDEN_RUNS = new RegExp(`[${HIDDEN}]+`, "gu");

/** Text that is safe to show and to use as a name: a terminal would obey some of the characters this takes out. */
export function cleanText(text: string): string {
  return text.replace(HIDDEN_RUNS, " ");
}
/*
 * JSON Schema knows nothing of refinements, so an editor would accept what
 * BootStack refuses. `.meta` tells it as much as its own vocabulary can say.
 */
const visible = (blank: boolean) => ({ pattern: `^${blank ? "" : "(?=.*\\S)"}[^\\u0000-\\u001f\\u007f-\\u009f\\u2028-\\u202e\\u2066-\\u2069]*$` });
const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Must have at most ${max} characters`)
    .refine((value) => !HIDDEN_CHARACTERS.test(value), "Must be a single line without control characters");
const when = (field: string, value: string) => ({ properties: { [field]: { const: value } }, required: [field] });

const oneOf = (values: readonly string[]) => ({ error: `Must be one of: ${values.join(", ")}` });

const sourceSchema = z.enum(SOURCE_TYPES, oneOf(SOURCE_TYPES));

const appSelectionSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "Must be a catalog ID such as \"vscode\""),
  source: sourceSchema.optional().describe("Install from this source instead of the automatic choice"),
});

const customPackageSchema = z
  .strictObject({
    manager: z.enum(CUSTOM_MANAGERS, oneOf(CUSTOM_MANAGERS)).describe("\"native\" uses the target distro's own package manager"),
    name: z.string().min(1).max(LIMITS.packageName),
    classic: z.boolean().optional().describe("Snap only: install with classic confinement"),
  })
  .superRefine((value, context) => {
    const message = customPackageError(value.manager, value.name);
    if (message) context.addIssue({ code: "custom", path: ["name"], message });
    if (value.classic !== undefined && value.manager !== "snap") {
      context.addIssue({ code: "custom", path: ["classic"], message: "Only snap packages can be classic" });
    }
  })
  .meta({
    allOf: [
      { if: when("manager", "flatpak"), then: { properties: { name: { pattern: FLATPAK_ID.source } } }, else: { properties: { name: { pattern: PACKAGE_NAME.source } } } },
      { if: when("manager", "snap"), else: { properties: { classic: false } } },
    ],
  });

const catalogId = (example: string) => z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, `Must be an ID such as "${example}"`);

/** The address ends up in the script and in shared links, so it may not carry a password. */
const repositorySchema = z
  .string()
  .trim()
  .max(300)
  .superRefine((value, context) => {
    // Neither the user nor the host may start with a dash: git and ssh would read it as an option.
    const web = /^(?:https|ssh):\/\/(?:((?!-)[^/]*)@)?[A-Za-z0-9][A-Za-z0-9.-]*(?::\d+)?\/[A-Za-z0-9._~/-]+$/.exec(value);
    if (web?.[1] !== undefined && (value.startsWith("https") || !/^[A-Za-z0-9_.-]+$/.test(web[1]))) {
      context.addIssue({ code: "custom", message: "Leave passwords and tokens out of the address. Setups are easy to share by accident" });
    } else if (!web && !/^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9._~/-]+$/.test(value)) {
      context.addIssue({ code: "custom", message: "Must be a Git address, like https://github.com/you/dotfiles or git@github.com:you/dotfiles.git" });
    }
  })
  .meta({ pattern: "^\\s*(?:(?:https://|ssh://(?:[A-Za-z0-9_.][A-Za-z0-9_.-]*@)?)[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]+)?/|[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*:)[A-Za-z0-9._~/-]+\\s*$" });

const homePathSchema = z
  .string()
  .max(200)
  .regex(/^~\/(?!(?:.*\/)?\.\.?(?:\/|$))[A-Za-z0-9._][A-Za-z0-9._/-]*$/, "Must be a folder inside your home, like ~/.dotfiles");

const serviceStepSchema = z.strictObject({
  type: z.literal("service"),
  name: z
    .string()
    .regex(/^[A-Za-z0-9_][A-Za-z0-9@_.:-]{0,127}$/, "Must be a service name, like docker or syncthing")
    .describe("Known names, such as \"ssh\", become the right unit on each distro. Anything else is used as written"),
  user: z.boolean().optional().describe("Run it for your user instead of the whole system"),
});
const groupStepSchema = z.strictObject({
  type: z.literal("group"),
  name: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/, "Must be a group name, like docker"),
});
const shellStepSchema = z.strictObject({ type: z.literal("shell"), shell: z.enum(SHELLS, oneOf(SHELLS)) });
const dotfilesStepSchema = z
  .strictObject({
    type: z.literal("dotfiles"),
    repo: repositorySchema,
    method: z.enum(DOTFILES_METHODS, oneOf(DOTFILES_METHODS)).default("stow"),
    branch: z.string().max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, "Must be a branch name").optional(),
    directory: homePathSchema.optional().describe(`Where to keep the repository. Default: ${DEFAULT_DOTFILES_DIRECTORY}`),
    packages: z
      .array(z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/, "Must be the name of a folder in the repository"))
      .max(100)
      .optional()
      .describe("Stow only: folders to link. Default: all of them"),
  })
  .superRefine((value, context) => {
    if (value.packages && value.method !== "stow") {
      context.addIssue({ code: "custom", path: ["packages"], message: "Only stow links single folders" });
    }
    if (value.directory && value.method === "chezmoi") {
      context.addIssue({ code: "custom", path: ["directory"], message: "chezmoi chooses its own folder" });
    }
  })
  .meta({
    allOf: [
      { if: { properties: { method: { enum: DOTFILES_METHODS.filter((method) => method !== "stow") } }, required: ["method"] }, then: { properties: { packages: false } } },
      { if: when("method", "chezmoi"), then: { properties: { directory: false } } },
    ],
  });
const commandStepSchema = z.strictObject({
  type: z.literal("command"),
  run: singleLine(LIMITS.command).min(1, "Enter a command").meta(visible(false)).describe("Runs with sh. Never accepted from links, only from files"),
  name: singleLine(LIMITS.name).min(1, "Must not be empty").meta(visible(false)).optional().describe("What it does, shown instead of the command"),
  unless: singleLine(LIMITS.command).min(1, "Must not be empty").meta(visible(false)).optional().describe("Skip the command when this one succeeds"),
  root: z.boolean().optional().describe("Run it as root"),
});

const stepSchema = z.discriminatedUnion(
  "type",
  [groupStepSchema, serviceStepSchema, shellStepSchema, dotfilesStepSchema, commandStepSchema],
  { error: "The step type must be one of: group, service, shell, dotfiles, command" },
);
export type Step = z.output<typeof stepSchema>;
export type StepInput = z.input<typeof stepSchema>;
export type StepType = Step["type"];
/** Also the order in which steps run: a service may need a group, and commands may need everything. */
export const STEP_TYPES = ["group", "service", "shell", "dotfiles", "command"] as const satisfies readonly StepType[];

/** Identifies a step within a setup. Two steps with the same key do the same thing. */
export function stepKey(step: Step): string {
  switch (step.type) {
    case "group":
      return `group:${step.name}`;
    case "service": {
      const known = findService(step.name);
      return `service:${(step.user ?? known?.scope === "user") ? "user:" : ""}${known?.id ?? step.name}`;
    }
    case "shell":
      return "shell";
    case "dotfiles":
      return `dotfiles:${step.method === "chezmoi" ? "chezmoi" : (step.directory ?? DEFAULT_DOTFILES_DIRECTORY)}`;
    case "command":
      return `command:${step.root ? "root:" : ""}${step.run}`;
  }
}

const TYPE_NAMES: Partial<Record<string, string>> = { string: "text", array: "a list", object: "an object", boolean: "true or false" };

/** Zod words its own messages for programmers. Messages written in the schema win over these. */
const plainMessage: z.core.$ZodErrorMap = (issue) => {
  switch (issue.code) {
    case "invalid_type":
      return issue.input === undefined ? "This field is missing" : `Must be ${TYPE_NAMES[issue.expected] ?? issue.expected}`;
    case "invalid_value":
      return `Must be ${issue.values.map(String).join(" or ")}`;
    case "invalid_format":
      return issue.format === "datetime" ? "Must be a date and time, like 2026-01-31T12:00:00Z" : undefined;
    case "too_big":
      return `Must have at most ${issue.maximum} ${issue.origin === "array" ? "entries" : "characters"}`;
    case "unrecognized_keys":
      return `Unknown ${issue.keys.length === 1 ? "field" : "fields"} ${issue.keys.map((key) => `"${key}"`).join(", ")}`;
    default:
      return undefined;
  }
};
/** Messages quote the setup, which may come from a stranger. */
const quotable = (message: string) => {
  const text = cleanText(message);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
};
const toIssues = (error: z.ZodError): ProfileIssue[] => error.issues.map((issue) => ({ path: formatPath(issue.path), message: quotable(issue.message) }));

/** Problems with one step, for forms that build it field by field. */
export function parseStep(value: unknown): { ok: true; step: Step } | { ok: false; errors: ProfileIssue[] } {
  const result = stepSchema.safeParse(value, { error: plainMessage });
  return result.success ? { ok: true, step: result.data } : { ok: false, errors: toIssues(result.error) };
}

const UNIQUE = { uniqueItems: true };
function reportDuplicates<T>(items: T[], key: (item: T) => string, label: string, context: z.RefinementCtx) {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const value = key(item);
    if (seen.has(value)) context.addIssue({ code: "custom", path: [index], message: `Duplicate ${label} "${value}"` });
    seen.add(value);
  });
}

const preferencesSchema = z.strictObject({
  sources: z
    .array(sourceSchema)
    .min(1, "Allow at least one source")
    .superRefine((items, context) => reportDuplicates(items, (item) => item, "source", context))
    .meta(UNIQUE)
    .default([...SOURCE_TYPES])
    .describe("Allowed sources, most preferred first. Sources left out are never picked automatically"),
  aurHelper: z.enum(AUR_HELPERS, oneOf(AUR_HELPERS)).default("auto").describe("AUR helper to use, or to build when none is installed"),
});

export const profileSchema = z.strictObject({
  $schema: z.string().optional(),
  version: z.literal(PROFILE_VERSION),
  name: singleLine(LIMITS.name).min(1, "Give the profile a name").meta(visible(false)).default("My setup"),
  description: singleLine(LIMITS.description).meta(visible(true)).optional(),
  createdAt: z.iso.datetime({ offset: true }).optional(),
  distro: z.enum(DISTRO_IDS, oneOf(DISTRO_IDS)).describe("Target distro. Derivatives use their parent, e.g. Linux Mint is \"ubuntu\""),
  preferences: preferencesSchema.default({ sources: [...SOURCE_TYPES], aurHelper: "auto" }),
  stacks: z
    .array(catalogId("full-stack"))
    .max(LIMITS.stacks)
    .superRefine((items, context) => reportDuplicates(items, (item) => item, "stack", context))
    .meta(UNIQUE)
    .default([])
    .describe("Ready-made groups of apps this setup builds on. Apps in several stacks are installed once"),
  exclude: z
    .array(z.string().max(LIMITS.packageName).regex(PACKAGE_NAME, "Must be an ID such as \"firefox\", or the name of a package"))
    .max(LIMITS.apps)
    .default([])
    .describe("Apps to leave out although a stack brings them. With \"extends\", also apps and other packages of the setups it builds on"),
  apps: z
    .array(appSelectionSchema)
    .max(LIMITS.apps)
    .superRefine((items, context) => reportDuplicates(items, (item) => item.id, "app", context))
    .meta(UNIQUE)
    .default([]),
  custom: z
    .array(customPackageSchema)
    .max(LIMITS.custom)
    .superRefine((items, context) =>
      reportDuplicates(items, (item) => `${item.manager}:${item.name}`, "package", context),
    )
    .meta(UNIQUE)
    .default([]),
  steps: z
    .array(stepSchema)
    .max(LIMITS.steps)
    .superRefine((items, context) => reportDuplicates(items, stepKey, "step", context))
    .meta(UNIQUE)
    .default([])
    .describe("What to do after the packages: groups, services, login shell, dotfiles and your own commands"),
});

const EXTENDS = `Must be the name of a setup file or its address, or a list of up to ${LIMITS.extends} of them`;
const baseSchema = singleLine(500).min(1, EXTENDS).meta(visible(false));

/** A setup as a file has it: it may build on others, which then decide what it leaves open. */
const setupFileSchema = z
  .strictObject({
    ...profileSchema.shape,
    extends: z
      .union([baseSchema, z.array(baseSchema).min(1, EXTENDS).max(LIMITS.extends, EXTENDS)], { error: EXTENDS })
      .optional()
      .describe("Setups this one builds on: files, relative to this one, or web addresses. This setup wins over them, and earlier ones win over later ones"),
    distro: profileSchema.shape.distro.optional(),
  })
  .meta({ anyOf: [{ required: ["distro"] }, { required: ["extends"] }] });

export type Profile = z.output<typeof profileSchema>;
export type ProfileInput = z.input<typeof profileSchema>;
export type AppSelection = Profile["apps"][number];
export type CustomPackage = Profile["custom"][number];
export type Preferences = Profile["preferences"];

export interface ProfileIssue {
  /** Dotted path such as `apps[2].id`; empty for the document itself. */
  path: string;
  message: string;
  /** The setup it is in, when that is not the one somebody opened but one it builds on. */
  file?: string;
}

type Refusal = { ok: false; errors: ProfileIssue[] };
export type ParseResult = { ok: true; profile: Profile; warnings: ProfileIssue[] } | Refusal;

/** One file of a setup, before anything it builds on is part of it. */
export interface SetupFileContent {
  ok: true;
  /** With a default for everything it leaves open. */
  profile: Profile;
  warnings: ProfileIssue[];
  /** The setups it builds on, as it names them. */
  bases: readonly string[];
  /** Choices it makes itself. Without one, those of its bases count. */
  own: Partial<Pick<Profile, "distro"> & Preferences>;
}

function formatPath(path: readonly PropertyKey[]): string {
  return path.reduce<string>((text, part) => {
    if (typeof part === "number") return `${text}[${part}]`;
    return text ? `${text}.${String(part)}` : String(part);
  }, "");
}

const fail = (message: string, path = ""): Refusal => ({ ok: false, errors: [{ path, message: quotable(message) }] });

function validateSetupFile(value: unknown): SetupFileContent | Refusal {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail("A BootStack profile must be a JSON object");
  }
  const { version } = value as { version?: unknown };
  if (version === undefined) return fail("This is not a BootStack profile: the \"version\" field is missing", "version");
  if (typeof version === "number" && version > PROFILE_VERSION) {
    return fail(
      `This profile uses format version ${version}, but this BootStack only understands up to version ${PROFILE_VERSION}. Update BootStack to open it`,
      "version",
    );
  }
  const result = ("extends" in value ? setupFileSchema : profileSchema).safeParse(value, { error: plainMessage });
  if (!result.success) return { ok: false, errors: toIssues(result.error) };
  const { extends: bases = [], ...fields }: z.output<typeof setupFileSchema> = result.data;
  const { apps, stacks, distro } = fields;
  const missing = (path: string, id: string, what: string) => ({
    path,
    message: `"${id}" is not ${what} in this version of BootStack and will be skipped`,
  });
  const warnings = [
    ...stacks.flatMap((id, index) => (getStack(id) ? [] : [missing(`stacks[${index}]`, id, "a stack")])),
    ...apps.flatMap((app, index) => (getApp(app.id) ? [] : [missing(`apps[${index}].id`, app.id, "in the catalog")])),
  ];
  const { preferences } = value as { preferences?: Partial<Preferences> };
  return {
    ok: true,
    profile: { ...fields, distro: distro ?? "ubuntu" },
    warnings,
    bases: typeof bases === "string" ? [bases] : bases,
    own: { ...(distro ? { distro } : {}), ...preferences },
  };
}

/** For places without a disk, such as the web app and links. Whoever has the file also has the command. */
function describeMissingBases([first = "", ...others]: readonly string[]): string {
  const name = first.length > 60 ? `${first.slice(0, 60)}…` : first;
  return `This setup builds on "${name}"${others.length > 0 ? ` and ${others.length} more` : ""}, which cannot be opened from here. For a complete setup, run: bootstack merge my-setup.json -o complete.json. For a link, run: bootstack share my-setup.json`;
}

/** Validates an already-parsed value. It has to be complete: there are no other files to build on here. */
export function validateProfile(value: unknown): ParseResult {
  const result = validateSetupFile(value);
  if (!result.ok) return result;
  const { profile, warnings, bases } = result;
  return bases.length === 0 ? { ok: true, profile, warnings } : fail(describeMissingBases(bases));
}

function parseText<Result>(text: string, validate: (value: unknown) => Result): Result | Refusal {
  if (text.trim() === "") return fail("The file is empty");
  if (text.length > LIMITS.bytes) return fail(`The file is larger than ${LIMITS.bytes / 1024} KB`);
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).replace(/ is not valid JSON$/, "");
    return fail(`The file is not valid JSON: ${reason}`);
  }
  return validate(value);
}

/** Parses and validates the text of a complete setup. */
export const parseProfile = (text: string): ParseResult => parseText(text, validateProfile);

/** Parses and validates the text of a file that may build on others. */
export const parseSetupFile = (text: string): SetupFileContent | Refusal => parseText(text, validateSetupFile);

export function createProfile(overrides: Partial<Omit<ProfileInput, "version">> = {}): Profile {
  return profileSchema.parse({ version: PROFILE_VERSION, distro: "ubuntu", ...overrides });
}

const DEFAULT_PREFERENCES = JSON.stringify(createProfile().preferences);

/** The profile without everything that only repeats a default, so files and links stay short. */
export function compactProfile(profile: Profile): ProfileInput {
  const { $schema: _schema, preferences, ...rest } = profile;
  const filled = Object.entries(rest).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0));
  const compact = Object.fromEntries(filled) as unknown as ProfileInput;
  return JSON.stringify(preferences) === DEFAULT_PREFERENCES ? compact : { ...compact, preferences };
}

export function serializeProfile(profile: Profile): string {
  return `${JSON.stringify({ $schema: PROFILE_SCHEMA_URL, ...compactProfile(profile) }, null, 2)}\n`;
}

/** JSON Schema for editors and other tools. */
export function profileJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(setupFileSchema, { io: "input", target: "draft-2020-12" });
  return { ...schema, $id: PROFILE_SCHEMA_URL, title: "BootStack profile" };
}
