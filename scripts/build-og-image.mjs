// Draws the social image from the real landing page, so that both always show the same product.
// Usage: pnpm dev, then node scripts/build-og-image.mjs [http://localhost:3000]
import { chromium } from "@playwright/test";

const url = process.argv[2] ?? "http://localhost:3000";
const target = new URL("../app/opengraph-image.png", import.meta.url).pathname;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: "dark", reducedMotion: "reduce" });
await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => {
  const title = document.querySelector("h1");
  const logo = document.querySelector("header a");
  const wall = document.querySelector('[role="listbox"]');
  if (!title || !logo || !wall) throw new Error("The landing page has another structure now");
  title.innerHTML = "Reinstall Linux<br>without starting over";
  const card = document.createElement("main");
  card.append(logo, title, wall);
  document.body.replaceChildren(card);
});
await page.addStyleTag({
  content: `
    html, body { overflow: hidden; background: var(--page); }
    main { box-sizing: border-box; width: 1200px; height: 630px; padding: 52px 60px; display: flex; flex-direction: column; }
    main > a { zoom: 1.4; align-self: flex-start; padding: 0; }
    main > h1 { font-size: 80px; line-height: 1; margin: 20px 0 0; }
    main > [role="listbox"] { zoom: 0.8; margin-top: auto; }
    main > [role="listbox"] p { display: none; }
    nextjs-portal { display: none; }
  `,
});
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: target });
await browser.close();
console.log(`Wrote ${target}`);
