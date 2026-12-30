import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as simpleIcons from "simple-icons";

const originals = new Map(Object.values(simpleIcons).map((icon) => [icon.slug, icon.path]));

function originalOf(symbol: string): string {
  if (symbol.startsWith("own-")) return readFileSync(`scripts/brand-icons/${symbol.slice(4)}.svg`, "utf8");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${originals.get(symbol)}"/></svg>`;
}

test("the shortened logos look like the originals", async ({ page }) => {
  const sprite = readFileSync("public/brand-icons.svg", "utf8");
  const logos = [...sprite.matchAll(/<symbol id="([^"]+)" (viewBox="[^"]+")>(.+)<\/symbol>/g)].map(([, id = "", viewBox, shape]) => ({
    id,
    original: originalOf(id),
    shortened: `<svg xmlns="http://www.w3.org/2000/svg" ${viewBox}>${shape}</svg>`,
  }));
  expect(logos.length).toBeGreaterThan(200);

  // At ten times the size they are shown at, an edge that moved by a visible distance changes whole pixels.
  const different = await page.evaluate(async (pairs) => {
    const size = 240;
    const context = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("No canvas");
    const draw = async (svg: string) => {
      const image = new Image(size, size);
      image.src = `data:image/svg+xml,${encodeURIComponent(svg.replace("<svg", `<svg width="${size}" height="${size}"`))}`;
      await image.decode();
      context.clearRect(0, 0, size, size);
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, size, size).data.filter((_, index) => index % 4 === 3);
    };
    const found: string[] = [];
    for (const { id, original, shortened } of pairs) {
      const before = await draw(original);
      const after = await draw(shortened);
      const changed = before.filter((alpha, index) => Math.abs(alpha - (after[index] ?? 0)) > 128).length;
      if (changed > 20 || !before.some((alpha) => alpha > 0)) found.push(`${id}: ${changed} pixels`);
    }
    return found;
  }, logos);
  expect(different).toEqual([]);
});
