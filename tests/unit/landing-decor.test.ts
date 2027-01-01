import { Scene, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { createDecor, type Eye } from "../../components/landing/scene/decor";
import { KEY_HEIGHT } from "../../components/landing/scene/key-shape";
import { FOOT } from "../../components/landing/scene/pose";

/** Looks straight down from a place that moves along with the story, one unit per pixel. */
const eyeAt = (told: number): Eye => {
  const middle = (step: number) => step * 30;
  return {
    seen: (step, { x, z }) => ({ x, y: z - middle(step) }),
    now: ({ x, z }) => ({ x, y: z - middle(told) }),
    floor: 9,
    under: ({ x, y }) => ({ x, z: y + middle(told) }),
  };
};

function walk() {
  const scene = new Scene();
  const decor = createDecor({ scene, keyboard: { columns: 20, rows: 8 }, start: { x: -5, z: 3 }, colors: { case: "#000", ink: "#fff" }, font: "sans-serif" });
  decor.arrange({ penguin: [{ x: 8, z: 32 }, { x: 9, z: 58 }], cup: null, stick: null, keys: null, deck: { left: -6, right: 6, far: 88, near: 92, height: KEY_HEIGHT }, perch: { x: 1, z: 91 } });
  const at = (told: number) => {
    decor.place(told, 1, [], eyeAt(told));
    return { ...(decor.walker ?? { x: 0, y: 0, z: 0 }) };
  };
  return { at, decor };
}

describe("the penguin", () => {
  it("is where it should be at every step, with its feet on the ground", () => {
    const { at } = walk();
    for (const [told, x, y, z] of [
      [1, 8, FOOT, 32],
      [2, 9, FOOT, 58],
      [3, 1, KEY_HEIGHT, 91],
      [4, 1, KEY_HEIGHT, 91],
    ] as const) {
      const spot = at(told);
      expect(new Vector3(spot.x, spot.y, spot.z).distanceTo(new Vector3(x, y, z)), `step ${told}`).toBeLessThan(0.01);
    }
  });

  it("stays in the picture on the way from one step to the next", () => {
    const { at } = walk();
    for (let told = 0.02; told <= 3; told += 0.02) expect(Math.abs(at(told).z - told * 30), `at ${told.toFixed(2)}`).toBeLessThanOrEqual(10);
  });

  it("goes on to the keyboard of the author, and is on its first key when it starts to type", () => {
    const { at, decor } = walk();
    at(4);
    const top = 1.12;
    const keyboard = { left: -5, right: 5, far: 116, near: 121, height: top };
    const typist = { x: -4, y: top, z: 117, air: 0, heading: 0 };
    for (let told = 4; told <= 5; told += 0.02) {
      decor.place(told, 1, [keyboard], eyeAt(told), typist);
      expect(Math.abs((decor.walker?.z ?? 0) - told * 30), `at ${told.toFixed(2)}`).toBeLessThanOrEqual(35);
    }
    decor.place(5, 1, [keyboard], eyeAt(5), typist);
    expect(decor.walker).toMatchObject({ x: -4, z: 117 });
    expect(decor.walker?.y).toBeCloseTo(top);
    // A hop to the next letter.
    decor.place(5, 1, [keyboard], eyeAt(5), { ...typist, x: -3, air: 0.75 });
    expect(decor.walker?.y).toBeCloseTo(top + 0.75);
  });

  it("stays on its feet while somebody points at Enter", () => {
    const { at, decor } = walk();
    at(3);
    for (let frame = 0; frame < 90; frame += 1) {
      decor.show(true, 1 / 60);
      expect(at(3).y).toBeCloseTo(KEY_HEIGHT);
    }
    // And after waving it stands still, so that nothing has to be drawn.
    for (let frame = 0; frame < 60; frame += 1) decor.show(true, 1 / 60);
    expect(decor.show(true, 1 / 60)).toBe(false);
  });
});
