import { deflateSync, Inflate, strFromU8, strToU8 } from "fflate";
import { compactProfile, LIMITS, validateProfile, type ParseResult, type Profile, type Step } from "./schema";
import { DICTIONARY_2 } from "./share-dictionary";

/**
 * Share links keep the whole profile in the URL fragment, which browsers never
 * send to a server:
 *
 *   https://host/dashboard#setup=2.<base64url(checksum + deflate(json))>
 *
 * The leading number versions the encoding, separately from the profile format.
 * Encoding 2 compresses against a dictionary of catalog IDs and starts with two
 * bytes that tell a damaged link from another setup; 1 had neither and is still
 * read.
 */
const ENCODING_VERSION = "2";
const dictionary = strToU8(DICTIONARY_2);
export const SHARE_PARAM = "setup";
export const SHARE_PATH = "/dashboard";
export const DEFAULT_WEB_URL = "https://bootstack.vercel.app";

/** Some chat apps cut longer links. */
export const LONG_LINK_LENGTH = 4000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** 32-bit FNV-1a, folded into two bytes. */
function checksum(bytes: Uint8Array): [number, number] {
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  const folded = (hash >>> 16) ^ hash;
  return [(folded >>> 8) & 0xff, folded & 0xff];
}

/** The compressed profile inside a token of encoding 2. */
function verified(bytes: Uint8Array): Uint8Array {
  const body = bytes.subarray(2);
  const [first, second] = checksum(body);
  if (bytes[0] !== first || bytes[1] !== second) throw new Error("damaged");
  return body;
}

/** Inflates with a hard output limit, so a tiny link cannot expand without bound. */
function inflateLimited(bytes: Uint8Array, limit: number, shared: Uint8Array | undefined): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let finished = false;
  const stream = new Inflate(shared ? { dictionary: shared } : {}, (chunk, final) => {
    size += chunk.length;
    if (size > limit) throw new RangeError("too large");
    chunks.push(chunk);
    finished = final;
  });
  // Small slices keep the overshoot past the limit small as well.
  for (let offset = 0; offset < bytes.length; offset += 512) {
    stream.push(bytes.subarray(offset, offset + 512), offset + 512 >= bytes.length);
  }
  if (!finished) throw new Error("truncated");
  const output = new Uint8Array(size);
  let position = 0;
  for (const chunk of chunks) {
    output.set(chunk, position);
    position += chunk.length;
  }
  return output;
}

/** chezmoi runs the scripts of a repository during the setup, next to a sudo session that is open. */
const runsCode = (step: Step) => step.type === "command" || (step.type === "dotfiles" && step.method === "chezmoi");

/**
 * A setup without the steps that run arbitrary code. Links and downloads are
 * handed around by people who do not read them, and a link that runs a command as
 * root would be an attack. Files on the own disk may contain both. `removed` names
 * what is gone, for a sentence that starts with "Left out".
 */
export function withoutCommands(profile: Profile): { profile: Profile; removed: string | null } {
  const steps = profile.steps.filter((step) => !runsCode(step));
  if (steps.length === profile.steps.length) return { profile, removed: null };
  const commands = profile.steps.filter((step) => step.type === "command").length;
  const names = [
    ...(commands > 0 ? [commands === 1 ? "a command" : `${commands} commands`] : []),
    ...(profile.steps.length - steps.length > commands ? ["the chezmoi dotfiles"] : []),
  ];
  return { profile: { ...profile, steps }, removed: names.join(" and ") };
}

export function encodeProfile(profile: Profile): string {
  const json = JSON.stringify(compactProfile(withoutCommands(profile).profile));
  const body = deflateSync(strToU8(json), { level: 9, dictionary });
  return `${ENCODING_VERSION}.${toBase64Url(Uint8Array.from([...checksum(body), ...body]))}`;
}

export function decodeProfile(token: string): ParseResult {
  const damaged: ParseResult = {
    ok: false,
    errors: [{ path: "", message: "The share link is incomplete or damaged. Ask for it again and copy the whole link" }],
  };
  const separator = token.indexOf(".");
  if (separator < 1) return damaged;
  const encoding = token.slice(0, separator);
  if (encoding !== "1" && encoding !== "2") {
    if (!/^\d+$/.test(encoding)) return damaged;
    return {
      ok: false,
      errors: [{ path: "", message: "The share link was made by a newer BootStack. Update BootStack to open it" }],
    };
  }
  let value: unknown;
  try {
    const bytes = fromBase64Url(token.slice(separator + 1));
    const json = encoding === "2" ? inflateLimited(verified(bytes), LIMITS.bytes, dictionary) : inflateLimited(bytes, LIMITS.bytes, undefined);
    value = JSON.parse(strFromU8(json));
  } catch {
    return damaged;
  }
  const result = validateProfile(value);
  if (!result.ok) return result;
  const { profile, removed } = withoutCommands(result.profile);
  return removed ? { ...result, profile, warnings: [...result.warnings, { path: "steps", message: `Left out ${removed}: links may not run code` }] } : result;
}

export function buildShareUrl(profile: Profile, baseUrl: string = DEFAULT_WEB_URL): string {
  const url = new URL(SHARE_PATH, baseUrl);
  url.hash = `${SHARE_PARAM}=${encodeProfile(profile)}`;
  return url.toString();
}

/**
 * Reads a share link, also when a terminal or a mail program broke it into
 * lines, with an indent or a quote mark in front of each. The checksum of
 * encoding 2 tells when all the parts are together.
 */
export function readShareLink(input: string): ParseResult | null {
  const token = shareTokenFrom(input);
  if (!token) return null;
  const result = decodeProfile(token);
  if (result.ok || !token.startsWith("2.")) return result;
  let joined = token;
  const rest = input.slice(input.indexOf(token) + token.length);
  let parts = 0;
  for (const [, part = ""] of rest.matchAll(/(?:[\s>|]|%20|%0A)+([\w-]+)/giy)) {
    joined += part;
    const whole = decodeProfile(joined);
    if (whole.ok) return whole;
    if (++parts === 200) break;
  }
  return result;
}

/**
 * Extracts the setup token from a full URL or a bare `#setup=...` fragment.
 * Links get copied with the text around them, so whatever cannot be part of a
 * token ends it: "(https://host/dashboard#setup=2.abc)."
 */
export function shareTokenFrom(input: string): string | null {
  const hash = input.includes("#") ? input.slice(input.indexOf("#") + 1) : "";
  const value = new URLSearchParams(hash).get(SHARE_PARAM);
  return /^\d+\.[\w-]+/.exec(value ?? "")?.[0] ?? value;
}
