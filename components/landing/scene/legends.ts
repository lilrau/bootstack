import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, UnsignedByteType } from "three";
import { logoSymbol } from "@/components/brand-icon";

/** How large the picture of a legend is on the key, in widths of a key. A word needs more room than a logo. */
export const LOGO = 0.6;
export const WORD = 2.2;

export interface Legends {
  texture: DataTexture;
  /** Cells per side. The legend of app `n` is in cell `n`, row by row, and after them come the words. */
  side: number;
}

/** Every logo in one texture with a single channel, so that all keys are drawn at once and in any color. */
export async function drawLegends(apps: readonly { id: string; name: string }[], words: readonly string[], fontFamily: string, size: number): Promise<Legends> {
  const [sprite] = await Promise.all([
    fetch("/brand-icons.svg").then((response) => {
      if (!response.ok) throw new Error(`The logos did not load: ${response.status}`);
      return response.text();
    }),
    document.fonts.load(`700 48px ${fontFamily}`),
  ]);
  const symbols = new DOMParser().parseFromString(sprite, "image/svg+xml");
  const side = Math.ceil(Math.sqrt(apps.length + words.length));
  const cell = Math.floor(size / side);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No 2D canvas");
  context.fillStyle = context.strokeStyle = "#fff";
  context.textAlign = "center";
  context.textBaseline = "middle";

  for (const [index, app] of apps.entries()) {
    context.setTransform(1, 0, 0, 1, (index % side) * cell, Math.floor(index / side) * cell);
    const logo = logoSymbol(app.id, app.name);
    const symbol = logo.symbol ? symbols.getElementById(logo.symbol) : null;
    if (symbol) {
      const [x = 0, y = 0, width = 24, height = 24] = (symbol.getAttribute("viewBox") ?? "").split(/\s+/).map(Number);
      const scale = (cell * 0.84) / Math.max(width, height);
      context.translate((cell - width * scale) / 2, (cell - height * scale) / 2);
      context.scale(scale, scale);
      context.translate(-x, -y);
      for (const path of symbol.querySelectorAll("path")) {
        const rule = path.getAttribute("fill-rule") ?? symbol.getAttribute("fill-rule");
        context.fill(new Path2D(path.getAttribute("d") ?? ""), rule === "evenodd" ? "evenodd" : "nonzero");
      }
    } else {
      context.font = `700 ${cell * 0.6}px ${fontFamily}`;
      context.fillText(logo.initials, cell / 2, cell * 0.53);
    }
  }

  for (const [index, word] of words.entries()) {
    const at = apps.length + index;
    context.setTransform(1, 0, 0, 1, (at % side) * cell, Math.floor(at / side) * cell);
    if (word === "enter") {
      // The same arrow as on the button to the builder.
      const size = (cell * LOGO) / WORD;
      context.translate((cell - size) / 2, (cell - size) / 2);
      context.scale(size / 24, size / 24);
      context.lineWidth = 2.5;
      context.lineCap = context.lineJoin = "round";
      context.stroke(new Path2D("M19 5v6a4 4 0 0 1-4 4H5M9 10l-5 5 5 5"));
    } else {
      context.font = `700 ${cell * 0.13}px ${fontFamily}`;
      context.fillText(word, cell / 2, cell / 2);
    }
  }

  const { data } = context.getImageData(0, 0, size, size);
  const mask = new Uint8Array(size * size);
  for (let index = 0; index < mask.length; index += 1) mask[index] = data[index * 4 + 3] ?? 0;
  const texture = new DataTexture(mask, size, size, RedFormat, UnsignedByteType);
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return { texture, side };
}
