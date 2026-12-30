// Turns the path of a logo into a symbol of the sprite. Logos are shown at 16 to 24
// pixels, so a unit of their 24x24 box is at most two pixels of a 2x screen. The path is
// rewritten to the shortest one that looks the same there.

/** Grid lines per unit. Whole numbers on a fine grid are shorter than decimals. */
const GRID = 40;
/** How far straight lines may be from the curve they replace, in units. */
const TOLERANCE = 0.03;
/** Most logos take less than 1 KB, and every visitor downloads all of them. */
const MAX_LENGTH = 6000;

const VALUES = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const NUMBER = /[\s,]*([+-]?(?:\d*\.\d+|\d+\.?)(?:e[+-]?\d+)?)/iy;
/** The two flags of an arc may be written without a space after them. */
const FLAG = /[\s,]*([01])/y;

function* commandsOf(path) {
  for (const [, letter, text] of path.matchAll(/([mlhvcsqtaz])([^mlhvcsqtaz]*)/gi)) {
    const type = letter.toLowerCase();
    const values = [];
    for (let at = 0; at < text.trimEnd().length; ) {
      const pattern = type === "a" && [3, 4].includes(values.length % 7) ? FLAG : NUMBER;
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (!match) throw new Error(`Cannot read "${letter}${text}" in a path`);
      values.push(Number(match[1]));
      at = pattern.lastIndex;
    }
    const size = VALUES[type];
    const count = size === 0 ? 1 : values.length / size;
    if (values.length !== count * size || !Number.isInteger(count) || count === 0) throw new Error(`Wrong number of values in "${letter}${text}"`);
    for (let index = 0; index < count; index++) {
      // Pairs that follow the one of a move are lines.
      yield { type: type === "m" && index > 0 ? "l" : type, relative: letter === type, values: values.slice(index * size, (index + 1) * size) };
    }
  }
}

/** Cubic curves for an arc, one per quarter turn. The math is in appendix B.2.4 of the SVG 2 specification. */
function arcToCurves([x1, y1], [radiusX, radiusY, degrees, large, sweep], [x2, y2]) {
  if (x1 === x2 && y1 === y2) return [];
  const [rx, ry] = [Math.abs(radiusX), Math.abs(radiusY)];
  if (rx === 0 || ry === 0) return [[x1, y1, x2, y2, x2, y2]];
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  // Half the way from the end to the start, where the ellipse is a circle with radius 1.
  let u = (cos * (x1 - x2) + sin * (y1 - y2)) / 2 / rx;
  let v = (cos * (y1 - y2) - sin * (x1 - x2)) / 2 / ry;
  const scale = Math.max(1, Math.hypot(u, v));
  [u, v] = [u / scale, v / scale];
  const offset = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, 1 / (u * u + v * v) - 1));
  const [centerU, centerV] = [offset * v, -offset * u];
  const toPath = (a, b) => {
    const [px, py] = [(a + centerU) * scale * rx, (b + centerV) * scale * ry];
    return [cos * px - sin * py + (x1 + x2) / 2, sin * px + cos * py + (y1 + y2) / 2];
  };

  const start = Math.atan2(v - centerV, u - centerU);
  let turn = Math.atan2(-v - centerV, -u - centerU) - start;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-6));
  const step = turn / count;
  const handle = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: count }, (_, index) => {
    const [from, to] = [start + index * step, start + (index + 1) * step];
    return [
      ...toPath(Math.cos(from) - handle * Math.sin(from), Math.sin(from) + handle * Math.cos(from)),
      ...toPath(Math.cos(to) + handle * Math.sin(to), Math.sin(to) - handle * Math.cos(to)),
      ...toPath(Math.cos(to), Math.sin(to)),
    ];
  });
}

/** The path in absolute moves, lines, cubic curves and closings. */
function parse(path) {
  const segments = [];
  let [x, y] = [0, 0];
  let start = [0, 0];
  let last = "";
  let handle = [0, 0];
  const add = (type, points) => {
    segments.push({ type, points });
    [x, y] = points.slice(-2);
  };
  /** The control point that `s` and `t` leave out. */
  const mirrored = (...curves) => (curves.includes(last) ? [2 * x - handle[0], 2 * y - handle[1]] : [x, y]);

  for (const { type, relative, values } of commandsOf(path)) {
    const [left, top] = relative ? [x, y] : [0, 0];
    const points = values.map((value, index) => value + (index % 2 ? top : left));
    if (type === "m") {
      start = points;
      add("m", points);
    } else if (type === "z") add("z", start);
    else if (type === "l") add("l", points);
    else if (type === "h") add("l", [points[0], y]);
    else if (type === "v") add("l", [x, values[0] + top]);
    else if (type === "a") {
      const end = [values[5] + left, values[6] + top];
      for (const curve of arcToCurves([x, y], values, end)) add("c", curve);
    } else if (type === "c" || type === "s") {
      const curve = type === "s" ? [...mirrored("c", "s"), ...points] : points;
      handle = curve.slice(2, 4);
      add("c", curve);
    } else {
      const [cx, cy, endX, endY] = type === "t" ? [...mirrored("q", "t"), ...points] : points;
      handle = [cx, cy];
      add("c", [x + ((cx - x) * 2) / 3, y + ((cy - y) * 2) / 3, endX + ((cx - endX) * 2) / 3, endY + ((cy - endY) * 2) / 3, endX, endY]);
    }
    last = type;
  }
  return segments;
}

/** The points of each closed outline, close enough together to stand for the curves. */
function outlinesOf(segments) {
  const outlines = [];
  let [x, y] = [0, 0];
  let closed = true;
  for (const { type, points } of segments) {
    if (type === "m") outlines.push([points]);
    else {
      if (closed) outlines.push([[x, y]]);
      const outline = outlines.at(-1);
      if (type === "c") {
        const [ax, ay, bx, by, endX, endY] = points;
        for (let step = 1; step < 16; step++) {
          const t = step / 16;
          const [p, q, r, s] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t ** 2, t ** 3];
          outline.push([p * x + q * ax + r * bx + s * endX, p * y + q * ay + r * by + s * endY]);
        }
      }
      outline.push(points.slice(-2));
    }
    closed = type === "z";
    [x, y] = points.slice(-2);
  }
  // A fill closes what the path leaves open.
  return outlines.map((outline) => [...outline, outline[0]]);
}

function distance([x, y], [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const along = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** Leaves out the points that are within the tolerance of a line between others (Douglas-Peucker). */
function withoutDetours(points) {
  const [first, end] = [points[0], points.at(-1)];
  let [farthest, at] = [0, 0];
  points.forEach((point, index) => {
    const away = distance(point, first, end);
    if (away > farthest) [farthest, at] = [away, index];
  });
  if (farthest <= TOLERANCE) return [first, end];
  return [...withoutDetours(points.slice(0, at + 1)), ...withoutDetours(points.slice(at)).slice(1)];
}

const straightened = (segments) =>
  outlinesOf(segments)
    .map(withoutDetours)
    // Two points and the way back have no area.
    .filter((corners) => corners.length > 3)
    .flatMap(([first, ...rest]) => [
      { type: "m", points: first },
      ...rest.slice(0, -1).map((points) => ({ type: "l", points })),
      { type: "z", points: first },
    ]);

/** The path on the grid, with every point relative to the one before it, so rounding never adds up. */
function draw(segments) {
  let path = "";
  let last = "";
  let [x, y] = [0, 0];
  let handle = null;
  const put = (letter, values) => {
    path += (letter === last ? " " : letter) + values.join(" ");
    last = letter === "m" ? "l" : letter;
  };
  for (const { type, points } of segments) {
    const to = points.map((value) => Math.round(value * GRID));
    const by = to.map((value, index) => value - (index % 2 ? y : x));
    if (type === "z") put("z", []);
    else if (type === "m") put("m", by);
    else if (by.every((value) => value === 0)) continue;
    else if (type === "l" && by[1] === 0) put("h", [by[0]]);
    else if (type === "l" && by[0] === 0) put("v", [by[1]]);
    else if (type === "l") put("l", by);
    else {
      const [mirrorX, mirrorY] = handle ? [x - handle[0], y - handle[1]] : [0, 0];
      if (by[0] === mirrorX && by[1] === mirrorY) put("s", by.slice(2));
      else put("c", by);
    }
    handle = type === "c" ? to.slice(2, 4) : null;
    [x, y] = to.slice(-2);
  }
  return path.replaceAll(" -", "-");
}

export function logoSymbol({ slug, path, evenodd = false }) {
  const segments = parse(path);
  const [shortest] = [segments, straightened(segments)].map(draw).sort((a, b) => a.length - b.length);
  if (shortest.length > MAX_LENGTH) {
    throw new Error(
      `The logo "${slug}" takes ${shortest.length} bytes, and the limit is ${MAX_LENGTH}. Draw a simpler one in scripts/brand-icons, in a file named after the app.`,
    );
  }
  return `<symbol id="${slug}" viewBox="0 0 ${24 * GRID} ${24 * GRID}"><path${evenodd ? ' fill-rule="evenodd"' : ""} d="${shortest}"/></symbol>`;
}
