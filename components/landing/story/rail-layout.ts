/*
 * Where things stand on the rails of the 3D scene, in units of one key. The
 * same rails are laid out twice: with the name of the source, and with the
 * commands. Going from one to the other is what the second step shows.
 */

export interface RailSizes {
  /** How long the name of the source is. */
  name: number;
  /** How long each command is, and how wide the keys behind it are. */
  parts: { command: number; keys: readonly number[] }[];
  /** How long the text about the keys without room is, or 0. */
  more: number;
}

interface Spot {
  x: number;
  z: number;
}

export interface PlacedRail {
  left: number;
  right: number;
  far: number;
  near: number;
  /** The middle of every key, over all parts. */
  keys: Spot[];
  /** The left end of the name, or of every command. */
  texts: Spot[];
  more: Spot | null;
}

export interface PlacedRails {
  width: number;
  depth: number;
  rails: PlacedRail[];
}

const SIDE = 0.5;
/** Keys lean over what is behind them, and that has to be the rail. */
const BEHIND = 0.62;
const BEFORE = 0.32;
const APART = 0.36;
const GAP = 0.45;

/** Keys behind the text of one line. More of them get longer lines, so that the whole stays about as wide as a window. */
export const keysPerLine = (keys: number) => Math.max(10, Math.ceil(Math.sqrt(keys * 5)));

/** One rail under the other, or side by side for as long as they fit `across`. */
export function layoutRails(rails: readonly RailSizes[], words: "name" | "commands", across = 0): PlacedRails {
  const count = rails.reduce((sum, { parts }) => sum + parts.reduce((all, { keys }) => all + keys.length, 0), 0);
  const longest = Math.max(0, ...rails.flatMap(({ name, parts }) => (words === "name" ? [name] : parts.map(({ command }) => command))));
  const limit = SIDE + longest + GAP + keysPerLine(count);
  /* The shelf that is being filled. */
  let [far, near, start] = [0, 0, 0];
  const placed = rails.map(({ name, parts, more }): PlacedRail => {
    let [x, line, right] = [SIDE, 0, 0];
    /** Where the next line starts: not in front of a text, which the keys would hide. */
    let hang = SIDE;
    /** Takes a piece of the line, or of the next one. */
    const take = (width: number, after = 0): Spot => {
      if (x > SIDE && x + width + after > limit + 0.001) [x, line] = [hang, line + 1];
      const spot = { x, z: line + 0.5 };
      x += width;
      right = Math.max(right, x);
      return spot;
    };
    const texts: Spot[] = [];
    const keys: Spot[] = [];
    if (words === "name") {
      texts.push(take(name));
      x += GAP;
      hang = x;
    }
    for (const [index, part] of parts.entries()) {
      if (words === "commands") {
        if (index > 0) x += GAP * 1.6;
        // A command never stands alone at the end of a line.
        const before = hang;
        hang = SIDE;
        texts.push(take(part.command, GAP + (part.keys[0] ?? 0)));
        x += GAP;
        hang = index > 0 ? Math.max(before, Math.min(x, limit - 3)) : x;
      }
      for (const width of part.keys) {
        const { x: left, z } = take(width);
        keys.push({ x: left + width / 2, z });
      }
    }
    if (more > 0) x += GAP;
    const rest = more > 0 ? take(more) : null;
    const [width, depth] = [right + SIDE, BEHIND + line + 1 + BEFORE];
    if (start > 0 && start + width > across + 0.001) [start, far] = [0, near + APART];
    const put = (spot: Spot): Spot => ({ x: start + spot.x, z: far + BEHIND + spot.z });
    const rail = { left: start, right: start + width, far, near: far + depth, keys: keys.map(put), texts: texts.map(put), more: rest && put(rest) };
    near = Math.max(start > 0 ? near : 0, rail.near);
    start = rail.right + APART;
    return rail;
  });
  return { width: Math.max(0, ...placed.map(({ right }) => right)), depth: near, rails: placed };
}
