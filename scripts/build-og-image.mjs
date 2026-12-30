// Takes the social images, one per language, from the real landing page, so that both always show the same product:
// the small keyboard at the end of the story, under the title of the page.
// Needs a graphics card. Usage: pnpm build && pnpm start, then node scripts/build-og-image.mjs [http://localhost:3000]
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const SITE = process.argv[2] ?? "http://localhost:3000";
const PICTURES = { "/": "app/(en)/opengraph-image.png", "/pt": "app/(pt)/pt/opengraph-image.png" };

const STYLE = `
  header nav, header a[href*="github"], header .key-button, #ready .moment-copy > :not(h2), .dock, .steps { display: none !important; }
  header { background: none !important; }
  header .text-lg { font-size: 28px !important; }
  header svg { width: 28px !important; height: 28px !important; }
  #ready h2 { font-size: 88px !important; line-height: 0.92 !important; white-space: pre; }
`;

const browser = await chromium.launch({ args: ["--use-angle=gl"] });
await Promise.all(
  Object.entries(PICTURES).map(async ([path, file]) => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
    await page.goto(new URL(path, SITE).href, { waitUntil: "domcontentloaded" });
    await page.addStyleTag({ content: STYLE });
    await page.waitForSelector(".scene-canvas[data-ready]");
    await page.evaluate(() => {
      const [title, target] = [document.querySelector("h1"), document.querySelector("#ready h2")];
      if (!title || !target) throw new Error("The landing page has another structure now");
      target.textContent = [...title.children].map((line) => line.textContent?.trim()).join("\n");
    });
    // Another window makes the scene measure again what the text leaves free. By then the example is complete, too.
    await page.waitForTimeout(3500);
    await page.setViewportSize({ width: 1200, height: 631 });
    await page.waitForTimeout(300);
    await page.setViewportSize({ width: 1200, height: 630 });
    await page.evaluate(() => document.getElementById("ready")?.scrollIntoView({ behavior: "instant" }));
    await page.waitForTimeout(4000);
    await page.screenshot({ path: fileURLToPath(new URL(`../${file}`, import.meta.url)), scale: "css" });
    console.log(`Wrote ${file}`);
  }),
);
await browser.close();
