import { describe, expect, it } from "vitest";
import { aim, PULL, wish } from "../../components/landing/story/pace";

const told = { end: 5000, window: 900 };

describe("the pace of the story", () => {
  it("lets a small turn of the wheel through as it is", () => {
    const wanted = wish(1000, null, 100, told);
    expect(wanted).toBe(1100);
    expect(aim(1000, wanted, told)).toBe(1100);
  });

  it("never aims so far that the page goes faster than two windows in a second", () => {
    let wanted: number | null = null;
    for (let turn = 0; turn < 30; turn += 1) wanted = wish(1000, wanted, 600, told);
    const next = aim(1000, wanted ?? 0, told);
    expect(next).toBeGreaterThan(1100);
    expect((next - 1000) * PULL).toBeLessThan(2 * told.window);
    // And it does not go on for long once the wheel stands still.
    expect(wanted).toBeLessThanOrEqual(1000 + 1.5 * told.window);
  });

  it("turns back at once", () => {
    const wanted = wish(1000, 2200, -100, told);
    expect(wanted).toBe(900);
    expect(aim(1000, wanted, told)).toBe(900);
  });

  it("does not hold back below the story, and catches who comes back up", () => {
    expect(aim(6000, 7200, told)).toBe(7200);
    const up = aim(5100, 3000, told);
    expect(up).toBeLessThan(told.end);
    expect(up).toBeGreaterThan(4500);
  });
});
