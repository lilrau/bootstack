import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { type Block, FOOT, type Frame, frameShot, placeShot, projectBy } from "../../components/landing/scene/pose";
import { blockAt, findSpot, outside, type View } from "../../components/landing/scene/spots";

const size = { width: 1440, height: 900 };
const frame: Frame = { left: 48, right: 1370, above: [{ left: 48, right: 900, y: 220 }], below: [{ left: 0, right: 1440, y: 872 }, { left: 620, right: 1410, y: 800 }] };
const rail: Block = { left: 0, right: 12, far: 30, near: 34, height: 0.56 };
const angle = { tilt: 46, turn: -15 };
const view = (blocks: readonly Block[]): View => ({ shot: frameShot(angle, rail, frame, size, 90, { x: 0, y: 0.5 }), frame, blocks });
const cup = { width: 3, depth: 2.2, height: 1.6 };

const seen = ({ shot }: View, { left, right, far, near, height }: Block) => {
  const place = placeShot(shot, size);
  const spots = [left, right].flatMap((x) => [far, near].flatMap((z) => [FOOT, height].map((y) => projectBy(place, size, new Vector3(x, y, z)))));
  return { left: Math.min(...spots.map(({ x }) => x)), right: Math.max(...spots.map(({ x }) => x)), top: Math.min(...spots.map(({ y }) => y)), bottom: Math.max(...spots.map(({ y }) => y)) };
};

describe("room for the small things", () => {
  it("is in the window, next to the wish, and away from the texts and the distros", () => {
    const spot = findSpot(cup, [view([rail])], { x: 0.8, y: 0.6 }, size);
    if (!spot) throw new Error("No room");
    const box = seen(view([]), blockAt(spot, cup));
    expect(box.left).toBeGreaterThan(0);
    expect(box.right).toBeLessThan(frame.right);
    expect(box.bottom).toBeLessThan(800);
    expect(box.top > 220 || box.left > 900).toBe(true);
    expect(Math.hypot((box.left + box.right) / 2 - 0.8 * size.width, box.bottom - 0.6 * size.height)).toBeLessThan(350);
  });

  it("goes somewhere else when the place is taken, and nowhere when all of it is", () => {
    const first = findSpot(cup, [view([rail])], { x: 0.8, y: 0.6 }, size);
    if (!first) throw new Error("No room");
    const second = findSpot(cup, [view([rail, blockAt(first, cup)])], { x: 0.8, y: 0.6 }, size);
    expect(second).not.toEqual(first);
    expect(findSpot(cup, [view([{ left: -40, right: 60, far: 0, near: 60, height: 0.5 }])], { x: 0.8, y: 0.6 }, size)).toBeNull();
  });

  it("keeps off what will come to lie there, although nobody sees it yet", () => {
    const small = { width: 1, depth: 0.9, height: 1.3 };
    const first = findSpot(small, [view([rail])], { x: 0.8, y: 0.6 }, size);
    if (!first) throw new Error("No room");
    const later: Block = { left: first.x - 1, right: first.x + 1, far: first.z - 1, near: first.z + 1, height: 0.5 };
    const second = findSpot(small, [view([rail])], { x: 0.8, y: 0.6 }, size, [later]);
    if (!second) throw new Error("No room");
    expect(outside(second, later)).toBeGreaterThanOrEqual(0.8);
  });
});
