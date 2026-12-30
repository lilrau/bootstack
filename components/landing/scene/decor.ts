import { Color, Group, MeshStandardMaterial, type Scene } from "three";
import { KEY_HEIGHT } from "./key-shape";
import { type Block, FOOT } from "./pose";
import type { Spot } from "./spots";
import { smooth } from "./tale";
import { cable, cup, looseKeys, penguin, stick, STICK_TOP, type Thing } from "./things";
import { forgetWords, printWords, type Words } from "./words";

/*
 * What makes the floor a desk: a cup, loose keys, a cable, the stick with the
 * new system, and a small penguin that hops along with the story. Everything but
 * the penguin and the stick has the color of the floor, so that the keys stay
 * the only colored thing.
 */

export interface DecorPlaces {
  /** At the plan and at the script. Null when there is no room for the penguin. */
  penguin: readonly [Spot | null, Spot | null];
  cup: Spot | null;
  stick: Spot | null;
  keys: Spot | null;
  /** What stands in the way at the plan and at the script. */
  rails: readonly [readonly Block[], readonly Block[]];
  /** The small keyboard, for its cable. */
  deck: Block;
  /** What the penguin stands on at the end. */
  perch: Spot;
}

const HOPS = 7;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const mix = (from: number, to: number, t: number) => from + (to - from) * t;

interface Placed {
  thing: Thing;
  /** Null when there is no room for it. */
  goal: Spot | null;
  from: Spot | null;
  at: Spot | null;
}

export function createDecor({ scene, keyboard, start, colors, font }: { scene: Scene; keyboard: { columns: number; rows: number }; /** What the penguin stands on at first. */ start: Spot; colors: { case: string; ink: string }; font: string }) {
  const group = new Group();
  scene.add(group);
  const tone = new MeshStandardMaterial({ roughness: 0.9 });
  const cord = new MeshStandardMaterial({ color: colors.case, roughness: 0.9 });
  let floor: Color | null = null;

  const placed = (thing: Thing): Placed => {
    group.add(thing.group);
    return { thing, goal: null, from: null, at: null };
  };
  const [mug, drive, loose] = [placed(cup(tone)), placed(stick()), placed(looseKeys(tone))];
  const still = [mug, drive, loose];
  mug.thing.group.rotation.y = -0.5;
  drive.thing.group.rotation.y = 0.16;
  loose.thing.group.rotation.y = 0.9;
  const bird = penguin();
  group.add(bird.group);
  const first = { ...start, y: KEY_HEIGHT };
  let stops = [first, first];
  const body: Block = { left: -keyboard.columns / 2 - 0.4, right: keyboard.columns / 2 + 0.4, far: -keyboard.rows / 2 - 0.4, near: keyboard.rows / 2 + 0.4, height: KEY_HEIGHT };
  let hurdles: readonly [readonly Block[], readonly Block[]] = [[], []];
  let walked: { x: number; y: number; z: number } | null = null;
  let left: { x: number; y: number; z: number } | null = null;

  const far = -keyboard.rows / 2 - 1;
  const onFloor = (spot: Spot) => ({ ...spot, y: FOOT });
  const lead = cable(cord, [
    [keyboard.columns * 0.3, FOOT + 0.45, far + 1],
    [keyboard.columns * 0.3, FOOT + 0.3, far - 0.8],
    [keyboard.columns * 0.33, FOOT + 0.17, far - 2.1],
    [keyboard.columns * 0.42, FOOT + 0.17, far - 2.2],
    [keyboard.columns * 0.52, FOOT + 0.17, far - 1.3],
    [keyboard.columns * 0.66, FOOT + 0.17, far - 2.4],
    [keyboard.columns * 1.1, FOOT + 0.17, far - 9],
  ]);
  group.add(lead.mesh);
  let plug: ReturnType<typeof cable> | null = null;
  let name: { text: string; words: Words } | null = null;

  /** What is under the penguin on its way: the desk, or keys to hop over. */
  const groundAt = (x: number, z: number, over: readonly Block[]) => {
    // Up before it gets there, and down once it is past.
    const near = Math.max(...over.map((block) => Math.min(x - block.left, block.right - x, z - block.far, block.near - z)));
    return mix(FOOT, KEY_HEIGHT + 0.1, smooth((near + 1.2) / 0.8));
  };

  return {
    bulks: { penguin: bird.bulk, cup: mug.thing.bulk, stick: drive.thing.bulk, keys: loose.thing.bulk },
    /** The color of the floor. The first one is there at once. */
    tint(color: string) {
      floor = new Color(color).lerp(new Color("#ffffff"), 0.1);
      if (tone.userData.painted) return;
      tone.color.copy(floor);
      tone.userData.painted = true;
    },
    /** Goes on to the color. True while it does. */
    paint(step: number): boolean {
      if (!floor || tone.color.equals(floor)) return false;
      const off = Math.abs(tone.color.r - floor.r) + Math.abs(tone.color.g - floor.g) + Math.abs(tone.color.b - floor.b);
      if (off < 0.004) tone.color.copy(floor);
      else tone.color.lerp(floor, 1 - Math.exp(-step * 6));
      return true;
    },
    label(text: string) {
      if (name?.text === text) return;
      if (name) forgetWords(name.words);
      const words = printWords(text, `800 $ ${font}`, 0.56, colors.ink);
      const scale = Math.min(1, 2 / words.width);
      words.mesh.scale.setScalar(scale);
      words.mesh.position.set(-0.38 - (words.width * scale) / 2, STICK_TOP + 0.004, 0);
      drive.thing.group.add(words.mesh);
      name = { text, words };
    },
    arrange({ penguin: [atPlan, atScript], cup: forCup, stick: forStick, keys, rails, deck, perch }: DecorPlaces) {
      [mug.goal, drive.goal, loose.goal] = [forCup, forStick, keys];
      hurdles = rails;
      const last = { ...perch, y: KEY_HEIGHT };
      // With no room at the rails it stays on the keyboard, or is already on the next one.
      stops = [first, atPlan ? onFloor(atPlan) : first, atScript ? onFloor(atScript) : last, last, last];
      plug?.mesh.geometry.dispose();
      plug?.mesh.removeFromParent();
      // It comes from behind the window and ends in the small keyboard.
      plug = cable(cord, [
        [deck.right + 26, FOOT + 0.17, deck.far - 13],
        [deck.right + 9, FOOT + 0.17, deck.far - 5],
        [deck.right + 1, FOOT + 0.17, deck.far - 1.6],
        [deck.right - 2.4, FOOT + 0.17, deck.far - 1.9],
        [deck.right - 3, FOOT + 0.3, deck.far - 0.8],
        [deck.right - 3, FOOT + 0.45, deck.far + 0.8],
      ]);
      group.add(plug.mesh);
    },
    /** From where things go to their new places. */
    depart() {
      for (const entry of still) entry.from = entry.at;
      left = walked;
    },
    /** `cheer` is how high Enter stands out. */
    place(told: number, settled: number, cheer: number) {
      for (const entry of still) {
        const { goal, from, thing } = entry;
        // What gets no place, or gets one again, sinks into the floor and comes out of it.
        const grown = (goal ? (from ? 1 : settled) : 0) || (from && settled < 1 ? 1 - settled : 0);
        entry.at = goal && from ? { x: mix(from.x, goal.x, settled), z: mix(from.z, goal.z, settled) } : (goal ?? (settled < 1 ? from : null));
        thing.group.visible = grown > 0.01 && !!entry.at;
        if (!entry.at) continue;
        const hop = goal && from ? Math.sin(Math.PI * settled) * Math.min(1, Math.hypot(goal.x - from.x, goal.z - from.z) * 0.2) : 0;
        thing.group.position.set(entry.at.x, FOOT + hop, entry.at.z);
        thing.group.scale.setScalar(Math.max(0.01, grown));
      }
      plug?.reach(smooth((told - 2.25) / 0.6));

      const step = Math.min(Math.floor(told), stops.length - 2);
      const [here, there] = [stops[step], stops[step + 1]];
      if (!here || !there) return;
      const t = clamp(told - step);
      const way = smooth(t);
      const [x, z] = [mix(here.x, there.x, way), mix(here.z, there.z, way)];
      const moves = Math.hypot(there.x - here.x, there.z - here.z) > 0.01;
      const air = moves ? Math.abs(Math.sin(Math.PI * HOPS * way)) : 0;
      const ends = Math.sin(Math.PI * way);
      const level = mix(here.y, there.y, smooth((t - 0.8) / 0.2));
      // Only on the way. Where it rests there is nothing under it.
      const base = mix(level, Math.max(level, groundAt(x, z, [body, ...hurdles[step === 0 ? 0 : 1]])), Math.min(1, ends * 8));
      const goal = { x, y: base + air * 1.1 * Math.min(1, ends * 4) + Math.max(0, cheer) * 4, z };
      walked = left && settled < 1 ? { x: mix(left.x, goal.x, settled), y: mix(left.y, goal.y, settled) + Math.sin(Math.PI * settled) * 0.8, z: mix(left.z, goal.z, settled) } : goal;
      bird.group.position.set(walked.x, walked.y, walked.z);
      // Rests with an eye on the keys, and looks where it goes.
      const heading = Math.atan2(there.x - here.x, there.z - here.z);
      bird.group.rotation.set(0, mix(-0.35, heading, moves ? Math.min(1, ends * 1.6) : 0), moves ? Math.sin(Math.PI * HOPS * way) * 0.14 * Math.min(1, ends * 4) : 0);
    },
    dispose() {
      if (name) forgetWords(name.words);
    },
  };
}
