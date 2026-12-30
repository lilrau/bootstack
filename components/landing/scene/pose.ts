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
