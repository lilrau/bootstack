import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { KEY_HEIGHT } from "./key-shape";

export interface Pose {
  /** Where the middle of the keyboard is on the canvas, in CSS pixels from its center. */
  x: number;
  y: number;
  /** Width of a key in the middle, in CSS pixels. */
  pitch: number;
  /** 0 looks straight down, 90 along the desk. In degrees, like `turn`. */
  tilt: number;
  turn: number;
}

/** The window. A canvas that goes on below it shows more of the same picture, and does not change the perspective. */
export interface Size {
  width: number;
  height: number;
}

export const FIELD_OF_VIEW = 26;
const RADIANS = Math.PI / 180;

export const distanceOf = (size: Size) => size.height / 2 / Math.tan((FIELD_OF_VIEW / 2) * RADIANS);

/** From the keyboard to the eye. `pan` moves it along its own length, so that its far edge stays on the same line. */
export function placeOf(pose: Pose, size: Size, pan = 0): Matrix4 {
  const turned = new Quaternion().setFromEuler(new Euler((90 - pose.tilt) * RADIANS, -pose.turn * RADIANS, 0));
  const along = new Vector3(1, 0, 0).applyQuaternion(turned);
  const at = new Vector3(pose.x, -pose.y, -distanceOf(size)).addScaledVector(along, pan / along.x);
  // The tops of the keys are what has the size of the pose.
  return new Matrix4().compose(at, turned, new Vector3().setScalar(pose.pitch)).multiply(new Matrix4().makeTranslation(0, -KEY_HEIGHT, 0));
}

/** Where a point of the keyboard is on the canvas, in CSS pixels. */
export function projectBy(place: Matrix4, size: Size, point: Vector3) {
  const seen = point.clone().applyMatrix4(place);
  const scale = distanceOf(size) / -seen.z;
  return { x: size.width / 2 + seen.x * scale, y: size.height / 2 - seen.y * scale };
}

/**
 * The highest place where nothing of the keyboard covers the text above it.
 * `left` is where its far left corner goes, `texts` are the lower corners of what
 * has to stay readable, and all of them are in CSS pixels of the canvas.
 */
export function under(angle: Pick<Pose, "pitch" | "tilt" | "turn">, size: Size, keyboard: { columns: number; rows: number }, left: number, texts: readonly { x: number; y: number }[]): Pose {
  // As high as a key that stands out, because the far row may have some.
  const corners = [-1, 1].map((side) => new Vector3((side * (keyboard.columns + 0.75)) / 2, KEY_HEIGHT + 0.6, -(keyboard.rows + 0.75) / 2));
  const pose: Pose = { ...angle, x: 0, y: 0 };
  // Moving the keyboard changes the perspective a little, so this comes closer in a few steps.
  for (let step = 0; step < 8; step += 1) {
    const place = placeOf(pose, size);
    const [from, to] = corners.map((corner) => projectBy(place, size, corner));
    if (!from || !to) break;
    const slope = (to.y - from.y) / (to.x - from.x);
    pose.x += left - from.x;
    const covered = texts.map(({ x, y }) => y - (from.y + slope * (Math.max(x, left) - left)));
    pose.y += Math.max(...covered);
  }
  return pose;
}

/**
 * The largest keyboard that fits between the text and what is under it, with
 * every app in view. `floor` are the places its near row of apps has to stay above.
 */
export function between(
  angle: Pick<Pose, "tilt" | "turn">,
  size: Size,
  keyboard: { columns: number; rows: number },
  left: number,
  texts: readonly { x: number; y: number }[],
  floor: readonly { x: number; y: number }[],
  [smallest, largest]: readonly [number, number],
): Pose {
  const fits = (pose: Pose) => {
    const place = placeOf(pose, size);
    // The last row has no apps, so it may go behind the distros.
    const ends = [-1, 1].map((side) => new Vector3((side * keyboard.columns) / 2, 0, keyboard.rows / 2 - 1));
    // So large that it goes past the eye, where its place in the window means nothing.
    if (ends.some((end) => end.clone().applyMatrix4(place).z >= 0)) return false;
    const [from, to] = ends.map((end) => projectBy(place, size, end));
    if (!from || !to) return false;
    return floor.every(({ x, y }) => from.y + ((to.y - from.y) / (to.x - from.x)) * (x - from.x) <= y);
  };
  const at = (pitch: number) => under({ ...angle, pitch }, size, keyboard, left, texts);
  let [low, high] = [smallest, largest];
  if (fits(at(high))) return at(high);
  for (let step = 0; step < 12; step += 1) {
    const middle = (low + high) / 2;
    if (fits(at(middle))) low = middle;
    else high = middle;
  }
  return at(low);
}

/** How far the keyboard can slide to each side: until its end is in view, and not at all if it already is. */
export function slideLimits(pose: Pose, size: Size, keyboard: { columns: number; rows: number }) {
  const margin = Math.min(48, size.width * 0.05);
  const endAt = (side: -1 | 1, pan: number) => {
    const place = placeOf(pose, size, pan);
    const ends = [-1, 1].map((near) => projectBy(place, size, new Vector3((side * (keyboard.columns + 0.75)) / 2, KEY_HEIGHT, (near * (keyboard.rows + 0.75)) / 2)).x);
    return side * Math.max(...ends.map((x) => x * side));
  };
  const panTo = (side: -1 | 1, goal: number) => {
    let pan = 0;
    // What is near moves faster than what is far, so this takes a few steps.
    for (let step = 0; step < 6; step += 1) {
      const now = endAt(side, pan);
      pan += (goal - now) / (endAt(side, pan + 1) - now);
    }
    return pan;
  };
  return { most: Math.max(0, panTo(-1, margin)), least: Math.min(0, panTo(1, size.width - margin)) };
}

/** How far down the keyboard reaches on the canvas, wherever it slides to. */
export function lowest(pose: Pose, size: Size, keyboard: { columns: number; rows: number }): number {
  const place = placeOf(pose, size);
  const [from, to] = [-1, 1].map((side) => projectBy(place, size, new Vector3((side * (keyboard.columns + 0.75)) / 2, -0.95, (keyboard.rows + 0.75) / 2)));
  if (!from || !to) return 0;
  // Sliding goes along the near edge, so its line is what counts, from one side of the canvas to the other.
  const at = (x: number) => from.y + ((to.y - from.y) / (to.x - from.x)) * (x - from.x);
  return Math.max(at(0), at(size.width));
}

/** A pose of the camera around some other point of the floor than the middle of the keyboard. */
export interface Shot extends Pose {
  /** The point that `x` and `y` are about. */
  at: { x: number; z: number };
}

export const placeShot = (shot: Shot, size: Size, pan = 0): Matrix4 => placeOf(shot, size, pan).multiply(new Matrix4().makeTranslation(-shot.at.x, 0, -shot.at.z));

const blend = (from: number, to: number, t: number) => from + (to - from) * t;

export function mixShots(from: Shot, to: Shot, t: number): Shot {
  const mix = (key: "x" | "y" | "pitch" | "tilt" | "turn") => blend(from[key], to[key], t);
  return { x: mix("x"), y: mix("y"), pitch: mix("pitch"), tilt: mix("tilt"), turn: mix("turn"), at: { x: blend(from.at.x, to.at.x, t), z: blend(from.at.z, to.at.z, t) } };
}

/** A piece of the floor, and how high the things on it are. */
export interface Block {
  left: number;
  right: number;
  far: number;
  near: number;
  height: number;
  /** Only a part of something that goes on to the left. */
  open?: boolean;
}

/** The things on the floor are pieces of a case, and this is how deep it is. */
export const FOOT = -0.95;
const cornersOf = ({ left, right, far, near, height }: Block) => [left, right].flatMap((x) => [far, near].flatMap((z) => [FOOT, height].map((y) => new Vector3(x, y, z))));

/** The lower edge of something above, or the upper edge of something below. */
export interface Edge {
  left: number;
  right: number;
  y: number;
}

/** The part of the window that a picture may fill. Things reach into it from above and from below. */
export interface Frame {
  left: number;
  right: number;
  above: readonly Edge[];
  below: readonly Edge[];
}

/** Where a block is in the window: its sides, and how far it is from what is above and below it. Null when a part of it is behind the eye. */
export function seenAs(shot: Shot, size: Size, block: Block, frame: Frame) {
  const place = placeShot(shot, size);
  const corners = cornersOf(block);
  if (corners.some((corner) => corner.clone().applyMatrix4(place).z > -1)) return null;
  const spots = corners.map((corner) => projectBy(place, size, corner));
  const [left, right] = [Math.min(...spots.map(({ x }) => x)), Math.max(...spots.map(({ x }) => x))];
  const lineOf = (z: number, y: number) => {
    const [from, to] = [block.left, block.right].map((x) => projectBy(place, size, new Vector3(x, y, z)));
    return (x: number) => (from && to ? from.y + ((to.y - from.y) / (to.x - from.x)) * (x - from.x) : 0);
  };
  const [far, near] = [lineOf(block.far, block.height), lineOf(block.near, FOOT)];
  const start = block.open ? -Infinity : left;
  /** The smallest distance to the edges that are over or under the block. */
  const room = (edges: readonly Edge[], distance: (x: number, y: number) => number) =>
    Math.min(...edges.filter((edge) => edge.left < right && edge.right > start).flatMap((edge) => [Math.max(edge.left, start), Math.min(edge.right, right)].map((x) => distance(x, edge.y))));
  return { left, right, above: room(frame.above, (x, y) => far(x) - y), below: room(frame.below, (x, y) => y - near(x)) };
}

/**
 * The closest shot from an angle that keeps a block inside a frame. `align` says
 * where it goes when there is room left: 0 is left and top, 1 right and bottom.
 */
export function frameShot(angle: Pick<Pose, "tilt" | "turn">, block: Block, frame: Frame, size: Size, largest: number, align: { x: number; y: number }): Shot {
  const at = { x: (block.left + block.right) / 2, z: (block.far + block.near) / 2 };
  const width = frame.right - frame.left;
  const shoot = (pitch: number): { shot: Shot; fits: boolean } => {
    const shot: Shot = { ...angle, pitch, x: 0, y: 0, at };
    let seen: ReturnType<typeof seenAs> = null;
    // Moving it changes the perspective a little, so this comes closer in a few steps.
    for (let step = 0; step < 14; step += 1) {
      seen = seenAs(shot, size, block, frame);
      if (!seen) return { shot, fits: false };
      shot.x += frame.left + (width - (seen.right - seen.left)) * align.x - seen.left;
      shot.y += (seen.above + seen.below) * align.y - seen.above;
    }
    return { shot, fits: !!seen && seen.right - seen.left <= width + 0.5 && seen.above + seen.below >= -0.5 };
  };
  let [low, high] = [4, largest];
  if (shoot(high).fits) return shoot(high).shot;
  for (let step = 0; step < 14; step += 1) {
    const middle = (low + high) / 2;
    if (shoot(middle).fits) low = middle;
    else high = middle;
  }
  return shoot(low).shot;
}
