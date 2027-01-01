import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace } from "three";

/** Pixels per width of a key. Enough for the largest shot on a dense screen. */
const DENSITY = 150;

export interface Words {
  mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** In widths of a key. */
  width: number;
}

const ruler = () => {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("No 2D canvas");
  return context;
};

/** Text that lies on something, printed in one color. `font` has the size as `$`. Its left end is in the middle of the left side. */
export function printWords(text: string, font: string, size: number, color: string, arrow = false): Words {
  const style = font.replace("$", `${Math.round(size * DENSITY)}px`);
  const measure = ruler();
  measure.font = style;
  const gap = arrow ? size * 1.5 : 0;
  const width = measure.measureText(text).width / DENSITY + gap;
  const height = size * 1.4;
  const canvas = document.createElement("canvas");
  // A little room at the ends, for letters that lean out of their box.
  const margin = 0.06;
  canvas.width = Math.ceil((width + margin * 2) * DENSITY);
  canvas.height = Math.ceil(height * DENSITY);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No 2D canvas");
  context.font = style;
  context.fillStyle = context.strokeStyle = color;
  context.textBaseline = "middle";
  context.fillText(text, margin * DENSITY, canvas.height * 0.53);
  if (arrow) {
    const side = size * 1.05 * DENSITY;
    context.translate(canvas.width - margin * DENSITY - side, (canvas.height - side) / 2);
    context.scale(side / 24, side / 24);
    context.lineWidth = 2.8;
    context.lineCap = context.lineJoin = "round";
    context.stroke(new Path2D("M20 4v7a4 4 0 0 1-4 4H4M9 10l-5 5 5 5"));
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 8;
  const geometry = new PlaneGeometry(width + margin * 2, height).rotateX(-Math.PI / 2).translate(width / 2, 0, 0);
  const mesh = new Mesh(geometry, new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false }));
  return { mesh, width };
}

export function forgetWords({ mesh }: Words): void {
  mesh.removeFromParent();
  mesh.geometry.dispose();
  mesh.material.map?.dispose();
  mesh.material.dispose();
}
