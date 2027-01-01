import { Color, Group, MeshStandardMaterial, type Scene } from "three";
import type { Typist } from "./author";
import { KEY_HEIGHT } from "./key-shape";
import { type Block, FOOT } from "./pose";
import { outside, type Spot } from "./spots";
import { smooth } from "./tale";
import { cable, cup, looseKeys, penguin, stick, STICK_TOP, type Thing, WING } from "./things";
import { forgetWords, printWords, type Words } from "./words";

/*
 * What makes the floor a desk: a cup, loose keys, a cable, the stick with the
 * new system, and a small penguin that hops along with the story. Everything but
 * the penguin and the stick has the color of the floor, so that the keys stay
 * the only colored thing.
 */

export interface DecorPlaces {
  /** At the plan and at the script. */
  penguin: readonly [Spot, Spot];
  cup: Spot | null;
  stick: Spot | null;
  keys: Spot | null;
  /** The small keyboard, for its cable. */
  deck: Block;
  /** What the penguin stands on at the end. */
  perch: Spot;
}

interface Point extends Spot {
  y: number;
}

/** What the penguin has to know about the camera to stay in the picture. */
export interface Eye {
  /** Where a point is in the window at a step of the story. */
  seen: (step: number, point: Point) => { x: number; y: number };
  /** Where a point is right now. */
  now: (point: Point) => { x: number; y: number };
  /** The lowest place in the window for something that has to be seen. */
  readonly floor: number;
  /** What is under a place in the window right now, at some height. */
  under: (place: { x: number; y: number }, height: number) => Spot;
}

/** About how far the penguin gets with one hop, and how high. */
const HOP = { length: 4, height: 1 };
/** Where it looks when it rests: a little to the side. */
const AT_REST = -0.35;
/** Seconds of waving, once somebody points at Enter. */
const WAVING = 1.1;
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
  /** Where it rests at every step. */
  let stops: Point[] = [];
  let walked: { x: number; y: number; z: number } | null = null;
  let left: { x: number; y: number; z: number } | null = null;

  const far = -keyboard.rows / 2 - 1;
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

  const body: Block = { left: -keyboard.columns / 2 - 0.4, right: keyboard.columns / 2 + 0.4, far: -keyboard.rows / 2 - 0.4, near: keyboard.rows / 2 + 0.4, height: KEY_HEIGHT };
  /** What is under a place: the desk, the keyboard, or a case. */
  const groundAt = (spot: Spot, cases: readonly Block[]) =>
    Math.max(...[body, ...cases].map((block) => mix(FOOT, block.height, smooth(1 - (outside(spot, block) - 0.4) / 0.4))));
  /** From 0 to 1 while somebody points at Enter, and for how long already. */
  let [shows, waved] = [0, WAVING];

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
    arrange({ penguin: [atPlan, atScript], cup: forCup, stick: forStick, keys, deck, perch }: DecorPlaces) {
      [mug.goal, drive.goal, loose.goal] = [forCup, forStick, keys];
      const last = { ...perch, y: KEY_HEIGHT };
      stops = [{ ...start, y: KEY_HEIGHT }, { ...atPlan, y: FOOT }, { ...atScript, y: FOOT }, last, last];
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
    /** Shows the way to Enter while somebody points at it. True while it moves. */
    show(on: boolean, step: number): boolean {
      const goal = on ? 1 : 0;
      if (!on) waved = 0;
      else if (waved < WAVING) waved += step;
      const waving = on && waved < WAVING;
      if (shows === goal) return waving;
      shows = Math.abs(goal - shows) < 0.004 ? goal : shows + (goal - shows) * (1 - Math.exp(-step * 11));
      return true;
    },
    lift(y: number) {
      bird.group.position.y = y;
    },
    /** Where it is, for the keys to stay out of its way. */
    get walker() {
      return walked;
    },
    /** `typist` is where it is on the last keyboard. */
    place(told: number, settled: number, cases: readonly Block[], eye: Eye, typist: Typist | null = null) {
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
      // Once the penguin is past it.
      plug?.reach(smooth((told - 2.6) / 0.37));

      if (stops.length === 0) {
        bird.group.position.set(start.x, KEY_HEIGHT, start.z);
        bird.group.rotation.y = AT_REST;
        return;
      }
      const step = Math.min(Math.floor(told), stops.length - (typist ? 1 : 2));
      const here = stops[step];
      const there = step === stops.length - 1 ? typist : stops[step + 1];
      if (!here || !there) return;
      const t = clamp(told - step);
      const far = Math.hypot(there.x - here.x, there.z - here.z);
      // Straight across the window and not across the floor, so that it is always in the picture.
      const pace = t * 0.35 + smooth(t) * 0.65;
      const [begin, end] = [eye.seen(step, here), eye.seen(step + 1, there)];
      const height = mix(here.y, there.y, pace);
      const place = { x: mix(begin.x, end.x, pace), y: mix(begin.y, end.y, pace) };
      // It is on the small keyboard before that stands still, as soon as it can be seen.
      const home = step === 2 ? smooth((t - 0.5) / 0.36) : 0;
      if (home > 0) {
        const goal = eye.now({ ...there, y: height });
        place.x = mix(place.x, goal.x, home);
        place.y = mix(place.y, Math.min(goal.y, eye.floor), home);
      }
      const spot: Spot = far > 0.01 ? eye.under(place, height) : there;
      const hops = Math.max(1, Math.round(far / HOP.length));
      const share = clamp(step === 2 ? t / 0.88 : t) * hops;
      const air = far > 0.01 ? Math.abs(Math.sin(Math.PI * share)) : 0;
      const floorLevel = step === 3 ? KEY_HEIGHT : groundAt(spot, cases);
      const typed = step === 4 && typist ? typist : null;
      const goal: Point = { ...spot, y: floorLevel + air * HOP.height + (typed?.air ?? 0) };
      walked = left && settled < 1 ? { x: mix(left.x, goal.x, settled), y: mix(left.y, goal.y, settled) + Math.sin(Math.PI * settled) * 0.8, z: mix(left.z, goal.z, settled) } : goal;
      bird.group.position.set(walked.x, walked.y, walked.z);
      // Rests with an eye on the keys, and looks where it goes.
      const going = far > 0.01 ? Math.min(1, Math.sin(Math.PI * clamp(step === 2 ? t / 0.9 : t)) * 3) : 0;
      const heading = Math.atan2(there.x - here.x, there.z - here.z) * 0.7;
      bird.group.rotation.set(0, mix(mix(AT_REST, 0.5, shows) * (1 - Math.min(1, (typed?.air ?? 0) * 2)) + (typed?.heading ?? 0), heading, going), (Math.floor(share) % 2 === 0 ? 1 : -1) * air * 0.12);
      const [one, other] = bird.wings;
      const wave = Math.sin((waved / WAVING) * Math.PI * 6) * (1 - clamp(waved / WAVING)) * 0.45;
      const flap = Math.max(air, typed?.air ?? 0) * 0.7;
      one.rotation.z = -WING - flap;
      other.rotation.z = mix(WING + flap, 1.2 + wave, shows);
    },
    dispose() {
      if (name) forgetWords(name.words);
    },
  };
}
