import { readFileSync } from "node:fs";
import { DISTRO_LIST, SOURCE_TYPES } from "@bootstack/core";
import { describe, expect, it } from "vitest";

const css = readFileSync("app/landing.css", "utf8");

/** What a rule sets, over what it takes from the rule it extends. */
function tokens(...selectors: string[]): Record<string, string> {
  const found: Record<string, string> = {};
  for (const selector of selectors) {
    const start = css.indexOf(`\n${selector} {`);
    expect(start, `${selector} has no rule`).toBeGreaterThan(-1);
    for (const [, name = "", value = ""] of css.slice(start, css.indexOf("\n}", start)).matchAll(/--([a-z-]+):\s*([^;]+);/g)) found[name] = value;
  }
  return found;
}

function color(set: Record<string, string>, name: string): string {
  const value = set[name] ?? "";
  const other = /^var\(--([a-z-]+)\)$/.exec(value)?.[1];
  return other ? color(set, other) : value;
}

function luminance(hex: string): number {
  expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

describe("the colors of the landing page", () => {
  const base = tokens("[data-scene]");

  it.each(DISTRO_LIST.map(({ id }) => id))("text is readable on the floor of %s", (id) => {
    const scene = { ...base, ...tokens(`[data-scene="${id}"]`) };
    expect(contrast(color(scene, "scene"), color(scene, "scene-ink"))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(SOURCE_TYPES)("a picked key from %s stands out on a rail and has a readable legend", (source) => {
    const key = { ...base, ...tokens("[data-key]", `[data-key="${source}"]`) };
    expect(contrast(color(key, "cap"), color(key, "rail"))).toBeGreaterThanOrEqual(3);
    // A legend is a logo, or two large bold letters.
    expect(contrast(color(key, "cap"), color(key, "cap-legend"))).toBeGreaterThanOrEqual(3);
  });

  it("no two floors have the same color", () => {
    const floors = DISTRO_LIST.map(({ id }) => color({ ...base, ...tokens(`[data-scene="${id}"]`) }, "scene"));
    expect(new Set(floors).size).toBe(floors.length);
  });

  it.each([
    ["key-legend", "key", 4.5],
    ["key", "case", 3],
    ["key-mod-legend", "key-mod", 4.5],
    ["rail-ink", "rail", 4.5],
    ["rail-soft", "rail", 4.5],
    ["cta-ink", "cta", 4.5],
  ] as const)("%s on %s", (front, back, least) => {
    expect(contrast(color(base, front), color(base, back))).toBeGreaterThanOrEqual(least);
  });
});
