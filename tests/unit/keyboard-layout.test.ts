import { describe, expect, it } from "vitest";
import { GROUP_GAP, layoutKeyboard, STRIP, WIDE } from "../../components/landing/keyboard/layout";
import { COPY } from "../../lib/copy";
import { wall } from "../../lib/landing";

const today = wall().categories.map((category) => category.apps.length);

describe("the keyboard", () => {
  for (const [name, rows] of [
    ["wide", WIDE],
    ["strip", STRIP],
  ] as const) {
    it.each([[today], [[1, 9, 10, 17, 18, 19]], [[7, 8, 2, 70]], [today.map((count) => count + 3)]])(`gives every app a key and leaves no hole, ${name}`, (counts) => {
      const { columns, rows: all, apps, categories, plain } = layoutKeyboard(counts, rows);
      expect(all).toBe(rows + 2);
      expect(apps).toHaveLength(counts.reduce((sum, count) => sum + count, 0));
      let first = 0;
      for (const [index, count] of counts.entries()) {
        const over = categories[index];
        if (!over) throw new Error("A category has no key");
        const own = apps.slice(first, first + count);
        first += count;
        const inside = [...own, ...plain.filter((key) => key.row <= rows && key.column >= over.column && key.column < over.column + over.width)];
        const taken = new Set<string>();
        for (const { column, row, width } of inside) {
          expect([1, 2]).toContain(width);
          for (let part = 0; part < width; part += 1) {
            const place = `${Math.round(column + part - over.column)}/${row}`;
            expect(taken.has(place), place).toBe(false);
            taken.add(place);
          }
          expect(column + width).toBeLessThanOrEqual(over.column + over.width + 0.001);
        }
        expect(taken.size).toBe(over.width * rows);
        expect(over.column).toBeCloseTo(index === 0 ? 0 : (categories[index - 1]?.column ?? 0) + (categories[index - 1]?.width ?? 0) + GROUP_GAP);
      }
      const bottom = plain.filter((key) => key.row === rows + 1);
      expect(bottom.reduce((sum, key) => sum + key.width, 0)).toBeCloseTo(columns);
    });
  }

  it("has a name for the key of every category, in every language", () => {
    for (const copy of Object.values(COPY)) for (const { id } of wall().categories) expect(copy.keyboard.categories[id], id).toBeTruthy();
  });
});
