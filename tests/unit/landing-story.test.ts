import { describe, expect, it } from "vitest";
import type { LandingApp } from "../../components/landing/context";
import { ENTER, layoutDeck } from "../../components/landing/story/deck";
import { progressOf, scrollFor } from "../../components/landing/story/progress";
import { layoutRails, type RailSizes } from "../../components/landing/story/rail-layout";
import { MOST_KEYS, railsOf } from "../../components/landing/story/rails";

const some = (count: number, source: LandingApp["source"], command: string): LandingApp[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${source}-${command}-${index}`, name: "App", source, packages: "app", command }));

describe("the rails", () => {
  it("hold every app once, in the order the script installs them", () => {
    const rails = railsOf([...some(2, "script", "bash"), ...some(1, "flatpak", "flatpak"), ...some(1, "script", "sh"), ...some(3, "native", "apt")]);
    expect(rails.map(({ source }) => source)).toEqual(["native", "flatpak", "script"]);
    expect(rails.at(-1)?.parts.map(({ command, apps }) => [command, apps.length])).toEqual([
      ["bash", 2],
      ["sh", 1],
    ]);
    expect(rails.every(({ more }) => more === 0)).toBe(true);
  });

  it.each([1, 12, 40, 80, 100, 250])("lose no app of %i", (count) => {
    const third = Math.floor(count / 3);
    const rails = railsOf([...some(count - third, "native", "apt"), ...some(third, "flatpak", "flatpak")]);
    const shown = rails.flatMap(({ parts }) => parts.flatMap(({ apps }) => apps)).length;
    expect(shown).toBe(Math.min(count, MOST_KEYS));
    expect(shown + rails.reduce((sum, { more }) => sum + more, 0)).toBe(count);
  });

  it("give a small source all it needs before a large one", () => {
    const [native, script] = railsOf([...some(200, "native", "apt"), ...some(5, "script", "sh")]);
    expect(script?.more).toBe(0);
    expect(native?.parts[0]?.apps).toHaveLength(MOST_KEYS - 5);
  });
});

describe("the small keyboard", () => {
  // Like on the large keyboard, where some keys are twice as wide.
  const mixed = (count: number) => Array.from({ length: count }, (_, index) => (index % 5 === 3 ? 2 : 1));

  it.each([1, 2, 7, 9, 12, 40, 80, 100, 250].flatMap((count) => [11, 26].flatMap((most) => [[count, most, mixed(count)] as const, [count, most, mixed(count).map(() => 1)] as const])))(
    "closes a rectangle around %i keys in at most %i columns",
    (count, most, widths) => {
      const deck = layoutDeck(widths, most);
      expect(deck.columns).toBeLessThanOrEqual(most);
      expect(deck.keys.map(({ width }) => width)).toEqual(widths);
      expect(deck.enter.width).toBe(ENTER);
      const cells = [...deck.keys, ...deck.plain, deck.enter].flatMap(({ column, row, width }) => Array.from({ length: width }, (_, index) => `${row}:${column + index}`));
      expect(cells).toHaveLength(deck.columns * deck.rows);
      expect(new Set(cells).size).toBe(cells.length);
      for (const { column, row, width } of [...deck.keys, ...deck.plain]) {
        expect(column).toBeGreaterThanOrEqual(0);
        expect(column + width).toBeLessThanOrEqual(deck.columns);
        expect(row).toBeLessThan(deck.rows);
      }
      expect(count).toBe(deck.keys.length);
    },
  );
});

it("keeps a few keys out from behind who stands on the space bar", () => {
  for (const widths of [[1], [2], [1, 1]]) {
    const { keys, plain } = layoutDeck(widths);
    const space = plain.at(-1);
    for (const { column, width } of keys) expect(column + width).toBeLessThanOrEqual(space?.column ?? 0);
  }
});

it("closes the small keyboard whatever keys are twice as wide", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let round = 0; round < 3000; round += 1) {
    const widths = Array.from({ length: 1 + Math.floor(random() * 250) }, () => (random() < round / 3000 ? 2 : 1));
    const [most, stretch] = [round % 2 ? 11 : 40, round % 3 ? 3.4 : 2.4];
    const deck = layoutDeck(widths, most, stretch);
    const cells = [...deck.keys, ...deck.plain, deck.enter].reduce((sum, { width }) => sum + width, 0);
    expect(deck.keys).toHaveLength(widths.length);
    expect(cells).toBe(deck.columns * deck.rows);
  }
});

describe("the rails of the scene", () => {
  const sizes = (counts: number[][]): RailSizes[] => counts.map((parts) => ({ name: 4, parts: parts.map((count) => ({ command: 7, keys: Array.from({ length: count }, (_, index) => (index % 6 === 2 ? 2 : 1)) })), more: parts[0] === 40 ? 2 : 0 }));

  it.each([[[[1]]], [[[3], [1], [4], [1, 1]]], [[[20], [2], [10], [2], [3, 4]]], [[[40], [40]]]])("keep every key of %j on its own rail, and none on another", (counts) => {
    for (const [words, across] of [["name", 0], ["commands", 0], ["name", 40], ["commands", 60]] as const) {
      const { rails, width, depth } = layoutRails(sizes(counts), words, across);
      for (const [index, rail] of rails.entries()) {
        const keys = sizes(counts)[index]?.parts.flatMap((part) => part.keys) ?? [];
        expect(rail.keys).toHaveLength(keys.length);
        expect(rail.right).toBeLessThanOrEqual(width);
        expect(rail.near).toBeLessThanOrEqual(depth + 0.001);
        const before = rails[index - 1];
        if (before) expect(rail.far >= before.near || rail.left >= before.right).toBe(true);
        if (across === 0) expect(rail.left).toBe(0);
        const boxes = [
          ...rail.keys.map(({ x, z }, at) => [x - (keys[at] ?? 0) / 2, x + (keys[at] ?? 0) / 2, z]),
          ...rail.texts.map(({ x, z }) => [x, x + (words === "name" ? 4 : 7), z]),
          ...(rail.more ? [[rail.more.x, rail.more.x + 2, rail.more.z]] : []),
        ] as [number, number, number][];
        for (const [from, to, z] of boxes) {
          expect(from).toBeGreaterThan(rail.left);
          expect(to).toBeLessThan(rail.right);
          expect(z - 0.5).toBeGreaterThan(rail.far);
          expect(z + 0.5).toBeLessThan(rail.near);
        }
        const sorted = boxes.toSorted((one, other) => one[2] - other[2] || one[0] - other[0]);
        for (const [at, box] of sorted.entries()) {
          const before = sorted[at - 1];
          if (before?.[2] === box[2]) expect(box[0]).toBeGreaterThanOrEqual(before[1] - 0.001);
        }
      }
    }
  });
});

describe("how far the story is", () => {
  // The first screen under a header of 72, then steps that stand still for half a window.
  const steps = [{ top: 72, height: 828 }, ...[0, 1, 2, 3].map((index) => ({ top: 900 + index * 1350, height: 1350 }))];
  it.each([
    [0, 0],
    [450, 0.5],
    [900, 1],
    [1350, 1],
    [1800, 1.5],
    [2250, 2],
    [4950, 4],
    [9000, 4],
  ])("after %i pixels it is at %f", (scrolled, progress) => {
    expect(progressOf(steps, scrolled, 900)).toBeCloseTo(progress);
  });

  it.each([0, 0.3, 1, 1.5, 2, 3.9, 4])("finds the way back to %f", (progress) => {
    expect(progressOf(steps, scrollFor(steps, progress, 900), 900)).toBeCloseTo(progress);
  });
});
