import { describe, expect, it } from "vitest";
import { parseAnsi, terminalFrame } from "../../lib/terminal";

const text = (line: ReturnType<typeof parseAnsi>) => line.map((span) => span.text).join("");

describe("the terminal app on the landing page", () => {
  it.each([
    ["catalog", 140, "Visual Studio Code"],
    ["catalog", 100, "Visual Studio Code"],
    ["catalog", 60, "Visual Studio Code"],
    ["plan", 140, "packages.microsoft.com"],
    ["plan", 100, "packages.microsoft.com"],
    ["plan", 60, "packages.microsoft.com"],
    ["machine", 140, "Will be installed"],
    ["machine", 100, "Will be installed"],
    ["machine", 60, "Will be installed"],
  ] as const)("draws the %s in %i columns, with something in the details", (view, columns, expected) => {
    const lines = terminalFrame(view, columns, 34);
    expect(lines).toHaveLength(34);
    expect(lines.map(text).join("\n")).toContain(expected);
    for (const line of lines) expect([...text(line)].length).toBeLessThanOrEqual(columns);
    // One row is under the cursor, or else the frame shows an app nobody is using.
    expect(lines.flat().some((span) => span.inverse)).toBe(true);
    expect(lines.map(text).join("")).not.toContain("\u001b");
  });
});

describe("parseAnsi", () => {
  it("keeps the text and names the colors", () => {
    expect(parseAnsi("a \u001b[1;34mdnf\u001b[0m b\u001b[38;5;208m■\u001b[0m")).toEqual([{ text: "a " }, { text: "dnf", source: "native", bold: true }, { text: " b" }, { text: "■", source: "snap" }]);
  });
});
