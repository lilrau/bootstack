import { describe, expect, it } from "vitest";
import { CONTACT, layoutAuthor, LETTER } from "../../components/landing/story/author-layout";

describe("layoutAuthor", () => {
  const board = layoutAuthor("Raul Souza", 4);

  it("puts every word on a line, in capitals", () => {
    const lines = new Map<number, string>();
    for (const { letter, z } of board.letters) lines.set(z, (lines.get(z) ?? "") + letter);
    expect([...lines.values()]).toEqual(["RAUL", "SOUZA"]);
  });

  it("leaves a key for the penguin at the end of the first line, next to the last letter", () => {
    const [last] = board.letters.slice(-1);
    expect(board.perch.x).toBe(last?.x);
    expect(board.perch.z).toBe((last?.z ?? 0) - LETTER);
  });

  it("makes room for it when the first word is the longest", () => {
    const other = layoutAuthor("Maria Lima", 4);
    expect(other.letters.some(({ x, z }) => x === other.perch.x && z === other.perch.z)).toBe(false);
    expect(other.perch.x + LETTER / 2).toBe(other.width / 2);
  });

  it("fills the last line with the contacts, and gives the first one the most", () => {
    const ends = board.contacts.map(({ x, width }) => [x - (width * CONTACT) / 2, x + (width * CONTACT) / 2] as const);
    expect(ends[0]?.[0]).toBeCloseTo(-board.width / 2);
    expect(ends.at(-1)?.[1]).toBeCloseTo(board.width / 2);
    for (const [index, [start]] of ends.entries()) if (index > 0) expect(start).toBeCloseTo(ends[index - 1]?.[1] ?? 0);
    expect(board.contacts[0]?.width).toBeGreaterThan(board.contacts[1]?.width ?? 0);
  });
});
