import { describe, expect, it } from "vitest";
import { layoutKeyboard, STRIP, WIDE } from "../../components/landing/keyboard/layout";

describe("the keyboard", () => {
  for (const [name, shape] of [
    ["wide", WIDE],
    ["strip", STRIP],
  ] as const) {
    it.each([200, 224, 250, 251, 400])(`closes a rectangle with %i apps, ${name}`, (count) => {
      const { columns, rows, apps, plain } = layoutKeyboard(count, shape);
      expect(apps).toHaveLength(count);
      const widths = Array.from({ length: rows }, () => 0);
      const starts = new Set<string>();
      for (const { column, row, width } of [...apps, ...plain]) {
        expect(width).toBeGreaterThan(0);
        expect(column + width).toBeLessThanOrEqual(columns);
        starts.add(`${column}/${row}`);
        widths[row] = (widths[row] ?? 0) + width;
      }
      expect(starts.size).toBe(apps.length + plain.length);
      expect(widths).toEqual(widths.map(() => columns));
    });
  }
});
