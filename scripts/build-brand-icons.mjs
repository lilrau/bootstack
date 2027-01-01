#!/usr/bin/env node
// Builds public/brand-icons.svg (a sprite the browser caches) and
// lib/brand-icons.generated.json (which app uses which symbol and color).
// Run after adding apps to the catalog: node scripts/build-brand-icons.mjs
//
// Also draws the logos of all apps into public/key-logos.webp, for the keys of the
// landing page. Drawn as vectors, a logo of the size of a key makes Chrome lose the
// graphics card on some drivers ("GrDirectContext abandoned due to flush failure"),
// and with it WebGL for the whole page. A picture does not go that way.
//
// Logos come from Simple Icons. The ones it does not have are in scripts/brand-icons,
// one file per app ID with a single path in a 24x24 box, and sources.json says where
// each of them is from.
import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import * as simpleIcons from "simple-icons";
import { logoSymbol } from "./logo-symbol.mjs";

const root = new URL("..", import.meta.url);
const checkOnly = process.argv.includes("--check");

const bundle = await build({
  entryPoints: [new URL("packages/core/src/catalog/index.ts", root).pathname],
  bundle: true,
  format: "esm",
  write: false,
});
const { CATALOG } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

const icons = new Map(
  Object.values(simpleIcons)
    .filter((icon) => icon?.slug)
    .map((icon) => [icon.slug, icon]),
);
const normalize = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const byName = new Map([...icons.values()].flatMap((icon) => [[normalize(icon.title), icon], [icon.slug, icon]]));

/** Names that do not match by themselves: the project's own logo, or the logo of the project it belongs to. */
const OVERRIDES = {
  "github-cli": "github",
  "build-tools": "cplusplus",
  clang: "llvm",
  java: "openjdk",
  maven: "apachemaven",
  zed: "zedindustries",
  okular: "kde",
  "jetbrains-toolbox": "jetbrains",
  "jetbrains-mono": "jetbrains",
  fish: "fishshell",
  stow: "gnu",
  wget: "gnu",
  "podman-desktop": "podman",
  kubectl: "kubernetes",
  gcloud: "googlecloud",
  "mongodb-compass": "mongodb",
  "redis-insight": "redis",
  vlc: "vlcmediaplayer",
  "dolphin-emulator": "dolphin",
  "raspberry-pi-imager": "raspberrypi",
  "mullvad-vpn": "mullvad",
  "wireguard-tools": "wireguard",
  // The only "Delta" logo belongs to the airline.
  delta: null,
};
const DISTROS = {
  debian: "debian",
  ubuntu: "ubuntu",
  arch: "archlinux",
  fedora: "fedora",
  rhel: "redhat",
  opensuse: "opensuse",
  alpine: "alpinelinux",
};

const luminance = (hex) => {
  const [r, g, b] = [0, 2, 4]
    .map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};
// The surfaces logos sit on, each the harder of `--page` and `--panel` in app/globals.css.
const LIGHT = { surface: "f3f5f6", ink: "000000" };
const DARK = { surface: "161a20", ink: "ffffff" };
const mix = (hex, other, share) =>
  [0, 2, 4]
    .map((offset) => Math.round(Number.parseInt(hex.slice(offset, offset + 2), 16) * (1 - share) + Number.parseInt(other.slice(offset, offset + 2), 16) * share))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
/**
 * The brand color at 3:1 or better, moved toward the ink where it falls short.
 * Black, white and gray brands are drawn in the text color instead, and so are
 * colors that would no longer look like themselves.
 */
const colorOn = ({ hex }, { surface, ink }) => {
  const channels = [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const colorful = Math.max(...channels) - Math.min(...channels) >= 80;
  for (let share = 0; share <= (colorful ? 0.4 : 0); share += 0.02) {
    const color = mix(hex, ink, share);
    if (contrast(color, surface) >= 3) return `#${color.toLowerCase()}`;
  }
  return null;
};

const used = new Map();
const entry = (slug) => {
  const icon = icons.get(slug);
  if (!icon) throw new Error(`simple-icons has no "${slug}"`);
  used.set(slug, icon);
  return { symbol: slug, light: colorOn(icon, LIGHT), dark: colorOn(icon, DARK) };
};

const folder = new URL("scripts/brand-icons/", root);
const own = JSON.parse(readFileSync(new URL("sources.json", folder), "utf8"));
/** A logo of our own collection, in the same shape as the ones of Simple Icons. */
const ownEntry = (id) => {
  const svg = readFileSync(new URL(`${id}.svg`, folder), "utf8");
  const path = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24"><path (?:fill-rule="evenodd" )?d="([^"]+)"\/><\/svg>\s*$/.exec(svg)?.[1];
  if (!path) throw new Error(`scripts/brand-icons/${id}.svg has to be a single path in a 24x24 box`);
  const slug = `own-${id}`;
  const icon = { slug, path, hex: (own[id].color ?? "").slice(1), evenodd: svg.includes("evenodd") };
  used.set(slug, icon);
  return icon.hex ? { symbol: slug, light: colorOn(icon, LIGHT), dark: colorOn(icon, DARK) } : { symbol: slug, light: null, dark: null };
};

const result = { apps: {}, distros: {} };
for (const id of Object.keys(own)) if (!CATALOG.some((app) => app.id === id)) throw new Error(`scripts/brand-icons has "${id}", but the catalog does not`);
for (const app of CATALOG) {
  if (own[app.id]) {
    result.apps[app.id] = ownEntry(app.id);
    continue;
  }
  const slug = app.id in OVERRIDES ? OVERRIDES[app.id] : (byName.get(normalize(app.id)) ?? byName.get(normalize(app.name)))?.slug;
  if (slug) result.apps[app.id] = entry(slug);
}
for (const [id, slug] of Object.entries(DISTROS)) result.distros[id] = entry(slug);
entry("github");

// These licenses ask for credit wherever the drawing goes, and this file travels without the repository.
const credits = Object.entries(own)
  .filter(([, { license }]) => /^(?:CC[ -]BY|GFDL|Free Art)/.test(license))
  .map(([id, { source, license }]) => `${id}: ${source}, ${license.replace(/(?:stated inside the SVG)?,? ?(\w* ?\w*); needs attribution/, "$1").replace(/ \((?:stated inside the SVG)?\)/, "")}`);
const notice = `<!--
Logos belong to their owners. Most drawings come from Simple Icons (CC0-1.0), and
https://github.com/lilrau/bootstack/blob/main/scripts/brand-icons/sources.json names the origin of every other one.
Changed here to one color and a simpler outline, from drawings whose authors ask for credit:
${credits.join("\n")}
-->`;
if (notice.slice(4, -3).includes("--")) throw new Error("A source in scripts/brand-icons/sources.json has two hyphens in a row, which would end the credits in the file");

const sorted = [...used.values()].sort((a, b) => a.slug.localeCompare(b.slug, "en"));
const symbols = sorted.map(logoSymbol);
const side = Math.ceil(Math.sqrt(sorted.length));
for (const app of Object.values(result.apps)) app.cell = sorted.findIndex(({ slug }) => slug === app.symbol);
result.side = side;
const outputs = [
  [new URL("public/brand-icons.svg", root), `<svg xmlns="http://www.w3.org/2000/svg">\n${notice}\n${symbols.join("\n")}\n</svg>\n`],
  [new URL("lib/brand-icons.generated.json", root), `${JSON.stringify(result, null, 2)}\n`],
];
for (const [url, content] of outputs) {
  if (!checkOnly) writeFileSync(url, content);
  else if (readFileSync(url, "utf8") !== content) {
    console.error(`${url.pathname} is out of date. Run: node scripts/build-brand-icons.mjs`);
    process.exitCode = 1;
  }
}
if (!checkOnly) {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const picture = await page.evaluate(drawPicture, { logos: sorted.map(({ path, evenodd }) => ({ path, evenodd })), side, cell: 64 });
  await browser.close();
  writeFileSync(new URL("public/key-logos.webp", root), Buffer.from(picture, "base64"));
}
console.log(`${Object.keys(result.apps).length} of ${CATALOG.length} apps have a brand icon, ${used.size} symbols`);

/** Runs in the browser. White on nothing, because only the shape counts. */
async function drawPicture({ logos, side, cell }) {
  const canvas = new OffscreenCanvas(side * cell, side * cell);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#fff";
  // A pixel of space around each, so that no neighbor shows when it is scaled down.
  const scale = (cell - 4) / 24;
  for (const [index, { path, evenodd }] of logos.entries()) {
    context.setTransform(scale, 0, 0, scale, (index % side) * cell + 2, Math.floor(index / side) * cell + 2);
    context.fill(new Path2D(path), evenodd ? "evenodd" : "nonzero");
  }
  // Eight levels of transparency look the same on a key and make the file a third as large.
  const drawn = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let at = 0; at < drawn.data.length; at += 4) drawn.data.set([255, 255, 255, Math.round((drawn.data[at + 3] / 255) * 7) * (255 / 7)], at);
  context.putImageData(drawn, 0, 0);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 1 })).arrayBuffer());
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}
