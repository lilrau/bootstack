import { type BufferGeometry, type BufferAttribute, type InterleavedBufferAttribute } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/** Height of a key, in widths of a key. */
export const KEY_HEIGHT = 0.56;
const GAP = 0.09;
/** How much narrower a key is at the top, on each side. */
const TAPER = 0.1;
const DISH = 0.035;

/** A keycap: wide at the foot, narrow at the top, with the shallow dish a finger expects. Its foot stands on 0. */
export function keyGeometry(width: number, detail: number): BufferGeometry {
  const foot = width - GAP;
  const depth = 1 - GAP;
  const geometry = new RoundedBoxGeometry(foot, KEY_HEIGHT, depth, detail, 0.1);
  const position = geometry.attributes.position as BufferAttribute | InterleavedBufferAttribute;
  for (let index = 0; index < position.count; index += 1) {
    const [x, y, z] = [position.getX(index), position.getY(index), position.getZ(index)];
    const up = y / KEY_HEIGHT + 0.5;
    const inset = TAPER * up;
    const topX = x * (1 - (2 * inset) / foot);
    const dish = up > 0.95 ? DISH * Math.max(0, 1 - (topX / (foot / 2 - TAPER)) ** 2) : 0;
    // Tops lean away from the typist.
    position.setXYZ(index, topX, up * KEY_HEIGHT - dish, z * (1 - (2 * inset) / depth) - 0.03 * up);
  }
  geometry.computeVertexNormals();
  return geometry;
}
