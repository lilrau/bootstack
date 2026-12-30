import {
  addStack,
  combineProfiles,
  completeSetup,
  createProfile,
  DISTRO_IDS,
  DISTRO_LIST,
  getStack,
  LIMITS,
  matchDistro,
  parseSetupFile,
  readLink,
  STACKS,
  type DistroId,
  type ParseResult,
  type Profile,
  type ProfileIssue,
  type SetupBase,
  type SetupFiles,
} from "@bootstack/core";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { CliError, EXIT, warn } from "./output";
import { PROGRAM } from "./program";
import { didYouMean } from "./suggest";
import { currentDistro } from "./system";

export function parseDistroFlag(value: string | undefined): DistroId | undefined {
  if (value === undefined) return undefined;
  const id = matchDistro(value);
  if (!id) {
    throw new CliError(`Unknown distro "${value}"`, EXIT.usage, [
      ...didYouMean(value, DISTRO_LIST.flatMap((distro) => [distro.id, ...distro.derivatives])),
      `Choose one of: ${DISTRO_IDS.join(", ")}`,
      "Derivatives such as linuxmint, pop, manjaro or rocky also work",
    ]);
  }
  return id;
}

export const formatIssue = ({ file, path, message }: ProfileIssue): string => [file, path, message].filter(Boolean).join(": ");

export function warnIssues(warnings: readonly ProfileIssue[]): void {
  for (const issue of warnings) warn(formatIssue(issue));
}

interface SetupSource {
  /** How to refer to the input in messages. */
  label: string;
  /** Set when it came from a single file, which is where changes to it belong. */
  path?: string;
  /** What it builds on. All of that is in the profile already. */
  bases: readonly SetupBase[];
}
export interface LoadedSetup extends SetupSource {
  profile: Profile;
  warnings: ProfileIssue[];
}

// ---- Reading text

/** Reads to the end, and gives up on anything that cannot be a setup or a package list. */
async function readLimited(stream: AsyncIterable<Uint8Array>, label: string, limit: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new CliError(`What comes from ${label} is larger than ${limit / 1024} KB`, EXIT.invalidSetup);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Why a download failed, in words. Node hides the reason in the cause, and in a list when a name has several addresses. */
function downloadProblem(error: unknown, url: string): string {
  if (error instanceof Error && error.name === "TimeoutError") return "No answer after 20 seconds";
  const cause: unknown = error instanceof Error ? (error.cause ?? error) : error;
  const first: unknown = cause instanceof AggregateError ? (cause.errors[0] ?? cause) : cause;
  const code = first instanceof Error && "code" in first ? String(first.code) : "";
  if (code === "ECONNREFUSED") return `Nothing answers at ${new URL(url).host}`;
  if (code === "ENOTFOUND") return `There is no such address: ${new URL(url).host}`;
  return first instanceof Error ? first.message || code || first.name : String(first);
}

/** `address` is where the file really is, after redirects. */
async function download(url: string, limit: number): Promise<{ text: string; address: string }> {
  const failed = (error: unknown): never => {
    if (error instanceof CliError) throw error;
    throw new CliError(`Could not download ${url}`, EXIT.invalidSetup, [downloadProblem(error, url)]);
  };
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { Accept: "application/json, text/plain, */*" } }).catch(failed);
  if (!response.ok) throw new CliError(`Could not download ${url}: HTTP ${response.status}`, EXIT.invalidSetup);
  if (response.headers.get("content-type")?.startsWith("text/html")) {
    throw new CliError(`${url} is a web page, not a file`, EXIT.invalidSetup, ["On GitHub and similar sites, use the address of the raw file"]);
  }
  return { text: response.body ? await readLimited(response.body, url, limit).catch(failed) : "", address: response.url };
}

const isAddress = (input: string): boolean => /^https?:\/\//i.test(input);
/** Browsers leave https:// out when they show an address, so what is in a link counts too. */
export const isLink = (input: string): boolean => isAddress(input) || input.startsWith("#") || (/#(?:.*&)?(?:setup|stacks|apps)=/s.test(input) && !existsSync(input));

interface ReadText {
  text: string;
  label: string;
  /** For downloads: where it was in the end. */
  address?: string;
}

/** The text behind a file name, a web address or `-`. */
export async function readText(input: string, limit: number = LIMITS.bytes): Promise<ReadText> {
  if (input === "-") {
    if (process.stdin.isTTY) throw new CliError("Expected something on stdin, but nothing is piped in", EXIT.usage);
    return { text: await readLimited(process.stdin as AsyncIterable<Uint8Array>, "stdin", limit), label: "stdin" };
  }
  if (isAddress(input)) return { ...(await download(input, limit)), label: input };
  if (isLink(input)) throw new CliError("The link has no setup in it", EXIT.invalidSetup);
  if (!existsSync(input)) throw new CliError(`${input} does not exist`, EXIT.invalidSetup);
  if (statSync(input).isDirectory()) throw new CliError(`${input} is a folder, not a file`, EXIT.invalidSetup);
  try {
    return { text: readFileSync(input, "utf8"), label: input };
  } catch (error) {
    throw new CliError(`Could not read ${input}`, EXIT.invalidSetup, [error instanceof Error ? error.message : String(error)]);
  }
}

// ---- Setups that build on others

/** Shells leave ~ alone inside a word, as in "base.json+~/games.json". */
const fromHome = (path: string): string => (path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);
const isFile = (path: string): boolean => existsSync(fromHome(path)) && !statSync(fromHome(path)).isDirectory();

/** The shorter way to write the full path of a file. */
function nearPath(path: string): string {
  const near = relative(process.cwd(), path);
  return near.length < path.length ? near : path;
}

const BASE_FILES: SetupFiles = {
  find(name, from) {
    if (readLink(name, "ubuntu")) return { problem: `A share link never changes, so nothing can build on it. Save it as a file first: ${PROGRAM} import '<link>' -o base.json` };
    if (from.downloaded || isAddress(name)) {
      // What comes from the web can only name addresses: a path in it starts at its own site, not on this disk.
      const start = from.downloaded ? (from.start ?? from.id) : undefined;
      const address = URL.canParse(name, start) ? new URL(name, start).href : name;
      return isAddress(address) ? { id: address, label: address, downloaded: true } : { problem: `"${name}" is not a web address, and a downloaded setup can only build on others from the web` };
    }
    const path = resolve(dirname(from.id), fromHome(name));
    if (!existsSync(path) && getStack(name)) return { problem: `${path} does not exist. To use the stack, put "${name}" under "stacks"` };
    return { id: path, label: nearPath(path), downloaded: false };
  },
  async read({ id }) {
    try {
      const { text, address } = await readText(id);
      return { text, start: address };
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      return { problem: [error.message, ...error.details].join(". ") };
    }
  },
};

/** The setup in a text that was read from `input`, with everything it builds on. */
export async function completeText(input: string, { text, label, address }: ReadText): Promise<ReadSetup> {
  // What comes from stdin has no folder, so its paths start where the command runs.
  const place = isLink(input) ? { id: new URL(input).href, start: address, label, downloaded: true } : { id: resolve(input), label, downloaded: false };
  const result = await completeSetup(text, place, BASE_FILES);
  return { result, label, bases: result.ok ? result.bases : [] };
}

/** The names under "extends" in a file. A complete setup in its place would lose them. */
export function basesOf(path: string): readonly string[] {
  try {
    const setup = parseSetupFile(readFileSync(path, "utf8"));
    return setup.ok ? setup.bases : [];
  } catch {
    return [];
  }
}

// ---- Setups

const PREFIX = /^(?:stack|preset):/;
const stacksIn = (input: string): string[] => [...new Set(input.split("+").map((part) => part.replace(PREFIX, "")))];
const isStacks = (input: string): boolean => (PREFIX.test(input) || !isFile(input)) && stacksIn(input).every((id) => getStack(id));

/** The setup that adding these stacks makes in the web app, so both share the same link. */
const stackSetup = (ids: readonly string[], distro: DistroId): Profile => ids.reduce(addStack, createProfile({ distro }));

function readStacks(input: string, fallbackDistro: DistroId | undefined): ReadSetup {
  const ids = stacksIn(input);
  const distro = fallbackDistro ?? currentDistro()?.target;
  if (!distro) throw new CliError("Stacks work on any distro, so choose one with --distro", EXIT.usage);
  return { result: { ok: true, profile: stackSetup(ids, distro), warnings: [] }, label: `${ids.length === 1 ? "stack" : "stacks"} ${ids.join("+")}`, bases: [] };
}

const EXTENSION = /\.\w+$/;
const looksLikePath = (name: string): boolean => /[/\\]/.test(name) || EXTENSION.test(name);

/** `whole` is what the name is a part of, or the name itself. */
function unknownSetup(name: string, whole: string): CliError {
  if (name === "") return new CliError(`There is nothing next to a plus sign in ${whole}`, EXIT.invalidSetup);
  if (looksLikePath(name)) return new CliError(`${name} does not exist`, EXIT.invalidSetup);
  const id = name.replace(PREFIX, "");
  const known = STACKS.map((stack) => stack.id);
  return new CliError(name === whole && name === id ? `"${name}" is not a file, link or stack` : `There is no stack called "${id}"`, EXIT.invalidSetup, [
    ...didYouMean(id, known),
    `Stacks: ${known.join(", ")}`,
  ]);
}

const isKnown = (name: string): boolean => name === "-" || isLink(name) || isStacks(name) || existsSync(name);

/** How many of these pieces are the name of a file, or of stacks. The longest name wins. */
function nameLength(pieces: readonly string[]): number {
  let length = pieces.length;
  const name = () => pieces.slice(0, length).join("+");
  while (length > 0 && !isFile(name()) && !isStacks(name())) length -= 1;
  return length;
}

/** The setups in "base.json+gaming". Names of files and addresses may have plus signs of their own. */
function splitSetup(input: string): string[] {
  const pieces = input.split("+");
  const parts: string[] = [];
  while (pieces.length > 0) {
    let part = pieces.splice(0, Math.max(1, nameLength(pieces))).join("+");
    // An address goes on until something else begins, or until it is whole: nothing comes after a share link or a JSON file.
    while (isLink(part) && !/[#&]setup=|\.json$/i.test(part) && pieces[0] !== undefined && nameLength(pieces) === 0 && !isLink(pieces[0])) part += `+${pieces.shift()}`;
    parts.push(part);
  }
  return parts;
}

interface ReadSetup extends SetupSource {
  result: ParseResult;
}

async function readPart(input: string, fallbackDistro: DistroId | undefined): Promise<ReadSetup> {
  const distro = fallbackDistro ?? currentDistro()?.target ?? "ubuntu";
  if (isLink(input)) {
    const linked = readLink(input, distro);
    if (linked) return { result: linked, label: "link", bases: [] };
    return completeText(input, await readText(input));
  }
  if (isStacks(input)) return readStacks(input, fallbackDistro);
  if (!isKnown(input)) throw unknownSetup(input, input);
  const read = await readText(input);
  const linked = /^\s*\{/.test(read.text) ? null : readLink(read.text.trim(), distro);
  if (linked) return { result: linked, label: read.label, bases: [] };
  return { ...(await completeText(input, read)), ...(input === "-" ? {} : { path: input }) };
}

/**
 * Reads setups that become one. Stacks are for any distro and any order of
 * sources, so they are read last and take those of the first setup next to them.
 * When one is not valid, only that one comes back.
 */
export async function readTogether(inputs: readonly string[], fallbackDistro: DistroId | undefined, read: (input: string, distro?: DistroId) => Promise<ReadSetup> = readSetup): Promise<ReadSetup[]> {
  const setups = new Map<string, ReadSetup>();
  let first: Profile | undefined;
  for (const input of [...inputs].sort((a, b) => Number(isStacks(a)) - Number(isStacks(b)))) {
    const setup = await read(input, first?.distro ?? fallbackDistro);
    const { result } = setup;
    if (!result.ok) return [setup];
    first ??= result.profile;
    setups.set(input, isStacks(input) ? { ...setup, result: { ...result, profile: { ...result.profile, preferences: first.preferences } } } : setup);
  }
  return inputs.flatMap((input) => setups.get(input) ?? []);
}

/**
 * Reads a setup without judging it. Accepts a file, `-` for stdin, a share
 * link, the URL of a JSON file, stack names, or several of them joined with `+`,
 * where the first one wins. A file or stdin may have a share link in it instead
 * of JSON.
 */
export async function readSetup(input: string, fallbackDistro?: DistroId): Promise<ReadSetup> {
  const parts = splitSetup(input).map(fromHome);
  const unknown = parts.find((part) => !isKnown(part));
  // With nothing else to go by, "my+setup.json" is the name of one file.
  const isName = !parts.some(isKnown) && !EXTENSION.test(unknown ?? "") && looksLikePath(input);
  if (parts.length === 1 || isName) return readPart(fromHome(input), fallbackDistro);
  if (unknown !== undefined) throw unknownSetup(unknown, input);

  const setups = await readTogether(parts, fallbackDistro, readPart);
  const loaded: LoadedSetup[] = [];
  for (const setup of setups) {
    const { result, label, bases } = setup;
    if (!result.ok) return setup;
    loaded.push({ profile: result.profile, warnings: result.warnings.map((issue) => ({ file: label, ...issue })), label, bases });
  }
  const [first = createProfile(), ...others] = loaded.map(({ profile }) => profile);
  const combined = combineProfiles(first, ...others);
  return {
    result: "problem" in combined ? { ok: false, errors: [{ path: "", message: combined.problem }] } : { ok: true, profile: combined.profile, warnings: loaded.flatMap(({ warnings }) => warnings) },
    label: loaded.map(({ label }) => label).join(" + "),
    bases: loaded.flatMap(({ bases }) => bases),
  };
}

/** Makes an invalid setup an error. */
export function validSetup({ result, ...source }: ReadSetup): LoadedSetup {
  if (!result.ok) throw new CliError(`The setup from ${source.label} is not valid`, EXIT.invalidSetup, result.errors.map(formatIssue));
  return { ...source, profile: result.profile, warnings: result.warnings };
}

export const loadSetup = async (input: string, fallbackDistro?: DistroId): Promise<LoadedSetup> => validSetup(await readSetup(input, fallbackDistro));
