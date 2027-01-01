import {
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { keyGeometry } from "./key-shape";
import type { Bulk } from "./spots";

/* The small things on the desk. All of them stand on 0, look to the near side, and are as large as next to a real key. */

export interface Thing {
  group: Group;
  bulk: Bulk;
}

const plastic = (color: string, roughness = 0.75) => new MeshStandardMaterial({ color, roughness });

/** One mesh per material, whatever it is made of. */
function build(bulk: Bulk, parts: readonly (readonly [MeshStandardMaterial, readonly BufferGeometry[]])[]): Thing {
  const group = new Group();
  for (const [material, geometries] of parts) {
    // Some of these shapes have an index and some do not, and only the same kind can be merged.
    const plain = geometries.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry));
    const mesh = new Mesh(mergeGeometries(plain), material);
    for (const geometry of [...geometries, ...plain]) geometry.dispose();
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group, bulk };
}

const ball = (x: number, y: number, z: number, wide: number, high: number, deep: number) => new SphereGeometry(1, ...(high > 0.38 ? ([48, 32] as const) : ([20, 14] as const))).scale(wide, high, deep).translate(x, y, z);

/** How far the wings of the penguin are from its body when they rest. */
export const WING = 0.42;

/** A small figure of a penguin. It is nobody in particular. */
export function penguin(): Thing & { wings: readonly [left: Mesh, right: Mesh] } {
  const [coat, shirt, skin] = [plastic("#1c1c20", 0.6), plastic("#f6f4ef"), plastic("#ffb21a", 0.6)];
  const foot = (side: number) => ball(side * 0.24, 0.07, 0.24, 0.2, 0.08, 0.28);
  const eye = (side: number) => ball(side * 0.15, 1.36, 0.335, 0.125, 0.15, 0.07);
  const pupil = (side: number) => ball(side * 0.13, 1.35, 0.4, 0.055, 0.07, 0.03);
  const figure = build({ width: 1, depth: 0.9, height: 1.3 }, [
    [coat, [ball(0, 0.66, 0, 0.55, 0.62, 0.48), ball(0, 1.32, 0, 0.4, 0.4, 0.37), pupil(-1), pupil(1)]],
    [shirt, [ball(0, 0.6, 0.2, 0.41, 0.49, 0.36), eye(-1), eye(1)]],
    [skin, [foot(-1), foot(1), ball(0, 1.2, 0.42, 0.15, 0.065, 0.2)]],
  ]);
  // They hang from the shoulders, on the left and on the right of who looks at it.
  const wingOf = (side: number) => {
    const wing = new Mesh(ball(0, -0.3, 0, 0.09, 0.36, 0.19), coat);
    wing.position.set(side * 0.5, 0.98, 0);
    wing.rotation.z = side * WING;
    wing.castShadow = wing.receiveShadow = true;
    return wing;
  };
  const wings = [wingOf(-1), wingOf(1)] as const;
  const body = new Group().add(...figure.group.children, ...wings);
  body.scale.setScalar(0.72);
  figure.group.add(body);
  return { ...figure, wings };
}

/** A cup, for the time it takes. */
export function cup(tone: MeshStandardMaterial): Thing {
  const profile = [
    [0, 0],
    [0.72, 0],
    [0.84, 0.08],
    [1, 1.5],
    [0.97, 1.56],
    [0.9, 1.5],
    [0.8, 0.5],
    [0, 0.5],
  ].map(([x, y]) => new Vector2(x, y));
  const handle = new TorusGeometry(0.42, 0.12, 14, 28, Math.PI).rotateZ(-Math.PI / 2).translate(0.92, 0.82, 0);
  return build({ width: 3, depth: 2.2, height: 1.6 }, [
    [tone, [new LatheGeometry(profile, 56), handle]],
    [plastic("#2a1710", 0.25), [new CylinderGeometry(0.95, 0.93, 0.04, 48).translate(0, 1.3, 0)]],
  ]);
}

/** The stick that the new system comes on. Its name goes on top, at the height of `STICK_TOP`. */
export const STICK_TOP = 0.52;
export function stick(): Thing {
  return build({ width: 3.3, depth: 1.3, height: 0.55 }, [
    [plastic("#1c1c20", 0.85), [new RoundedBoxGeometry(2.4, STICK_TOP, 1, 5, 0.2).translate(-0.38, STICK_TOP / 2, 0)]],
    [plastic("#d9d8d4", 0.35), [new RoundedBoxGeometry(0.85, 0.26, 0.64, 3, 0.04).translate(1.12, STICK_TOP / 2, 0)]],
  ]);
}

/** Two keys that belong to no app: one stands, one lies on its side. */
export function looseKeys(tone: MeshStandardMaterial): Thing {
  return build({ width: 2.5, depth: 1.5, height: 0.9 }, [
    [tone, [keyGeometry(1, 3).rotateY(0.5).translate(-0.62, 0, 0.12), keyGeometry(1, 3).translate(0, -0.28, 0).rotateX(1.35).rotateY(-0.45).translate(0.62, 0.46, -0.1)]],
  ]);
}

/** A cable along some points. It can be there up to any share of its length. */
export function cable(material: MeshStandardMaterial, points: readonly (readonly [x: number, y: number, z: number])[]) {
  const curve = new CatmullRomCurve3(points.map(([x, y, z]) => new Vector3(x, y, z)));
  const [along, around] = [140, 10];
  const mesh = new Mesh(new TubeGeometry(curve, along, 0.17, around), material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return {
    mesh,
    reach(share: number) {
      mesh.visible = share > 0;
      mesh.geometry.setDrawRange(0, Math.round(share * along) * around * 6);
    },
  };
}
