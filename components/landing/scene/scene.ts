import {
  Box3,
  Color,
  DirectionalLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  NoToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Ray,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { KeyboardLayout } from "../keyboard/layout";
import { KEY_HEIGHT, keyGeometry } from "./key-shape";
import { drawLegends, LOGO, WORD } from "./legends";
import { between, type Block, FIELD_OF_VIEW, lowest, mixShots, placeOf, placeShot, projectBy, slideLimits, under, type Pose, type Shot } from "./pose";
import { createAuthor, TOP } from "./author";
import { createDecor, type Eye } from "./decor";
import { blockAt, findSpot, type View } from "./spots";
import { createTale, type Frames, smooth, type Tale } from "./tale";

/*
 * The keyboard as an object on a floor. One unit is the width of a key, and the
 * keyboard never moves: the camera does. The camera is set up so that the plane
 * through the middle of the keyboard is measured in CSS pixels, which is what
 * lets the scene start exactly on top of the flat keyboard of the page.
 */

export interface KeyLook {
  cap: string;
  legend: string;
  picked: boolean;
}

export interface SceneOptions {
  canvas: HTMLCanvasElement;
  apps: readonly { id: string; name: string }[];
  layout: KeyboardLayout;
  /** What the keys of the categories say. */
  categories: readonly string[];
  fontFamily: string;
  /** For the commands. */
  codeFamily: string;
  colors: { case: string; ink: string; plain: readonly [cap: string, legend: string]; enter: readonly [cap: string, legend: string]; letters: readonly (readonly [cap: string, legend: string])[] };
  /** Who made all this, on the last keyboard of the story. */
  author: { name: string; contacts: readonly string[] };
  /** Fewer triangles, a smaller texture and simpler shadows. */
  light: boolean;
  /** With small things on the floor around the keyboards. */
  decorated: boolean;
  onLost: () => void;
}

/** How far a picked key stands out, how far a pressed one goes down, and a pointed one comes up. */
const PICKED = 0.5;
const PRESSED = -0.3;
const POINTED = 0.12;

interface KeyState {
  mesh: InstancedMesh;
  inks: InstancedBufferAttribute;
  /** Which key of its mesh it is. */
  at: number;
  /** Where it is on the floor, and where it was when the story changed. */
  x: number;
  z: number;
  /** Over its place, on the way to another one. */
  over: number;
  spin: number;
  from: { x: number; z: number; over: number };
  y: number;
  speed: number;
  /** Turns of a picked key, a little different for each. */
  lean: number;
  color: Color;
  legend: Color;
  /** What it goes to, and what comes after that in some seconds. */
  look: Look | null;
  next: Look | null;
  wait: number;
}

interface Look {
  color: Color;
  legend: Color;
  picked: boolean;
}

const sameLook = (one: Look | null, other: Look | null) => one === other || (!!one && !!other && one.picked === other.picked && one.color.equals(other.color) && one.legend.equals(other.legend));

/** Seconds from one key to the next when many change, and what all of them may take. */
const APART = 0.03;
const ALTOGETHER = 0.8;
/** Steps of the story in a second. */
const FASTEST = 2.2;
/** How far the camera may step back from the rails, as shares of the size of a key. */
const ZOOMS = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64];

/** Lets the page answer to somebody between two pieces of a long work. */
const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

/** Milliseconds for a frame that is too slow, and how many of them it takes to draw fewer pixels. */
const SLOW = 40;
const TOO_MANY = 12;

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const mix = (from: number, to: number, t: number) => from + (to - from) * t;

export async function createScene({ canvas, apps, layout, categories, fontFamily, codeFamily, colors, author: { name, contacts }, light, decorated, onLost }: SceneOptions) {
  // Most plain keys say nothing, and the empty word is for them.
  const words = [...new Set(["", ...layout.plain.map((key) => key.legend), ...categories])];
  const [legends] = await Promise.all([drawLegends(apps, words, fontFamily, light ? 2048 : 4096), document.fonts.load(`condensed 600 48px ${codeFamily}`)]);

  await breathe();
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearAlpha(0);

  const scene = new Scene();
  const environment = new PMREMGenerator(renderer);
  scene.environment = environment.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.42;
  environment.dispose();
  await breathe();

  const sun = new DirectionalLight("#ffffff", 2.1);
  const SUN = new Vector3(-11, 19, -7);
  sun.position.copy(SUN);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(light ? 2048 : 4096);
  const reach = layout.columns / 2 + 4;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach * 0.7, bottom: -reach * 0.7, near: 1, far: 60 });
  sun.shadow.radius = 4;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  const floor = new Mesh(new PlaneGeometry(240, 240), new ShadowMaterial({ opacity: 0.34 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.95;
  floor.receiveShadow = true;
  scene.add(floor);

  const body = new Mesh(new RoundedBoxGeometry(layout.columns + 0.75, 0.95, layout.rows + 0.75, 6, 0.3), new MeshStandardMaterial({ color: colors.case, roughness: 0.85 }));
  body.position.y = -0.47;
  /** Room behind the far row, so that a key that stands out has the case behind it and never the floor. */
  const setRim = (tilt: number) => {
    const depth = layout.rows + 0.75;
    const rim = Math.max(0, 1.1 * Math.tan((tilt * Math.PI) / 180) - 0.3);
    body.scale.z = (depth + rim) / depth;
    body.position.z = -rim / 2;
  };
  body.castShadow = body.receiveShadow = true;
  scene.add(body);

  const centerOf = ({ column, row, width }: { column: number; row: number; width: number }) => [column + width / 2 - layout.columns / 2, row + 0.5 - layout.rows / 2] as const;
  const dummy = new Object3D();

  /* The plastic of all keys, with a legend printed on top. */
  const cap = new MeshStandardMaterial({ roughness: 0.7 });
  cap.onBeforeCompile = (shader) => {
    shader.uniforms.legends = { value: legends.texture };
    shader.uniforms.side = { value: legends.side };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 legendColor;\nattribute float cell;\nattribute float spread;\nvarying float vSpread;\nvarying vec3 vLegendColor;\nvarying float vCell;\nvarying vec3 vPlace;\nvarying float vUp;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLegendColor = legendColor;\nvCell = cell;\nvSpread = spread;\nvPlace = position;\nvUp = normal.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D legends;\nuniform float side;\nvarying float vSpread;\nvarying vec3 vLegendColor;\nvarying float vCell;\nvarying vec3 vPlace;\nvarying float vUp;")
      .replace(
        "#include <color_fragment>",
        /* glsl */ `#include <color_fragment>
        vec2 spot = vec2(vPlace.x, vPlace.z + 0.03) / vSpread + 0.5;
        // Measured before the edge of the legend cuts it off, or a line would show there.
        // A little less than it is, because legends are read at an angle.
        vec2 alongX = dFdx(spot) * 0.6 / side;
        vec2 alongY = dFdy(spot) * 0.6 / side;
        float ink = 0.0;
        if (vUp > 0.5 && all(greaterThan(spot, vec2(0.0))) && all(lessThan(spot, vec2(1.0)))) {
          vec2 where = (vec2(mod(vCell, side), floor(vCell / side)) + spot) / side;
          ink = textureGrad(legends, where, alongX, alongY).r;
          diffuseColor.rgb = mix(diffuseColor.rgb, vLegendColor, ink);
        }`,
      )
      // Ink is matte. The shine of the plastic would turn black into gray.
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.specularColor *= 1.0 - 0.8 * ink;\nmaterial.specularColorBlended *= 1.0 - 0.8 * ink;");
  };
  const cast = (place: { width: number }, count: number, cells: readonly number[], spread: number) => {
    const mesh = new InstancedMesh(keyGeometry(place.width, light ? 3 : 4), cap, count);
    const inks = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    mesh.geometry.setAttribute("legendColor", inks);
    mesh.geometry.setAttribute("cell", new InstancedBufferAttribute(Float32Array.from(cells), 1));
    mesh.geometry.setAttribute("spread", new InstancedBufferAttribute(new Float32Array(count).fill(spread), 1));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return { mesh, inks };
  };
  const widthsOf = (places: readonly { width: number }[]) => new Set(places.map(({ width }) => width));
  const plainColors = colors.plain.map((color) => new Color(color)) as [Color, Color];

  /* Keys that never move: one mesh per width. */
  for (const width of widthsOf(layout.plain)) {
    const those = layout.plain.filter((key) => key.width === width);
    const { mesh, inks } = cast({ width }, those.length, those.map((key) => apps.length + words.indexOf(key.legend)), WORD);
    for (const [index, key] of those.entries()) {
      const [x, z] = centerOf(key);
      dummy.position.set(x, 0, z);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      mesh.setColorAt(index, plainColors[0]);
      plainColors[1].toArray(inks.array, index * 3);
    }
  }

  /* Keys that do: first one per app, then one per category. */
  const places = [...layout.apps, ...layout.categories];
  const states: KeyState[] = [];
  const meshes: ReturnType<typeof cast>[] = [];
  for (const [kind, spread] of [
    ["app", LOGO],
    ["category", WORD],
  ] as const) {
    const all = [...places.entries()].filter(([index]) => index < apps.length === (kind === "app"));
    for (const width of widthsOf(all.map(([, place]) => place))) {
      const those = all.filter(([, place]) => place.width === width);
      const made = cast({ width }, those.length, those.map(([index]) => (kind === "app" ? index : apps.length + words.indexOf(categories[index - apps.length] ?? ""))), spread);
      meshes.push(made);
      for (const [at, [index]] of those.entries()) {
        const [x, z] = centerOf(places[index] ?? { column: 0, row: 0, width: 1 });
        states[index] = { ...made, at, x, z, over: 0, spin: 0, from: { x, z, over: 0 }, y: 0, speed: 0, lean: kind === "app" ? (((index * 7919) % 101) / 50 - 1) * 0.16 : 0, color: plainColors[0].clone(), legend: plainColors[1].clone(), look: null, next: null, wait: 0 };
      }
    }
  }
  const paint = ({ mesh, inks, at, color, legend }: KeyState) => {
    mesh.setColorAt(at, color);
    legend.toArray(inks.array, at * 3);
  };
  for (const state of states) paint(state);
  const showPaint = () => {
    for (const { mesh, inks } of meshes) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      inks.needsUpdate = true;
    }
  };
  let pointed: number | null = null;
  let held: number | null = null;

  /* The camera. */
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 10, 20000);
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  const size = { width: 1, height: 1 };
  let canvasHeight = 1;
  let from: Pose = { x: 0, y: 0, pitch: 40, tilt: 0, turn: 0 };
  let to = from;
  let progress = 1;
  let duration = 1;
  let pan = 0;
  let panTarget = 0;

  await breathe();
  /* The story on the way down the page. */
  const tale = createTale({ scene, light, fonts: { text: fontFamily, code: codeFamily }, colors, widthOf: (app) => layout.apps[app]?.width ?? 1 });
  // Near the left end of the space bar, where nothing covers it.
  const space = layout.plain.reduce((widest, key) => (key.width > widest.width ? key : widest));
  const [spaceX, spaceZ] = centerOf({ ...space, width: 3 });
  const decor = decorated ? createDecor({ scene, keyboard: layout, start: { x: spaceX, z: spaceZ }, colors, font: fontFamily }) : null;
  const author = decorated ? createAuthor({ scene, light, name, contacts, font: fontFamily, colors }) : null;
  let next: Tale | null = null;
  let frames: Frames | null = null;
  let shots: Shot[] = [];
  /** Another window may ask for other rails. */
  let reframed = false;
  /** How far it is, and how far the page wants it to be. */
  let told = 0;
  let wanted = 0;
  /** From 0 to 1 while everything goes to where a changed story puts it. */
  let settled = 1;
  let fromShot: Shot | null = null;
  /** Whether the shadows and keys have to be put in their places again. */
  let stale = true;

  /** Another window needs other shots, even of the same story. */
  const prepared = () => !frames || (tale.known === next && !reframed && shots.length > 0);
  /** Takes several frames, so on the first screen it waits until nobody presses keys anymore. */
  const prepare = () => {
    if (!next || !frames) return;
    if (tale.known !== next || reframed) {
      const under = told > 0 && tale.known !== null && tale.known !== next;
      if (under) {
        fromShot = shot();
        for (const state of states) state.from = { x: state.x, z: state.z, over: state.over };
        tale.depart();
        decor?.depart();
      }
      tale.tell(next, frames, size);
      reframed = false;
      if (under || tale.known === null) settled = under ? 0 : 1;
      if (!under) {
        tale.depart();
        decor?.depart();
      }
      shots = [];
    }
    if (shots.length === 0) {
      shots = tale.shots(frames, size);
      const stands = tale.stands();
      if (author && stands) {
        author.put(stands.deck);
        shots.push(author.shot(frames[4], size));
      }
      furnish(frames);
    }
    stale = true;
  };

  /** Finds room for the small things around the rails and the small keyboard. */
  const furnish = (places: Frames) => {
    const stands = tale.stands();
    const [, , atReady, atEnter] = shots;
    if (!decor || !stands || !atReady || !atEnter) return;
    const { bulks } = decor;
    const rails = [stands.plan, stands.script] as const;
    const both = [...stands.plan, ...stands.script];
    /** The penguin comes first. The camera steps back until there is room for it. */
    const withPenguin = (step: 0 | 1, wish: { x: number; y: number }) => {
      for (const zoom of ZOOMS) {
        const shot = tale.railShot(step, places, size, zoom);
        if (!shot) break;
        const view: View = { shot, frame: places[step], blocks: rails[step] };
        const spot = findSpot(bulks.penguin, [view], wish, size, both);
        if (!spot) continue;
        shots[step] = shot;
        return { view: { ...view, blocks: [...view.blocks, blockAt(spot, bulks.penguin)] }, spot };
      }
      const [shot] = shots.slice(step);
      if (!shot) return null;
      // Nowhere at all. Then it stands in front of something.
      const view: View = { shot, frame: places[step], blocks: [] };
      const spot = findSpot(bulks.penguin, [view], wish, size);
      return spot && { view: { ...view, blocks: rails[step] }, spot };
    };
    const [plan, script] = [withPenguin(0, { x: 0.74, y: 0.66 }), withPenguin(1, { x: 0.8, y: 0.62 })];
    if (!plan || !script) return;
    const besides = (view: View, block: Block | null): View => ({ ...view, blocks: [...view.blocks, ...(block ? [block] : [])] });
    const cup = findSpot(bulks.cup, [plan.view, script.view], { x: 0.84, y: 0.3 }, size, both);
    const cupBlock = cup && blockAt(cup, bulks.cup);
    const ready: View = { shot: atReady, frame: places[2], blocks: [stands.deck] };
    decor.arrange({
      cup,
      keys: findSpot(bulks.keys, [besides(plan.view, cupBlock), besides(script.view, cupBlock)], { x: 0.56, y: 0.86 }, size, both),
      penguin: [plan.spot, script.spot],
      stick: findSpot(bulks.stick, [ready, { ...ready, shot: atEnter, frame: places[3] }], { x: 0.16, y: 0.8 }, size),
      deck: stands.deck,
      perch: stands.perch,
    });
  };

  const shown = (): Pose => {
    const t = ease(progress);
    return {
      x: mix(from.x, to.x, t),
      y: mix(from.y, to.y, t),
      pitch: mix(from.pitch, to.pitch, t),
      tilt: mix(from.tilt, to.tilt, t),
      turn: mix(from.turn, to.turn, t),
    };
  };

  /** The camera on its way through the story. */
  const goalShot = (): Shot => {
    const first: Shot = { ...shown(), at: { x: 0, z: 0 } };
    const step = Math.min(Math.floor(told), shots.length - 1);
    const [here, there] = [step === 0 ? first : shots[step - 1], shots[step]];
    if (!here || told <= 0) return first;
    if (!there) return here;
    const t = told - step;
    // Close to the pace of the page, and soft at both ends.
    return mixShots(here, there, t * 0.35 + smooth(t) * 0.65);
  };
  const shot = (): Shot => (fromShot && settled < 1 ? mixShots(fromShot, goalShot(), smooth(settled)) : goalShot());

  const aim = () => {
    // Where the keyboard would be in front of a camera that never moves. The camera gets the opposite.
    const now = shot();
    setRim(shown().tilt);
    camera.matrixWorldInverse.copy(placeShot(now, size, pan * Math.max(0, 1 - told)));
    camera.matrixWorld.copy(camera.matrixWorldInverse).invert();
    // The light goes along, because its shadows reach only so far.
    sun.target.position.set(now.at.x, 0, now.at.z);
    sun.position.copy(SUN).add(sun.target.position);
    sun.target.updateMatrixWorld();
  };

  /** The line of sight through a pixel. */
  const sight = new Ray();
  const box = new Box3();
  const point = new Vector3();
  const lookThrough = (x: number, y: number) => {
    sight.origin.setFromMatrixPosition(camera.matrixWorld);
    sight.direction.set((x / size.width) * 2 - 1, 1 - (y / canvasHeight) * 2, 0.5).applyMatrix4(camera.projectionMatrixInverse).applyMatrix4(camera.matrixWorld).sub(sight.origin).normalize();
  };

  let frame = 0;
  let ahead = 0;
  let last = 0;
  let disposed = false;
  let visible = true;

  /** Pixels per CSS pixel. A graphics card that is not up to it gets less of them, down to one. */
  let share = 1;
  let slow = 0;
  const density = () => Math.max(1, Math.min(window.devicePixelRatio, 2) * share);
  const keepUp = (took: number) => {
    slow = took > SLOW ? slow + 1 : Math.max(0, slow - 1);
    if (slow < TOO_MANY || density() === 1) return;
    slow = 0;
    share *= 0.7;
    renderer.setPixelRatio(density());
  };

  const draw = (now: number) => {
    frame = 0;
    if (disposed || !visible) return;
    if (last) keepUp(now - last);
    const step = Math.min(0.034, last ? (now - last) / 1000 : 0.016);
    last = now;
    let busy = false;

    if (progress < 1) {
      progress = Math.min(1, progress + step / duration);
      busy = true;
    }
    if (Math.abs(panTarget - pan) > 0.3) {
      pan += (panTarget - pan) * (1 - Math.exp(-step * 7));
      busy = true;
    } else pan = panTarget;

    let moved = stale;
    stale = false;
    if (told !== wanted) {
      // A little behind the page, which takes the edges off the steps of a wheel.
      const off = wanted - told;
      // Keys like Page Down jump. The story still plays, and only a jump over several steps goes faster.
      const most = FASTEST * Math.max(1, Math.abs(off)) * step;
      told = Math.abs(off) < 0.0005 ? wanted : told + Math.max(-most, Math.min(most, off * (1 - Math.exp(-step * 13))));
      moved = busy = true;
    }
    if (told > 0 && !prepared()) prepare();
    if (settled < 1) {
      settled = Math.min(1, settled + step / 0.8);
      moved = busy = true;
    }
    if (tale.spring(step)) moved = busy = true;
    if (decor?.paint(step)) busy = true;
    if (decor?.show((told > 2.96 && tale.enter.goal !== 0) || !!author?.welcomes, step)) moved = busy = true;
    if (told > 4 && author?.step(step, told > 4.985)) moved = busy = true;
    let colored = false;
    for (const [index, state] of states.entries()) {
      if (state.next) {
        state.wait -= step;
        busy = true;
        if (state.wait <= 0) [state.look, state.next] = [state.next, null];
      }
      const { look } = state;
      if (!look) continue;
      const target = held === index ? PRESSED : (look.picked && told < 0.03 ? PICKED : 0) + (pointed === index ? POINTED : 0);
      if (Math.abs(target - state.y) > 0.001 || Math.abs(state.speed) > 0.01) {
        state.speed += ((target - state.y) * 420 - state.speed * 24) * step;
        state.y += state.speed * step;
        moved = busy = true;
      } else if (state.y !== target) {
        state.y = target;
        state.speed = 0;
        moved = true;
      }
      const off = Math.abs(state.color.r - look.color.r) + Math.abs(state.color.g - look.color.g) + Math.abs(state.color.b - look.color.b);
      const legendOff = Math.abs(state.legend.r - look.legend.r) + Math.abs(state.legend.g - look.legend.g);
      if (off + legendOff > 0.004) {
        busy = true;
        const amount = 1 - Math.exp(-step * 14);
        state.color.lerp(look.color, amount);
        state.legend.lerp(look.legend, amount);
        paint(state);
        colored = true;
      }
    }
    if (moved) {
      place3d();
      renderer.shadowMap.needsUpdate = true;
    }
    if (colored) showPaint();
    aim();
    renderer.render(scene, camera);
    listener?.();
    if (busy) return invalidate();
    last = 0;
    clearTimeout(ahead);
    // Otherwise the first turn of the wheel would have to wait for it.
    if (told === 0 && !prepared()) ahead = window.setTimeout(() => !frame && !disposed && told === 0 && prepare(), 500);
  };

  const invalidate = () => {
    if (!frame && !disposed && visible) frame = requestAnimationFrame(draw);
  };

  /** Keys and the penguin do not go through each other: it steps over those that lie, and the others fly over it. */
  const apart = (state: KeyState, walker: { x: number; y: number; z: number }, width: number, loose: number) => {
    const near = Math.hypot(Math.max(0, Math.abs(state.x - walker.x) - width / 2), Math.max(0, Math.abs(state.z - walker.z) - 0.5));
    if (state.over < 0.8) {
      const top = state.over + KEY_HEIGHT;
      walker.y += Math.max(0, top - walker.y) * smooth((0.42 - near) / 0.2);
      return;
    }
    const above = walker.y + 1.35 - state.over;
    if (above > 0) state.over += above * smooth((2.2 - near) / 1.7) * loose;
  };

  const eye: Eye = {
    seen(step, { x, y, z }) {
      const shot = step === 0 ? null : shots[step - 1];
      return projectBy(shot ? placeShot(shot, size) : placeOf(shown(), size, pan), size, new Vector3(x, y, z));
    },
    now: ({ x, y, z }) => project(x, y, z),
    get floor() {
      return size.height * 0.88;
    },
    under(place, height) {
      lookThrough(place.x, place.y);
      const far = (height - sight.origin.y) / sight.direction.y;
      return { x: sight.origin.x + sight.direction.x * far, z: sight.origin.z + sight.direction.z * far };
    },
  };

  const place3d = () => {
    // Where the penguin goes depends on what the camera sees.
    aim();
    const going = smooth(settled);
    tale.place(told, going);
    author?.place(told);
    decor?.place(told, going, [...tale.cases(told), ...(author && told > 4 ? [author.block] : [])], eye, author?.typist);
    const walker = told > 0 ? decor?.walker : null;
    for (const [index, state] of states.entries()) {
      const key = places[index];
      if (!key) continue;
      const [x, z] = centerOf(key);
      const way = told > 0 && index < apps.length ? tale.keyAt(index, told, { x, z }) : null;
      const goal = way ?? { x, z, y: 0, spin: 0 };
      if (settled < 1) {
        const far = Math.hypot(goal.x - state.from.x, goal.z - state.from.z);
        state.x = mix(state.from.x, goal.x, going);
        state.z = mix(state.from.z, goal.z, going);
        // Over the others and not through them.
        state.over = mix(state.from.over, goal.y, going) + Math.sin(Math.PI * settled) * Math.min(1.4, far * 0.3);
      } else [state.x, state.z, state.over] = [goal.x, goal.z, goal.y];
      state.spin = goal.spin;
      if (walker && way) apart(state, walker, key.width, way.loose);
    }
    if (walker) decor?.lift(walker.y);
    for (const state of states) {
      const out = Math.max(0, state.y / PICKED);
      const flip = state.lean * 5.5 * state.spin;
      dummy.position.set(state.x, state.y + state.over, state.z);
      dummy.rotation.set(state.lean * out + flip, state.lean * 1.4 * out + flip * 0.6, -state.lean * out - flip * 0.8);
      dummy.updateMatrix();
      state.mesh.setMatrixAt(state.at, dummy.matrix);
    }
    for (const { mesh } of meshes) mesh.instanceMatrix.needsUpdate = true;
  };

  /** Where a point of the keyboard is on the canvas, in CSS pixels. */
  const project = (x: number, y: number, z: number) => projectBy(camera.matrixWorldInverse, size, new Vector3(x, y, z));

  /** What a key takes up in the window. */
  const spotOf = (x: number, z: number, width: number, depth: number, top: number) => {
    const [left, right, far, near] = [project(x - width / 2, top, z), project(x + width / 2, top, z), project(x, top, z - depth / 2), project(x, 0, z + depth / 2)];
    return {
      x: (left.x + right.x) / 2,
      y: (far.y + near.y) / 2,
      width: Math.hypot(right.x - left.x, right.y - left.y),
      height: near.y - far.y,
      angle: (Math.atan2(right.y - left.y, right.x - left.x) * 180) / Math.PI,
    };
  };

  let listener: (() => void) | null = null;
  const lost = (event: Event) => {
    event.preventDefault();
    onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  place3d();
  renderer.shadowMap.needsUpdate = true;
  // The graphics card translates the materials by itself, if somebody waits for it.
  // Without this extension three.js would wait for nothing, and complain about it in the console.
  if (renderer.extensions.has("KHR_parallel_shader_compile")) await renderer.compileAsync(scene, camera);
  else {
    renderer.compile(scene, camera);
    await breathe();
  }

  return {
    /** The canvas may be higher than the window. */
    resize(width: number, height: number, windowHeight: number) {
      size.width = width;
      size.height = windowHeight;
      canvasHeight = height;
      renderer.setPixelRatio(density());
      renderer.setSize(width, height, false);
      camera.aspect = width / windowHeight;
      camera.setViewOffset(width, windowHeight, 0, 0, width, height);
      shots = [];
      if (told > 0) prepare();
      aim();
      invalidate();
    },
    /** The highest pose at an angle that leaves the texts above it readable. */
    under: (angle: Pick<Pose, "pitch" | "tilt" | "turn">, left: number, texts: readonly { x: number; y: number }[]) => under(angle, size, layout, left, texts),
    /** The largest pose at an angle that shows every app between the texts and the floor. */
    between: (angle: Pick<Pose, "tilt" | "turn">, left: number, texts: readonly { x: number; y: number }[], floor: readonly { x: number; y: number }[], range: readonly [number, number]) =>
      between(angle, size, layout, left, texts, floor, range),
    /** How far down it reaches in a pose, in CSS pixels of the canvas. */
    lowest: (pose: Pose) => lowest(pose, size, layout),
    /** Goes to a pose in some seconds, or at once. */
    move(pose: Pose, seconds = 0) {
      from = seconds > 0 ? shown() : pose;
      to = pose;
      progress = seconds > 0 ? 0 : 1;
      duration = seconds || 1;
      aim();
      invalidate();
    },
    /** What the story is about. */
    tell(story: Tale) {
      next = story;
      decor?.label(story.distro);
      invalidate();
    },
    /** What each step leaves free of the window. */
    frame(places: Frames) {
      frames = places;
      reframed = true;
      if (told > 0) prepare();
      invalidate();
    },
    /** The floor belongs to the page. What stands on it has its color. */
    tint(color: string) {
      decor?.tint(color);
      invalidate();
    },
    /** To a point of the story, from 0 on the first screen to 4 at Enter and 5 at the name. */
    go(progress: number, now = false) {
      if (progress === wanted && !now) return;
      wanted = progress;
      if (now) {
        told = progress;
        if (told > 0) prepare();
        stale = true;
      }
      invalidate();
    },
    /** What the pointer does with Enter. */
    press(how: "off" | "over" | "down") {
      tale.enter.goal = how === "off" ? 0 : how === "over" ? POINTED : PRESSED;
      invalidate();
    },
    /** Where Enter is, as soon as the small keyboard is closed. */
    enterSpot() {
      if (told < 2.96 || told > 4.4 || !tale.enter.mesh) return null;
      const { x, z, width } = tale.enter;
      // All that it takes up when it moves. A place that moves along would slip away from a pointer at its edge.
      const top = KEY_HEIGHT + POINTED;
      return spotOf(x, z, width, 0.9, top);
    },
    /** Where the contacts are, once the camera is almost at them. */
    contactSpots() {
      if (!author || told < 4.9) return null;
      const { x, z } = author.group.position;
      return author.links.map((link) => spotOf(x + link.x, z + link.z, link.width, link.depth * 0.9, link.height + 0.15));
    },
    /** What the pointer does with a contact. */
    pressContact(index: number, how: "off" | "over" | "down") {
      author?.press(index, how);
      invalidate();
    },
    /** The letter at a pixel, or none. */
    letterAt(x: number, y: number): number | null {
      if (!author || told < 4.6) return null;
      lookThrough(x, y);
      const far = (TOP - sight.origin.y) / sight.direction.y;
      return author.letterAt(sight.origin.x + sight.direction.x * far, sight.origin.z + sight.direction.z * far);
    },
    pointLetter(index: number | null) {
      if (author?.point(index)) invalidate();
    },
    holdLetter(index: number) {
      author?.hold(index);
      invalidate();
    },
    releaseLetters() {
      author?.release();
      invalidate();
    },
    /** For whoever types the name on a real keyboard. */
    type(text: string) {
      if (!author || told < 4.9) return;
      for (const index of author.lettersOf(text)) author.hold(index);
      invalidate();
    },
    /** Sideways, for a keyboard that is wider than the screen. */
    pan(target: number, now = false) {
      panTarget = target;
      if (now) pan = target;
      invalidate();
    },
    /** One key after the other, and at once for a single one. */
    look(next: readonly KeyLook[], now = false) {
      const changed: KeyState[] = [];
      for (const [index, { cap, legend, picked }] of next.entries()) {
        const state = states[index];
        if (!state) continue;
        const look: Look = { color: new Color(cap), legend: new Color(legend), picked };
        // Already on its way there.
        if (state.next && sameLook(state.next, look)) continue;
        state.next = null;
        if (now) {
          state.look = look;
          state.color.copy(look.color);
          state.legend.copy(look.legend);
          paint(state);
        } else if (!sameLook(state.look, look)) {
          state.next = look;
          // The key of a category is the one that was pressed, so it goes first.
          if (index < apps.length) changed.push(state);
          else changed.unshift(state);
        }
      }
      const apart = Math.min(APART, ALTOGETHER / changed.length);
      for (const [order, state] of changed.entries()) state.wait = order * apart;
      if (now) showPaint();
      invalidate();
    },
    point(index: number | null) {
      if (pointed === index) return;
      pointed = index;
      invalidate();
    },
    hold(index: number | null) {
      if (held === index) return;
      held = index;
      invalidate();
    },
    /** Which key is seen at a pixel. After the apps come the categories. */
    keyAt(x: number, y: number): number | null {
      lookThrough(x, y);
      let found: number | null = null;
      let nearest = Infinity;
      for (const [index, key] of places.entries()) {
        const state = states[index];
        if (!state) continue;
        const { x: middle, z } = state;
        // Where it stands when nobody points at it, or it would slip away from a pointer at its edge.
        const bottom = (state.look?.picked && told < 0.03 ? PICKED : 0) + state.over;
        // Halfway between the foot of a key and its narrower top.
        box.min.set(middle - key.width / 2 + 0.09, bottom, z - 0.44);
        box.max.set(middle + key.width / 2 - 0.09, bottom + KEY_HEIGHT, z + 0.4);
        const distance = sight.intersectBox(box, point)?.distanceTo(sight.origin) ?? Infinity;
        if (distance < nearest) [found, nearest] = [index, distance];
      }
      if (found !== null || told > 0.02) return found;
      // The gaps belong to the keys, so that there is nothing to miss between them.
      sight.at((KEY_HEIGHT - sight.origin.y) / sight.direction.y, point);
      const [column, row] = [point.x + layout.columns / 2, point.z + layout.rows / 2];
      const index = places.findIndex((key) => column >= key.column && column < key.column + key.width && row >= key.row && row < key.row + 1);
      return index < 0 ? null : index;
    },
    /** The middle of the far edge of a key, where its label goes, and how large and how turned the key looks. */
    topOf(index: number) {
      const key = places[index];
      if (!key) return null;
      const state = states[index];
      if (!state) return null;
      const { x, z } = state;
      const y = KEY_HEIGHT + Math.max(0, state.y + state.over);
      const [left, right] = [project(x - key.width / 2, y, z), project(x + key.width / 2, y, z)];
      const width = Math.hypot(right.x - left.x, right.y - left.y);
      return { ...project(x, y, z - 0.4), width, height: width / key.width / 1.15, angle: (Math.atan2(right.y - left.y, right.x - left.x) * 180) / Math.PI };
    },
    /** Where the middle of a key is going to be, once nothing moves anymore. */
    restOf(index: number) {
      const key = places[index];
      if (!key) return undefined;
      const [x, z] = centerOf(key);
      return projectBy(placeOf(to, size, panTarget), size, new Vector3(x, KEY_HEIGHT, z));
    },
    /** How far it can be panned, where it is going to stand. */
    limits: () => slideLimits(to, size, layout),
    onFrame(next: (() => void) | null) {
      listener = next;
    },
    setVisible(next: boolean) {
      visible = next;
      last = 0;
      invalidate();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      clearTimeout(ahead);
      canvas.removeEventListener("webglcontextlost", lost);
      tale.dispose();
      decor?.dispose();
      author?.dispose();
      scene.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        object.geometry.dispose();
        (object.material as MeshStandardMaterial).dispose();
      });
      legends.texture.dispose();
      scene.environment?.dispose();
      renderer.dispose();
    },
  };
}

export type KeyboardScene = Awaited<ReturnType<typeof createScene>>;
