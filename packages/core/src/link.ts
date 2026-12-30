import { DISTROS, matchDistro, type DistroId } from "./distros";
import { PROFILE_VERSION, validateProfile, type ParseResult } from "./schema";
import { stacksName } from "./setup";
import { DEFAULT_WEB_URL, readShareLink, SHARE_PATH } from "./share";

/**
 * A link people can read and write by hand, for a README, a forum post or a button:
 *
 *   https://host/dashboard#stacks=terminal&apps=docker,vlc&distro=fedora
 *
 * It only names stacks and catalog apps. Pinned sources, other packages and steps
 * need the share link of `buildShareUrl`.
 */
export interface QuickLink {
  stacks?: readonly string[];
  apps?: readonly string[];
  /** Without it, whoever opens the link keeps their own distro. */
  distro?: DistroId;
}

export function buildQuickLink({ stacks = [], apps = [], distro }: QuickLink, baseUrl: string = DEFAULT_WEB_URL): string {
  const parts = [
    ...(stacks.length > 0 ? [`stacks=${stacks.join(",")}`] : []),
    ...(apps.length > 0 ? [`apps=${apps.join(",")}`] : []),
    ...(distro ? [`distro=${distro}`] : []),
  ];
  return `${new URL(SHARE_PATH, baseUrl)}#${parts.join("&")}`;
}

/** Links get copied with the text around them, so only what can be part of an ID counts. */
const idsIn = (value: string | null): string[] => [...new Set((value ?? "").toLowerCase().match(/[a-z0-9-]+/g) ?? [])];

const paramsOf = (input: string) => new URLSearchParams(input.includes("#") ? input.slice(input.indexOf("#") + 1) : "");

/** The distro of a link that names nothing else, such as `/dashboard#distro=fedora`: it says where to start, not with what. */
export function readDistroLink(input: string): DistroId | null {
  const entries = [...paramsOf(input).entries()];
  const [named] = entries.length === 1 && entries[0]?.[0] === "distro" ? idsIn(entries[0][1]) : [];
  return named === undefined ? null : matchDistro(named);
}

/** Reads the setup in a link of either kind. Returns null when there is none. */
export function readLink(input: string, distro: DistroId): ParseResult | null {
  const shared = readShareLink(input);
  if (shared) return shared;
  const params = paramsOf(input);
  const stacks = idsIn(params.get("stacks"));
  const apps = idsIn(params.get("apps"));
  if (stacks.length === 0 && apps.length === 0) return null;
  const [named] = idsIn(params.get("distro"));
  const target = named === undefined ? distro : matchDistro(named);
  const result = validateProfile({ version: PROFILE_VERSION, name: stacksName(stacks), distro: target ?? distro, stacks, apps: apps.map((id) => ({ id })) });
  if (target !== null || !result.ok) return result;
  const warning = { path: "distro", message: `"${named}" is not a distro BootStack knows, so this is for ${DISTROS[distro].name}` };
  return { ...result, warnings: [warning, ...result.warnings] };
}
