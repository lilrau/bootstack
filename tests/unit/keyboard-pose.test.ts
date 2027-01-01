import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { KEY_HEIGHT } from "../../components/landing/scene/key-shape";
import { between, frameShot, lowest, placeOf, projectBy, seenAs, slideLimits, under } from "../../components/landing/scene/pose";

const KEYBOARD = { columns: 32, rows: 9 };
const FAR = (KEYBOARD.rows + 0.75) / 2;
const END = (KEYBOARD.columns + 0.75) / 2;

describe("where the 3D keyboard stands", () => {
  it("is measured in CSS pixels when it lies flat, so that it covers the flat keyboard", () => {
    const size = { width: 1440, height: 947 };
    const place = placeOf({ x: 30, y: 100, pitch: 41, tilt: 0, turn: 0 }, size);
    const middle = projectBy(place, size, new Vector3(0, KEY_HEIGHT, 0));
    const next = projectBy(place, size, new Vector3(1, KEY_HEIGHT, 1));
    expect(middle.x).toBeCloseTo(750);
    expect(middle.y).toBeCloseTo(573.5);
    expect(next.x - middle.x).toBeCloseTo(41);
    expect(next.y - middle.y).toBeCloseTo(41);
  });

  it.each([
    [1024, 768],
    [1440, 947],
    [1920, 1127],
    [2560, 1487],
  ])("leaves the text readable at %i×%i, and wastes no space under it", (width, height) => {
    const size = { width, height };
    const texts = [
      { x: width * 0.03, y: 480 },
      { x: width * 0.24, y: 480 },
      { x: width * 0.73, y: 365 },
      { x: width * 0.97, y: 300 },
    ];
    const pose = under({ pitch: width / 25, tilt: 44, turn: -16 }, size, KEYBOARD, width * 0.05, texts);
    const edge = (pan: number) => {
      const place = placeOf(pose, size, pan);
      const [from, to] = [-END, END].map((x) => projectBy(place, size, new Vector3(x, KEY_HEIGHT + 0.6, -FAR)));
      if (!from || !to) throw new Error("No edge");
      return { from, at: (x: number) => from.y + ((to.y - from.y) / (to.x - from.x)) * (x - from.x) };
    };
    const rest = edge(0);
    expect(rest.from.x).toBeCloseTo(width * 0.05, 0);
    const room = texts.map(({ x, y }) => rest.at(Math.max(x, rest.from.x)) - y);
    expect(Math.min(...room)).toBeGreaterThan(-0.5);
    expect(Math.min(...room)).toBeLessThan(0.5);
    // Sliding goes along the edge, so the text stays free wherever the keyboard goes.
    for (const pan of [-900, -300, 200]) for (const { x } of texts) expect(edge(pan).at(x)).toBeCloseTo(rest.at(x), 1);
  });

  it.each([390, 1024, 1440, 2560])("slides until its end is in view, at %i pixels", (width) => {
    const size = { width, height: 900 };
    const pose = width < 1000 ? { x: 900, y: 200, pitch: 54, tilt: 26, turn: 0 } : { x: 200, y: 200, pitch: width / 25, tilt: 44, turn: -16 };
    const { least, most } = slideLimits(pose, size, KEYBOARD);
    const ends = (pan: number, x: number) => [-FAR, FAR].map((z) => projectBy(placeOf(pose, size, pan), size, new Vector3(x, KEY_HEIGHT, z)).x);
    const margin = Math.min(48, width * 0.05);
    expect(Math.max(...ends(least, END))).toBeCloseTo(width - margin, 0);
    if (most > 0) expect(Math.min(...ends(most, -END))).toBeCloseTo(margin, 0);
    expect(slideLimits({ ...pose, x: 0, pitch: width / 60 }, size, KEYBOARD)).toEqual({ least: 0, most: 0 });
  });

  it("knows how far down it reaches, wherever it slides to", () => {
    const size = { width: 1440, height: 900 };
    const pose = under({ pitch: 53, tilt: 44, turn: -16 }, size, KEYBOARD, 72, [{ x: 1391, y: 240 }]);
    const { least, most } = slideLimits(pose, size, KEYBOARD);
    for (const pan of [least, least / 2, 0, most]) {
      for (const x of [-END, -END / 2, 0, END / 2, END]) {
        const seen = projectBy(placeOf(pose, size, pan), size, new Vector3(x, -0.95, FAR));
        if (seen.x >= 0 && seen.x <= size.width) expect(seen.y).toBeLessThanOrEqual(lowest(pose, size, KEYBOARD) + 0.5);
      }
    }
  });

  it.each([
    [1366, 650],
    [1440, 900],
    [2560, 1300],
  ])("shows every app between the text and the distros, as large as it can, at %i×%i", (width, height) => {
    const size = { width, height };
    const texts = [
      { x: width * 0.25, y: 320 },
      { x: width * 0.97, y: 180 },
    ];
    const floor = [
      { x: 0, y: height - 6 },
      { x: width - 820, y: height - 80 },
    ];
    const fit = (largest: number) => between({ tilt: 50, turn: -13 }, size, KEYBOARD, width * 0.04, texts, floor, [15, largest]);
    // How much is left between the near row of apps and what is under it.
    const room = (pose: ReturnType<typeof fit>) => {
      const place = placeOf(pose, size);
      const [from, to] = [-1, 1].map((side) => projectBy(place, size, new Vector3((side * KEYBOARD.columns) / 2, 0, KEYBOARD.rows / 2 - 1)));
      if (!from || !to) throw new Error("No edge");
      return Math.min(...floor.map(({ x, y }) => y - (from.y + ((to.y - from.y) / (to.x - from.x)) * (x - from.x))));
    };
    expect(room(fit(400))).toBeGreaterThanOrEqual(0);
    expect(room(fit(400))).toBeLessThan(2);
    expect(fit(20).pitch).toBe(20);
  });

  it.each([
    [1440, 900],
    [1024, 640],
    [2560, 1300],
  ])("frames a part of the scene as large as its place in the window allows, at %i×%i", (width, height) => {
    const size = { width, height };
    // A title above, and the distros in the corner below.
    const frame = {
      left: 50,
      right: width - 90,
      above: [
        { left: 0, right: width, y: 84 },
        { left: 50, right: width * 0.7, y: height * 0.3 },
      ],
      below: [
        { left: 0, right: width, y: height - 28 },
        { left: width * 0.5, right: width, y: height - 90 },
      ],
    };
    for (const [across, deep] of [[5, 1.9], [22, 8], [12, 7], [30, 14]] as const) {
      const block = { left: -across / 2, right: across / 2, far: 26 - deep / 2, near: 26 + deep / 2, height: 0.6 };
      for (const angle of [{ tilt: 44, turn: -15 }, { tilt: 48, turn: 14 }]) {
        for (const largest of [30, 200]) {
          const shot = frameShot(angle, block, frame, size, largest, { x: 0, y: 0.5 });
          const seen = seenAs(shot, size, block, frame);
          if (!seen) throw new Error("Behind the eye");
          expect(seen.left).toBeCloseTo(frame.left, 0);
          expect(seen.right).toBeLessThanOrEqual(frame.right + 1);
          expect(seen.above).toBeGreaterThanOrEqual(-1);
          expect(seen.below).toBeGreaterThanOrEqual(-1);
          // It touches something, unless it is as large as it may get.
          if (shot.pitch < largest - 0.1) expect(Math.min(frame.right - seen.right, seen.above + seen.below)).toBeLessThan(6);
        }
      }
    }
  });
});
