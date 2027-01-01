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

test("the picture with the logos for the keys is up to date", async ({ page }) => {
  const sprite = readFileSync("public/brand-icons.svg", "utf8");
  const { apps, side } = JSON.parse(readFileSync("lib/brand-icons.generated.json", "utf8")) as { apps: Record<string, { symbol: string; cell: number }>; side: number };
  const logos = Object.values(apps).map(({ symbol, cell }) => {
    const shape = new RegExp(`<symbol id="${symbol}" [^>]+><path ([^>]+)/></symbol>`).exec(sprite)?.[1] ?? "";
    return { symbol, cell, path: / ?d="([^"]+)"/.exec(shape)?.[1] ?? "", evenodd: shape.includes("evenodd") };
  });
  const picture = `data:image/webp;base64,${readFileSync("public/key-logos.webp").toString("base64")}`;
  const different = await page.evaluate(
    async ({ logos, side, picture }) => {
      const image = new Image();
      image.src = picture;
      await image.decode();
      const size = image.width / side;
      const context = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("No canvas");
      const shown = (draw: () => void) => {
        context.resetTransform();
        context.clearRect(0, 0, size, size);
        draw();
        return context.getImageData(0, 0, size, size).data.filter((_, index) => index % 4 === 3);
      };
      return logos.flatMap(({ symbol, cell, path, evenodd }) => {
        const inPicture = shown(() => context.drawImage(image, -(cell % side) * size, -Math.floor(cell / side) * size));
        const inSprite = shown(() => {
          // The box of a logo in the sprite is 960 units wide, and there are two pixels of space around it here.
          context.setTransform((size - 4) / 960, 0, 0, (size - 4) / 960, 2, 2);
          context.fill(new Path2D(path), evenodd ? "evenodd" : "nonzero");
        });
        const changed = inPicture.filter((alpha, index) => Math.abs(alpha - (inSprite[index] ?? 0)) > 128).length;
        return changed > 8 || !inPicture.some((alpha) => alpha > 0) ? [`${symbol}: ${changed} pixels`] : [];
      });
    },
    { logos, side, picture },
  );
  expect(different, "Run: pnpm icons").toEqual([]);
});
