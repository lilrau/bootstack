import { describe, expect, it } from "vitest";
import { logoSymbol } from "../../scripts/logo-symbol.mjs";

const draw = (path: string) => / d="([^"]+)"/.exec(logoSymbol({ slug: "logo", path }))?.[1];

describe("logoSymbol", () => {
  it("writes whole numbers on a grid of 960 by 960", () => {
    expect(logoSymbol({ slug: "square", path: "M1.004 2h20.5v10.26H1.004z" })).toBe(
      '<symbol id="square" viewBox="0 0 960 960"><path d="m40 80h820v410h-820z"/></symbol>',
    );
    expect(logoSymbol({ slug: "square", path: "M0 0h1v1z", evenodd: true })).toContain('<path fill-rule="evenodd" d="m0 0h40v40z"/>');
  });

  it("does not add up rounding errors", () => {
    expect(draw(`M0 0${"l.012 1".repeat(10)}H9z`)).toBe(draw("M0 0L.12 10H9z"));
  });

  it("reads every way to write the same path", () => {
    const same = [
      ["M2 2L9 4 5 9z", "m2 2 7 2-4 5z", "M2,2 L9,4 L5,9 Z", "M2e0 2l7 2l-4 5z", "m2 2l7 2-4+5z"],
      ["M2 2h7v7z", "M2 2H9V9z", "M2 2L9 2 9 9z"],
      ["M1 9C1 5 4 5 4 9S7 13 7 9z", "M1 9c0-4 3-4 3 0s3 4 3 0z", "M1 9C1 5 4 5 4 9C4 13 7 13 7 9z"],
      ["M1 9Q3 5 5 9T9 9z", "M1 9q2-4 4 0t4 0z", "M1 9Q3 5 5 9Q7 13 9 9z"],
      ["M4 4A3 3 0 0 1 10 4z", "M4 4a3 3 0 0 1 6 0z", "M4 4a3 3 0 016 0z", "M4 4a-3-3 0 016.0.0z", "M4 4a1 1 0 016 0z"],
    ];
    for (const [first, ...others] of same) for (const other of others) expect(draw(other), other).toBe(draw(first ?? ""));
  });

  it("continues from the start of a closed outline", () => {
    expect(draw("M2 2h4v4zm10 0h4v4z")).toBe(draw("M2 2h4v4zM12 2h4v4z"));
    expect(draw("M2 2h4v4zL1 7h4z")).toBe("m80 80h160v160zl-40 200h160z");
  });

  it("keeps the curves of a circle and replaces many short ones with lines", () => {
    expect(draw("M0 12a12 12 0 1 0 24 0a12 12 0 1 0-24 0z")).toMatch(/c/);
    const ripples = Array.from({ length: 40 }, () => "c.1.01.2.01.3 0").join("");
    expect(draw(`M2 2${ripples}v9H2z`)).toBe("m80 80h480v360h-480z");
  });

  it("refuses what it cannot read", () => {
    expect(() => draw("M1 2L3")).toThrow('Wrong number of values in "L3"');
    expect(() => draw("M1 2L3 ?")).toThrow('Cannot read "L3 ?" in a path');
  });

  it("refuses a logo that is too large for a small picture", () => {
    const path = `M0 0${Array.from({ length: 1500 }, (_, index) => `L${index % 24} ${(index * 7) % 23}`).join("")}z`;
    expect(() => logoSymbol({ slug: "mural", path })).toThrow(/^The logo "mural" takes \d+ bytes, and the limit is 6000\. Draw a simpler one in scripts\/brand-icons/);
  });
});
