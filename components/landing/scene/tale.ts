import { type BufferGeometry, Group, Mesh, MeshStandardMaterial, type Scene } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { layoutDeck } from "../story/deck";
import { layoutRails, type PlacedRails } from "../story/rail-layout";
import { KEY_HEIGHT, keyGeometry } from "./key-shape";
import { type Block, type Frame, frameShot, type Shot, type Size } from "./pose";
import { forgetWords, printWords, type Words } from "./words";

/*
 * What stands on the floor in front of the keyboard: the rails with the picked
 * keys, which close up and become the small keyboard. Nothing here appears out
 * of nowhere. It is always there, and the camera travels to it.
 */

/** The story as the scene tells it. Apps are named by the place of their key. */
export interface Tale {
  rails: readonly { source: string; name: string; parts: readonly { command: string; apps: readonly number[] }[]; more: string }[];
  /** Everything that was picked, also what has no room on the rails. */
  apps: readonly number[];
  /** What the Enter key says. */
  enter: string;
  distro: string;
}

/** The part of the window that each step leaves free: plan, script, ready, enter, and the name at the end. */
export type Frames = readonly [plan: Frame, script: Frame, ready: Frame, enter: Frame, author: Frame];

interface TaleOptions {
  scene: Scene;
  light: boolean;
  fonts: { text: string; code: string };
  colors: { case: string; ink: string; plain: readonly [string, string]; enter: readonly [cap: string, legend: string] };
  widthOf: (app: number) => number;
}

/** Far enough apart that one is out of the picture when the camera is at the other. The larger it is, the more the camera sees. */
const distanceTo = (depth: number) => 20 + depth * 1.7;
const PLAN = { tilt: 46, turn: -15 };
const SCRIPT = { tilt: 36, turn: -9 };
/** How much larger the keys have to get for rails to stand side by side. One under the other reads better. */
const WORTH = 1.18;

/** When the small keyboard has all of its plain keys, in steps of the story. */
const CLOSED = 2.86;
/** How deep they wait inside the case. */
const SUNK = 0.75;
const riseOf = (progress: number, order: number) => smooth((progress - CLOSED + 0.28 - order * 0.1) / 0.18);

const NAME = 0.56;
const COMMAND = 0.6;
const RAIL_HEIGHT = 0.95;
const ROUND = 0.3;
const SHORTEST = 1;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const mix = (from: number, to: number, t: number) => from + (to - from) * t;
export const smooth = (t: number) => {
  const x = clamp(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/** A rounded block of any size. Stretching one would also stretch its corners. */
class Slab {
  readonly mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  private readonly corners: Float32Array;
  constructor(material: MeshStandardMaterial) {
    const geometry = new RoundedBoxGeometry(SHORTEST, RAIL_HEIGHT, SHORTEST, 5, ROUND);
    this.mesh = new Mesh(geometry, material);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.corners = Float32Array.from(geometry.attributes.position?.array ?? []);
  }
  /** `grown` is 0 for one that is not there. */
  set({ left, right, far, near }: Omit<Block, "height">, grown: number) {
    this.mesh.visible = grown > 0.01;
    if (!this.mesh.visible) return;
    const position = this.mesh.geometry.attributes.position;
    if (!position) return;
    const [wider, deeper] = [(right - left - SHORTEST) / 2, (near - far - SHORTEST) / 2];
    for (let index = 0; index < position.count; index += 1) {
      const [x = 0, y = 0, z = 0] = this.corners.subarray(index * 3, index * 3 + 3);
      position.setXYZ(index, x + Math.sign(x) * wider, y, z + Math.sign(z) * deeper);
    }
    position.needsUpdate = true;
    this.mesh.position.set((left + right) / 2, -RAIL_HEIGHT / 2 - (1 - grown) * RAIL_HEIGHT * 0.5, (far + near) / 2);
    this.mesh.scale.set(1, grown, 1);
  }
}

type Floor = Omit<Block, "height">;
const mixFloor = (from: Floor, to: Floor, t: number): Floor => ({ left: mix(from.left, to.left, t), right: mix(from.right, to.right, t), far: mix(from.far, to.far, t), near: mix(from.near, to.near, t) });

/** Where a key is over the whole story. */
interface Way {
  /** For the keys to leave one after the other. From 0 to 1. */
  order: number;
  name: { x: number; z: number } | null;
  command: { x: number; z: number } | null;
  deck: { x: number; z: number };
}

export function createTale({ scene, light, fonts, colors, widthOf }: TaleOptions) {
  const group = new Group();
  scene.add(group);
  const caseMaterial = new MeshStandardMaterial({ color: colors.case, roughness: 0.85 });
  const plainMaterial = new MeshStandardMaterial({ color: colors.plain[0], roughness: 0.7 });
  const enterMaterial = new MeshStandardMaterial({ color: colors.enter[0], roughness: 0.7 });

  const slabs = new Map<string, { slab: Slab; from: Floor; now: Floor; grownFrom: number; grown: number }>();
  let ways = new Map<number, Way>();
  let rails: { source: string; name: Floor; command: Floor; slice: Floor }[] = [];
  let texts: { words: Words; step: "name" | "commands" | "both"; name: { x: number; z: number } | null; command: { x: number; z: number } | null; rail: number }[] = [];
  let plain: { mesh: Mesh; order: number; words: Words | null }[] = [];
  let sizes: { name: PlacedRails; command: PlacedRails; columns: number; rows: number } | null = null;
  let [railsAt, deckAt] = [30, 60];
  const railBlock = (all: PlacedRails): Block => ({ left: 0, right: all.width, far: railsAt - all.depth / 2, near: railsAt + all.depth / 2, height: 0.45 });
  const enter = { x: 0, z: 0, width: 4, mesh: null as Mesh | null, words: null as Words | null, y: 0, speed: 0, goal: 0 };
  let current: Tale | null = null;

  const geometries = new Map<number, BufferGeometry>();
  const geometryOf = (width: number) => {
    const known = geometries.get(width) ?? keyGeometry(width, light ? 3 : 4);
    geometries.set(width, known);
    return known;
  };
  const code = (text: string) => printWords(text, `condensed 600 $ ${fonts.code}`, COMMAND, colors.ink);
  const say = (text: string, size = NAME) => printWords(text, `700 $ ${fonts.text}`, size, colors.ink);

  const clear = () => {
    for (const { words } of texts) forgetWords(words);
    for (const { mesh, words } of plain) {
      if (words) forgetWords(words);
      mesh.removeFromParent();
    }
    if (enter.words) forgetWords(enter.words);
    enter.mesh?.removeFromParent();
    texts = [];
    plain = [];
  };

  return {
    get known() {
      return current;
    },
    /** Lays everything out again. What stands somewhere now goes to its new place while `settled` runs from 0 to 1. */
    tell(tale: Tale, frames: Frames, size: Size) {
      current = tale;
      clear();
      const printed = tale.rails.map(({ name, parts, more }) => ({ name: say(name), commands: parts.map(({ command }) => code(command)), more: more ? say(more, 0.42) : null }));
      const measured = tale.rails.map(({ parts }, index) => ({
        name: printed[index]?.name.width ?? 0,
        parts: parts.map(({ apps }, at) => ({ command: printed[index]?.commands[at]?.width ?? 0, keys: apps.map(widthOf) })),
        more: printed[index]?.more?.width ?? 0,
      }));
      /** The way to put them that shows the largest keys. */
      const arrange = (words: "name" | "commands", angle: typeof PLAN, frame: Frame) => {
        const stacked = layoutRails(measured, words);
        const pitchOf = (all: PlacedRails) => frameShot(angle, railBlock(all), frame, size, size.width / 15, { x: 0, y: 0 }).pitch;
        let best = { all: stacked, pitch: pitchOf(stacked) * WORTH };
        for (const more of [1, 1.3, 1.7, 2.2]) {
          const all = layoutRails(measured, words, stacked.width * more);
          const pitch = pitchOf(all);
          if (pitch > best.pitch) best = { all, pitch };
        }
        return best.all;
      };
      const [name, command] = [arrange("name", PLAN, frames[0]), arrange("commands", SCRIPT, frames[1])];
      const deck = layoutDeck(tale.apps.map(widthOf), 40, 3.4);
      railsAt = distanceTo(Math.max(name.depth, command.depth));
      deckAt = railsAt + distanceTo(Math.max(command.depth, deck.rows));
      sizes = { name, command, columns: deck.columns, rows: deck.rows };

      const onFloor = (rail: PlacedRails["rails"][number], all: PlacedRails): Floor => ({ left: rail.left, right: rail.right, far: railsAt + rail.far - all.depth / 2, near: railsAt + rail.near - all.depth / 2 });
      const [across, deep] = [deck.columns + 0.75, deck.rows + 0.75];
      const behind = 0.4;
      rails = tale.rails.map(({ source }, index) => {
        const [one, two] = [name.rails[index], command.rails[index]] as const;
        if (!one || !two) throw new Error("A rail without a place");
        // Each one becomes a slice of the small keyboard. They overlap, so that no seam shows.
        const [start, end] = [index / tale.rails.length, (index + 1) / tale.rails.length].map((share) => deckAt - deep / 2 - behind + share * (deep + behind));
        const last = index === tale.rails.length - 1;
        return {
          source,
          name: onFloor(one, name),
          command: onFloor(two, command),
          slice: { left: -across / 2, right: across / 2, far: (start ?? 0) - (index > 0 ? ROUND : 0), near: (end ?? 0) + (last ? 0 : ROUND) },
        };
      });
      for (const { source } of rails) {
        if (slabs.has(source)) continue;
        const slab = new Slab(caseMaterial);
        group.add(slab.mesh);
        const place = rails.find((rail) => rail.source === source)?.name ?? { left: 0, right: 1, far: 0, near: 1 };
        slabs.set(source, { slab, from: place, now: place, grownFrom: 0, grown: 0 });
      }

      const onDeck = ({ column, row, width }: { column: number; row: number; width: number }) => ({ x: column + width / 2 - deck.columns / 2, z: deckAt + row + 0.5 - deck.rows / 2 });
      const spots = new Map<number, Pick<Way, "name" | "command">>();
      for (const [index, { parts }] of tale.rails.entries()) {
        const [one, two] = [name.rails[index], command.rails[index]];
        for (const [at, app] of parts.flatMap(({ apps }) => apps).entries()) {
          const [first, second] = [one?.keys[at], two?.keys[at]];
          spots.set(app, {
            name: first ? { x: first.x, z: railsAt + first.z - name.depth / 2 } : null,
            command: second ? { x: second.x, z: railsAt + second.z - command.depth / 2 } : null,
          });
        }
      }
      // They leave in the order in which they stand on the rails, and the rest after them.
      const order = [...spots.keys(), ...tale.apps.filter((app) => !spots.has(app))];
      ways = new Map(
        tale.apps.map((app, index): [number, Way] => {
          const place = deck.keys[index];
          const spot = spots.get(app);
          return [app, { order: order.length > 1 ? order.indexOf(app) / (order.length - 1) : 0, name: spot?.name ?? null, command: spot?.command ?? null, deck: place ? onDeck(place) : { x: 0, z: deckAt } }];
        }),
      );

      const railSpot = (all: PlacedRails, spot: { x: number; z: number } | null | undefined) => (spot ? { x: spot.x, z: railsAt + spot.z - all.depth / 2 } : null);
      for (const [index, { name: title, commands, more }] of printed.entries()) {
        const [one, two] = [name.rails[index], command.rails[index]];
        texts.push({ words: title, step: "name", name: railSpot(name, one?.texts[0]), command: railSpot(command, two?.texts[0]), rail: index });
        for (const [at, words] of commands.entries()) texts.push({ words, step: "commands", name: railSpot(name, at === 0 ? one?.texts[0] : one?.keys.at(-1)), command: railSpot(command, two?.texts[at]), rail: index });
        if (more) texts.push({ words: more, step: "both", name: railSpot(name, one?.more), command: railSpot(command, two?.more), rail: index });
      }
      for (const { words } of texts) group.add(words.mesh);

      for (const [index, key] of deck.plain.entries()) {
        const mesh = new Mesh(geometryOf(key.width), plainMaterial);
        mesh.castShadow = mesh.receiveShadow = true;
        const { x, z } = onDeck(key);
        mesh.position.set(x, 0, z);
        const words = key.legend ? printWords(key.legend, `700 $ ${fonts.text}`, 0.24, colors.plain[1]) : null;
        if (words) {
          words.mesh.position.set(-words.width / 2, KEY_HEIGHT + 0.002, -0.03);
          mesh.add(words.mesh);
        }
        group.add(mesh);
        plain.push({ mesh, order: index / deck.plain.length, words });
      }
      const cap = new Mesh(geometryOf(deck.enter.width), enterMaterial);
      cap.castShadow = cap.receiveShadow = true;
      const room = deck.enter.width - 0.75;
      const largest = 0.42;
      const legend = printWords(tale.enter, `800 $ ${fonts.text}`, largest, colors.enter[1], true);
      const scale = Math.min(1, room / legend.width);
      legend.mesh.scale.setScalar(scale);
      legend.mesh.position.set((-legend.width * scale) / 2, KEY_HEIGHT + 0.004, -0.03);
      cap.add(legend.mesh);
      group.add(cap);
      Object.assign(enter, onDeck(deck.enter), { width: deck.enter.width, mesh: cap, words: legend });
    },
    /** What the camera sees at each step, for what stands around it. */
    stands() {
      if (!sizes) return null;
      const { columns, rows } = sizes;
      const deck: Block = { left: -columns / 2 - 0.4, right: columns / 2 + 0.4, far: deckAt - rows / 2 - 0.8, near: deckAt + rows / 2 + 0.4, height: KEY_HEIGHT };
      const on = (step: "name" | "command") => rails.map((rail): Block => ({ ...rail[step], height: KEY_HEIGHT }));
      // On the space bar, next to Enter.
      return { plan: on("name"), script: on("command"), deck, perch: { x: enter.x - enter.width / 2 - 0.8, z: enter.z } };
    },
    /** The cases as they lie at a point of the story, with the plain keys that come up in them. */
    cases(progress: number): Block[] {
      const height = Math.max(0, KEY_HEIGHT + (riseOf(progress, 0) - 1) * SUNK);
      return [...slabs.values()].filter(({ slab }) => slab.mesh.visible).map(({ now }) => ({ ...now, height }));
    },
    /** From where things go to their new places. */
    depart() {
      for (const entry of slabs.values()) Object.assign(entry, { from: entry.now, grownFrom: entry.grown });
    },
    /** The rails at the plan or at the script. A `zoom` below 1 leaves room around them. */
    railShot(step: 0 | 1, frames: Frames, size: Size, zoom = 1): Shot | null {
      if (!sizes) return null;
      const block = railBlock(step === 0 ? sizes.name : sizes.command);
      const [angle, align] = step === 0 ? [PLAN, { x: 0.3, y: 0.5 }] : [SCRIPT, { x: 0.35, y: 0.5 }];
      const closest = frameShot(angle, block, frames[step], size, size.width / 15, align);
      return zoom < 1 ? frameShot(angle, block, frames[step], size, closest.pitch * zoom, align) : closest;
    },
    shots(frames: Frames, size: Size): Shot[] {
      const [atPlan, atScript] = [this.railShot(0, frames, size), this.railShot(1, frames, size)];
      if (!sizes || !atPlan || !atScript) return [];
      const { columns, rows } = sizes;
      const [, , ready, press] = frames;
      const deck: Block = { left: -columns / 2 - 0.4, right: columns / 2 + 0.4, far: deckAt - rows / 2 - 0.8, near: deckAt + rows / 2 + 0.4, height: 0.4 };
      const last: Block = { left: enter.x - enter.width / 2 - 0.2, right: enter.x + enter.width / 2 + 0.4, far: enter.z - 1, near: deckAt + rows / 2 + 0.4, height: 0.4, open: true };
      const [straight, turned] = [-9, 8].map((turn) => frameShot({ tilt: 38, turn }, last, press, size, size.width / 7, { x: 0.94, y: 0.75 })) as [Shot, Shot];
      return [
        atPlan,
        atScript,
        frameShot({ tilt: 47, turn: 11 }, deck, ready, size, size.width / 10, { x: 0.7, y: 0.5 }),
        // Turned the other way it leaves more room for the text, which a low window needs.
        straight.pitch * 1.25 < turned.pitch ? turned : straight,
      ];
    },
    /** Where the key of an app is, at a point of the story, and from 0 to 1 how free it is to go another way. Null for keys that stay where they are. */
    keyAt(app: number, progress: number, home: { x: number; z: number }) {
      const way = ways.get(app);
      if (!way) return null;
      const { order, name, command, deck } = way;
      const leg = (t: number, spread: number) => clamp(t * (1 + spread) - spread * order);
      if (progress <= 1 && name) {
        const t = leg(progress, 0.7);
        const over = Math.sin(Math.PI * t);
        return { x: mix(home.x, name.x, smooth(t)), z: mix(home.z, name.z, smooth(t)), y: over * 3.4, spin: over, loose: clamp(over * 4.5) };
      }
      if (progress <= 2 && name && command) {
        const t = smooth(progress - 1);
        return { x: mix(name.x, command.x, t), z: mix(name.z, command.z, t), y: 0, spin: 0, loose: 0 };
      }
      const start = command ?? home;
      const t = leg(progress - 2, 0.35);
      const over = Math.sin(Math.PI * t);
      return { x: mix(start.x, deck.x, smooth(t)), z: mix(start.z, deck.z, smooth(t)), y: over * 1.6, spin: over * 0.35, loose: clamp(over * 3) };
    },
    /** Puts everything else where it is at a point of the story. */
    place(progress: number, settled: number) {
      group.visible = progress > 0;
      if (!group.visible) return;
      const toCommands = smooth(progress - 1);
      // The case is closed before the last keys come down on it.
      const toDeck = smooth((progress - 2) / 0.74);
      const shown = new Set<string>();
      for (const [index, rail] of rails.entries()) {
        const entry = slabs.get(rail.source);
        if (!entry) continue;
        shown.add(rail.source);
        const goal = mixFloor(mixFloor(rail.name, rail.command, toCommands), rail.slice, toDeck);
        entry.now = mixFloor(entry.from, goal, settled);
        entry.grown = mix(entry.grownFrom, 1, settled);
        entry.slab.set(entry.now, entry.grown);
        for (const { words, step, name, command, rail: on } of texts) {
          if (on !== index) continue;
          const fade = step === "name" ? 1 - toCommands * 2 : step === "commands" ? toCommands * 2 - 1 : 1;
          words.mesh.material.opacity = clamp(fade) * clamp(1 - toDeck * 5) * clamp(settled * 2 - 1);
          words.mesh.visible = words.mesh.material.opacity > 0.01;
          const [from, to] = [name ?? command, command ?? name];
          if (from && to) words.mesh.position.set(mix(from.x, to.x, toCommands), 0.006, mix(from.z, to.z, toCommands));
        }
      }
      for (const [source, entry] of slabs) {
        if (shown.has(source)) continue;
        entry.now = entry.from;
        entry.grown = mix(entry.grownFrom, 0, settled);
        entry.slab.set(entry.now, entry.grown);
      }
      // Plain keys wait inside the case until it is closed.
      const up = (order: number) => riseOf(progress, order);
      for (const { mesh, order } of plain) {
        const out = up(order);
        mesh.visible = out > 0;
        mesh.position.y = (out - 1) * SUNK;
      }
      if (enter.mesh) {
        const out = up(1);
        enter.mesh.visible = out > 0;
        enter.mesh.position.set(enter.x, (out - 1) * SUNK + enter.y, enter.z);
      }
    },
    /** Lets Enter move by itself. True while it does. */
    spring(step: number): boolean {
      const off = enter.goal - enter.y;
      if (Math.abs(off) < 0.001 && Math.abs(enter.speed) < 0.01) {
        const moved = enter.y !== enter.goal;
        enter.y = enter.goal;
        enter.speed = 0;
        return moved;
      }
      enter.speed += (off * 420 - enter.speed * 24) * step;
      enter.y += enter.speed * step;
      return true;
    },
    enter,
    dispose() {
      clear();
      for (const geometry of geometries.values()) geometry.dispose();
      for (const { slab } of slabs.values()) slab.mesh.geometry.dispose();
      for (const material of [caseMaterial, plainMaterial, enterMaterial]) material.dispose();
    },
  };
}
