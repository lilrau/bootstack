import { type Matrix4, Vector3 } from "three";
import { type Block, distanceOf, FOOT, type Frame, placeShot, type Shot, type Size } from "./pose";

/* Where the small things around the keyboards go: only where there is nothing to read and nothing to press. */

/** What the camera sees at one moment. */
export interface View {
  shot: Shot;
  frame: Frame;
  /** What nothing may stand in front of or behind. */
  blocks: readonly Block[];
}

/** How much room something takes, in widths of a key. */
export interface Bulk {
  width: number;
  depth: number;
  height: number;
}

export interface Spot {
  x: number;
  z: number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const ROOM = 14;
const STEPS = { across: 44, down: 26 };

const seen = new Vector3();

/** The part of the window that a block covers. Null when a part of it is behind the eye. */
function boxOf(place: Matrix4, size: Size, { left, right, far, near, height }: Block): Box | null {
  const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  const scale = distanceOf(size);
  // This runs thousands of times for one place, so it makes nothing new.
  for (let corner = 0; corner < 8; corner += 1) {
    seen.set(corner & 1 ? left : right, corner & 2 ? FOOT : height, corner & 4 ? far : near).applyMatrix4(place);
    if (seen.z > -1) return null;
    const [x, y] = [size.width / 2 + (seen.x * scale) / -seen.z, size.height / 2 - (seen.y * scale) / -seen.z];
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  }
  return box;
}

/** Long things are seen at an angle, and one box around all of it would take up far too much. */
const sliced = (block: Block): Block[] => {
  const count = Math.max(1, Math.ceil((block.right - block.left)));
  const width = (block.right - block.left) / count;
  return Array.from({ length: count }, (_, index) => ({ ...block, left: block.left + index * width, right: block.left + (index + 1) * width }));
};

/** Everything in the window that has to stay free. */
function takenIn(view: View, place: Matrix4, size: Size): Box[] {
  return [
    ...view.frame.above.map(({ left, right, y }) => ({ left, right, top: -Infinity, bottom: y })),
    ...view.frame.below.map(({ left, right, y }) => ({ left, right, top: y, bottom: Infinity })),
    ...view.blocks.flatMap(sliced).flatMap((block) => boxOf(place, size, block) ?? []),
  ];
}

const meet = (one: Box, other: Box) => one.left < other.right + ROOM && one.right > other.left - ROOM && one.top < other.bottom + ROOM && one.bottom > other.top - ROOM;

export const blockAt = ({ x, z }: Spot, { width, depth, height }: Bulk): Block => ({ left: x - width / 2, right: x + width / 2, far: z - depth / 2, near: z + depth / 2, height: FOOT + height });

/** How far a place is from a block, along the axis where it is farther. Less than 0 inside. */
export const outside = ({ x, z }: Spot, { left, right, far, near }: Omit<Block, "height">) => Math.max(left - x, x - right, far - z, z - near);

/**
 * The free place on the floor that is closest to a wish, which is a share of the
 * window in the first view. In the others it may be out of sight, but not in the
 * way. `solid` is what it may not stand on, seen or not. Null when there is no
 * such place.
 */
export function findSpot(bulk: Bulk, [main, ...others]: readonly [View, ...View[]], wish: { x: number; y: number }, size: Size, solid: readonly Block[] = []): Spot | null {
  const place = placeShot(main.shot, size);
  const back = place.clone().invert();
  const eye = new Vector3().applyMatrix4(back);
  const taken = [main, ...others].map((view) => {
    const from = placeShot(view.shot, size);
    return { view, from, boxes: takenIn(view, from, size) };
  });
  const free = (spot: Spot) =>
    taken.every(({ view, from, boxes }, index) => {
      const box = boxOf(from, size, blockAt(spot, bulk));
      if (!box) return index > 0;
      const inside = box.left > ROOM && box.right < view.frame.right && box.top > 0 && box.bottom < size.height - ROOM;
      return (index > 0 || inside) && !boxes.some((other) => meet(box, other));
    });
  const wishes = Array.from({ length: STEPS.across * STEPS.down }, (_, index) => {
    const [x, y] = [((index % STEPS.across) + 0.5) / STEPS.across, (Math.floor(index / STEPS.across) + 0.5) / STEPS.down];
    return { x, y, off: Math.hypot((x - wish.x) * size.width, (y - wish.y) * size.height) };
  }).sort((one, other) => one.off - other.off);
  for (const { x, y } of wishes) {
    const through = new Vector3((x - 0.5) * size.width, (0.5 - y) * size.height, -distanceOf(size)).applyMatrix4(back).sub(eye);
    const far = (FOOT - eye.y) / through.y;
    // Over the horizon.
    if (!(far > 0)) continue;
    const spot = { x: eye.x + through.x * far, z: eye.z + through.z * far };
    if (!solid.some((block) => outside(spot, block) < 0.8) && free(spot)) return spot;
  }
  return null;
}
