import { Color, Group, Mesh, MeshStandardMaterial, type Scene } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { CONTACT, layoutAuthor, LETTER } from "../story/author-layout";
import { KEY_HEIGHT, keyGeometry } from "./key-shape";
import { type Block, FOOT, type Frame, frameShot, type Shot, type Size } from "./pose";
import { cable } from "./things";
import { forgetWords, printWords, type Words } from "./words";

/*
 * The last keyboard of the story belongs to who made all this. The penguin
 * types the name on it, and every letter that was typed lights up like a key
 * that was picked. After that the letters are for whoever wants to play.
 */

type Paint = readonly [cap: string, legend: string];

interface AuthorOptions {
  scene: Scene;
  light: boolean;
  name: string;
  contacts: readonly string[];
  font: string;
  colors: { case: string; plain: Paint; enter: Paint; letters: readonly Paint[] };
}

/** Where the penguin is while it types. */
export interface Typist {
  x: number;
  y: number;
  z: number;
  /** Over the keys. */
  air: number;
  heading: number;
}

/** The top of a letter. */
export const TOP = KEY_HEIGHT * LETTER;
/** How far a typed letter stands out, how far a pressed one goes down, and a pointed one comes up. */
const TYPED = 0.34;
const PRESSED = -0.42;
const POINTED = 0.16;
/** Seconds of a hop to the next key, and to the next line. */
const NEXT = 0.21;
const LINE = 0.46;
/** Room in the case behind the far row, for keys that stand out. */
const RIM = 0.7;
const EDGE = 0.45;

interface Key {
  mesh: Mesh<ReturnType<typeof keyGeometry>, MeshStandardMaterial>;
  words: Words | null;
  x: number;
  z: number;
  y: number;
  speed: number;
  /** Which color comes next. Null for one that nobody typed yet. */
  color: number | null;
  cap: Color;
  legend: Color;
}

export function createAuthor({ scene, light, name, contacts, font, colors }: AuthorOptions) {
  const board = layoutAuthor(name, contacts.length);
  const group = new Group();
  group.visible = false;
  scene.add(group);

  const body = new Mesh(new RoundedBoxGeometry(board.width + 2 * EDGE, -FOOT, board.depth + 2 * EDGE + RIM, 6, 0.32), new MeshStandardMaterial({ color: colors.case, roughness: 0.85 }));
  body.position.set(0, FOOT / 2, -RIM / 2);
  body.castShadow = body.receiveShadow = true;
  const far = -board.depth / 2 - EDGE - RIM;
  const cord = cable(new MeshStandardMaterial({ color: colors.case, roughness: 0.9 }), [
    [board.width * 0.3, FOOT + 0.45, far + 1],
    [board.width * 0.3, FOOT + 0.3, far - 0.6],
    [board.width * 0.36, FOOT + 0.17, far - 1.7],
    [board.width * 0.55, FOOT + 0.17, far - 1.5],
    [board.width * 0.8, FOOT + 0.17, far - 2.6],
    [board.width * 1.6, FOOT + 0.17, far - 8],
  ]);
  group.add(body, cord.mesh);

  const cast = (place: { x: number; z: number; width: number }, size: number, [cap, legend]: Paint, text: string, height: number): Key => {
    const mesh = new Mesh(keyGeometry(place.width, light ? 3 : 6), new MeshStandardMaterial({ color: cap, roughness: 0.7 }));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.scale.setScalar(size);
    mesh.position.set(place.x, 0, place.z);
    // Printed larger than it is, because nothing else on a key gets this large in the window.
    const words = text ? printWords(text, `800 $ ${font}`, height * 2, "#ffffff") : null;
    if (words) {
      const scale = Math.min(0.5, (place.width - 0.42) / words.width);
      words.mesh.scale.setScalar(scale);
      words.mesh.position.set((-words.width * scale) / 2, KEY_HEIGHT + 0.003, 0.02);
      words.mesh.material.color.set(legend);
      mesh.add(words.mesh);
    }
    group.add(mesh);
    return { mesh, words, x: place.x, z: place.z, y: 0, speed: 0, color: null, cap: new Color(cap), legend: new Color(legend) };
  };
  const letters = board.letters.map((key) => cast(key, LETTER, colors.plain, key.letter, 0.74));
  const links = board.contacts.map((key, index) => cast(key, CONTACT, index === 0 ? colors.enter : colors.plain, contacts[index] ?? "", 0.33));
  cast(board.perch, LETTER, colors.plain, "", 0);

  /** The keys the penguin hops on, with the time at which it is there. */
  const way = [...board.letters, board.perch].reduce<{ x: number; z: number; time: number }[]>((stops, { x, z }) => {
    const before = stops.at(-1);
    const wide = before && Math.hypot(x - before.x, z - before.z) > LETTER * 1.1;
    return [...stops, { x, z, time: before ? before.time + (wide ? LINE : NEXT) : 0.12 }];
  }, []);
  const end = way.at(-1)?.time ?? 0;
  /** Seconds since the penguin came to the first key. Null before that. */
  let clock: number | null = null;
  let pointed: number | null = null;
  const held = new Set<number>();
  const how = links.map(() => 0);

  const shine = (key: Key, color: number) => {
    const [cap = "#fff", legend = "#000"] = colors.letters[color % colors.letters.length] ?? [];
    key.color = color + 1;
    key.cap.set(cap);
    key.legend.set(legend);
  };

  const spring = (key: Key, goal: number, step: number): boolean => {
    if (Math.abs(goal - key.y) < 0.001 && Math.abs(key.speed) < 0.01) {
      const moved = key.y !== goal;
      [key.y, key.speed] = [goal, 0];
      return moved;
    }
    key.speed += ((goal - key.y) * 420 - key.speed * 22) * step;
    key.y += key.speed * step;
    return true;
  };

  return {
    group,
    get block(): Block {
      const { x, z } = group.position;
      return { left: x - board.width / 2, right: x + board.width / 2, far: z - board.depth / 2, near: z + board.depth / 2, height: TOP };
    },
    /** Puts it on the floor in front of the small keyboard, far enough to be out of its picture. */
    put({ far: start, near }: Block) {
      group.position.set(0, 0, near + 8 + (near - start) * 1.3 - far);
    },
    shot(frame: Frame, size: Size): Shot {
      const { x, z } = group.position;
      const block: Block = { left: x - board.width / 2 - EDGE, right: x + board.width / 2 + EDGE, far: z + far, near: z + board.depth / 2 + EDGE, height: 0.5 };
      return frameShot({ tilt: 37, turn: -10 }, block, frame, size, size.width / 6, { x: 0.5, y: 0.5 });
    },
    get typist(): Typist {
      const { x, z } = group.position;
      const time = clock ?? 0;
      const next = way.findIndex((stop) => stop.time > time);
      const [from, to] = [way[Math.max(0, next - 1)], way[next]];
      const last = way.at(-1);
      if (next <= 0 || !from || !to) {
        const rest = next < 0 ? last : way[0];
        return { x: x + (rest?.x ?? 0), y: TOP, z: z + (rest?.z ?? 0), air: 0, heading: 0 };
      }
      const t = (time - from.time) / (to.time - from.time);
      const over = Math.sin(Math.PI * t);
      return { x: x + from.x + (to.x - from.x) * t, y: TOP, z: z + from.z + (to.z - from.z) * t, air: over * (to.time - from.time > NEXT + 0.01 ? 1.5 : 0.75), heading: Math.atan2(to.x - from.x, to.z - from.z) * 0.6 * Math.min(1, over * 2) };
    },
    /** Lets everything on it move. True while it does. */
    step(step: number, there: boolean): boolean {
      let busy = false;
      if (clock === null && there) clock = 0;
      if (clock !== null && clock < end) {
        const before = clock;
        clock = Math.min(end, clock + step);
        for (const [index, key] of letters.entries()) {
          const time = way[index]?.time ?? 0;
          if (before >= time || clock < time) continue;
          shine(key, index);
          // The penguin is light, but it lands on it.
          key.speed = -7;
        }
        busy = true;
      }
      for (const [index, key] of letters.entries()) {
        const goal = held.has(index) ? PRESSED : (key.color === null ? 0 : TYPED) + (pointed === index ? POINTED : 0);
        if (spring(key, goal / LETTER, step)) busy = true;
        const { color } = key.mesh.material;
        if (color.equals(key.cap)) continue;
        busy = true;
        const off = Math.abs(color.r - key.cap.r) + Math.abs(color.g - key.cap.g) + Math.abs(color.b - key.cap.b);
        const amount = off < 0.004 ? 1 : 1 - Math.exp(-step * 16);
        color.lerp(key.cap, amount);
        key.words?.mesh.material.color.lerp(key.legend, amount);
        if (amount < 1) continue;
        color.copy(key.cap);
        key.words?.mesh.material.color.copy(key.legend);
      }
      for (const [index, key] of links.entries()) if (spring(key, how[index] ?? 0, step)) busy = true;
      return busy;
    },
    place(told: number) {
      group.visible = told > 3;
      for (const key of [...letters, ...links]) key.mesh.position.y = key.y * key.mesh.scale.x;
    },
    /** Which letter is at a place on the floor of the keys, or none. */
    letterAt(x: number, z: number): number | null {
      const [left, top] = [x - group.position.x, z - group.position.z];
      const index = board.letters.findIndex((key) => Math.abs(key.x - left) < LETTER / 2 && Math.abs(key.z - top) < LETTER / 2);
      return index < 0 ? null : index;
    },
    point(index: number | null): boolean {
      if (pointed === index) return false;
      pointed = index;
      return true;
    },
    hold(index: number) {
      held.add(index);
    },
    /** A key that comes up again has the next color. */
    release() {
      for (const index of held) {
        const key = letters[index];
        if (key) shine(key, key.color ?? index);
      }
      held.clear();
    },
    /** The letters that a key of a real keyboard writes. */
    lettersOf: (text: string) => board.letters.flatMap(({ letter }, index) => (letter.toLowerCase() === text.toLowerCase() ? [index] : [])),
    /** What the pointer does with a contact. */
    press(index: number, state: "off" | "over" | "down") {
      how[index] = state === "off" ? 0 : state === "over" ? 0.12 : -0.28;
    },
    get welcomes() {
      return how.some((goal) => goal !== 0);
    },
    /** The contacts, for the links that lie over them. */
    links: board.contacts.map(({ x, z, width }) => ({ x, z, width: width * CONTACT, depth: CONTACT, height: KEY_HEIGHT * CONTACT })),
    dispose() {
      for (const { words } of [...letters, ...links]) if (words) forgetWords(words);
    },
  };
}
