import { describe, expect, it } from "vitest";
import type { LandingApp } from "../../components/landing/context";
import { ENTER, layoutDeck } from "../../components/landing/story/deck";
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
