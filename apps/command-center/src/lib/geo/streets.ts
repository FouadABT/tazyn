import * as T from "three";
import type { CityNetwork, Street } from "../city";
import { streetStyle, totalLanes, type MapMode } from "../roads";
import { roadGrade, slopeColour } from "./grade";
import { roadTop, type createRoadLevels, type HeightField } from "./height";

type Levels = ReturnType<typeof createRoadLevels>;
const paving = new T.Color("#eee9dc"),
  curb = new T.Color("#969c95"),
  bank = new T.Color("#8b9086"),
  asphalt = new T.Color("#87959f"),
  avenue = new T.Color("#75858e");
const white = new T.Color("#fafbf6"),
  center = new T.Color("#ffdf90"),
  concrete = new T.Color("#adb1aa"),
  support = new T.Color("#8b958f"),
  shaded = new T.Color("#737e7b"),
  underpass = new T.Color("#abb5a4");

const pavementTop = roadTop + 0.15;

// Sample the terrain in the direction of the scene's NW light. Bake the light into the
// vertex colors once per station. This keeps the markings crisp even at a grazing angle.
function sunlight(field: HeightField, x: number, y: number) {
  const nw = field.at(x - 8, y + 8);
  const se = field.at(x + 8, y - 8);
  const hollow = Math.max(0, (nw + se) * 0.5 - field.at(x, y));
  return T.MathUtils.clamp(1 + (se - nw) * 0.135 - Math.min(0.12, hollow * 0.15), 0.62, 1.32);
}

/** Keep the centerline on the exact height field at crests, including changes on the SW–NE diagonal. */
function sectionEnds(field: HeightField, x: number, y: number, dx: number, dy: number, length: number) {
  const cuts = [0, 1];
  function cross(origin: number, delta: number) {
    const lo = Math.min(origin, origin + delta);
    const hi = Math.max(origin, origin + delta);
    for (let edge = (Math.floor(lo / field.step) + 1) * field.step; edge < hi; edge += field.step) {
      const t = (edge - origin) / delta;
      // A nearly planar crossing needs no extra geometry. Retain sharp breaks.
      const r = Math.min(t, 1 - t, 3 / length);
      const h = (u: number) => field.at(x + u * dx, y + u * dy);
      if (Math.abs(h(t) - (h(t - r) + h(t + r)) / 2) > 0.04) cuts.push(t);
    }
  }
  const east = x - field.x0;
  const north = y - field.y0;
  cross(east, dx);
  cross(north, dy);
  cross(east - north, dx - dy);
  cuts.sort((a, b) => a - b);
  const ends = [0];
  for (let i = 1; i < cuts.length; i++) {
    const start = ends.at(-1)!;
    const span = cuts[i]! - start;
    if (span * length < 0.02 && cuts[i] !== 1) continue;
    const count = Math.ceil((span * length) / 6);
    for (let k = 1; k <= count; k++) ends.push(start + (span * k) / count);
  }
  return ends;
}

export function createStreets(net: CityNetwork, field: HeightField, levels: Levels, mode: MapMode) {
  // Share each cross-section with its neighbours. Typed buffers avoid three large
  // temporary JS arrays when rebuilding all streets on a color-mode change.
  const initial = Math.max(256, net.streets.length * 256);
  let positions = new Float32Array(initial * 3);
  let colors = new Uint16Array(initial * 3);
  let indices = new Uint32Array(initial * 3);
  let vertices = 0;
  let count = 0;
  const point = (x: number, y: number, level: number, color: T.Color, light = 1) => {
    const k = vertices++ * 3;
    if (k === positions.length) {
      const xyz = new Float32Array(k * 2);
      const rgb = new Uint16Array(k * 2);
      xyz.set(positions);
      rgb.set(colors);
      positions = xyz;
      colors = rgb;
    }
    positions[k] = x;
    positions[k + 1] = field.at(x, y) + level;
    positions[k + 2] = -y;
    colors[k] = Math.min(1, color.r * light) * 65535;
    colors[k + 1] = Math.min(1, color.g * light) * 65535;
    colors[k + 2] = Math.min(1, color.b * light) * 65535;
  };
  const face = (a: number, b: number, c: number) => {
    if (count === indices.length) {
      const bigger = new Uint32Array(count * 2);
      bigger.set(indices);
      indices = bigger;
    }
    indices[count++] = a;
    indices[count++] = b;
    indices[count++] = c;
  };
  function quad(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    z0: number,
    z1: number,
    z2: number,
    z3: number,
    col: T.Color,
  ) {
    const k = vertices;
    point(x0, y0, z0, col);
    point(x1, y1, z1, col);
    point(x2, y2, z2, col);
    point(x3, y3, z3, col);
    face(k, k + 1, k + 2);
    face(k, k + 2, k + 3);
  }

  // Subdivide every street so it follows slopes between survey samples, including long straight arterials.
  const street = (s: Street) => {
    const lanes = totalLanes(s);
    const major = /primary|secondary|trunk|motorway/.test(s.k);
    const half = Math.max(1.8, lanes * 1.6);
    const tint =
      mode === "lanes" || mode === "speed"
        ? new T.Color(streetStyle(s, mode, 1).colour).lerp(asphalt, 0.23)
        : major
          ? avenue
          : asphalt;
    const slopeTint = mode === "slope" ? new T.Color() : null;
    const previousPairs: number[] = [];
    const previousColors: T.Color[] = [];
    const p = s.p;
    const atNode = (j: number) => {
      // A repeated endpoint must not collapse both curbs onto the centerline.
      let a = j,
        b = j;
      while (a > 0 && p[a] === p[j] && p[a + 1] === p[j + 1]) a -= 2;
      while (b + 2 < p.length && p[b] === p[j] && p[b + 1] === p[j + 1]) b += 2;
      const vx = p[b]! - p[a]!;
      const vy = p[b + 1]! - p[a + 1]!;
      const len = Math.hypot(vx, vy) || 1;
      return [-vy / len, vx / len] as const;
    };
    let previous = atNode(0),
      distance = 0,
      nextPier = 0;
    for (let j = 2; j < p.length; j += 2) {
      const x = p[j - 2]!,
        y = p[j - 1]!,
        dx = p[j]! - x,
        dy = p[j + 1]! - y;
      const length = Math.hypot(dx, dy);
      if (length < 0.02) continue;
      const ex = dx / length,
        ey = dy / length;
      const next = atNode(j),
        cuts = sectionEnds(field, x, y, dx, dy, length),
        steps = cuts.length - 1;
      let lastLight = mode === "class" ? sunlight(field, x, y) : 1;
      for (let i = 0; i < steps; i++) {
        const a = cuts[i]!,
          b = cuts[i + 1]!;
        const x0 = x + dx * a,
          y0 = y + dy * a,
          x1 = x + dx * b,
          y1 = y + dy * b;
        const ax = i === 0 ? previous[0] : -ey,
          ay = i === 0 ? previous[1] : ex;
        const bx = i === steps - 1 ? next[0] : -ey,
          by = i === steps - 1 ? next[1] : ex;
        const za = levels.offset(x0, y0, ex, ey),
          zb = levels.offset(x1, y1, ex, ey);
        const light = mode === "class" ? sunlight(field, x1, y1) : 1;
        let pair = 0;
        function strip(left: number, right: number, z: number, c: T.Color, base = z) {
          let start = previousPairs[pair];
          // Do not interpolate across a change of paint, grade or bridge structure.
          const share = z <= pavementTop && base >= 0 && c !== slopeTint;
          if (!share || start === undefined || previousColors[pair] !== c) {
            start = vertices;
            point(x0 + ax * left, y0 + ay * left, za + z, c, lastLight);
            point(x0 + ax * right, y0 + ay * right, za + base, c, lastLight);
          }
          const end = vertices;
          point(x1 + bx * left, y1 + by * left, zb + z, c, light);
          point(x1 + bx * right, y1 + by * right, zb + base, c, light);
          face(start, end, end + 1);
          face(start, end + 1, start + 1);
          previousPairs[pair] = end;
          previousColors[pair++] = c;
        }
        // The raised footway has two solid vertical faces. Its outer face meets the
        // surrounding terrain and its inner face meets the exact asphalt edge.
        for (const side of [-1, 1]) {
          const inside = side * half;
          const outside = side * (half + 1.35);
          strip(inside, inside, pavementTop, curb, roadTop);
          strip(inside, outside, pavementTop, paving);
          strip(outside, outside, pavementTop, bank, 0);
        }
        const surface = slopeTint?.set(slopeColour(roadGrade(field, (x0 + x1) / 2, (y0 + y1) / 2, ex, ey))) ?? tint;
        // Markings replace a narrow strip of asphalt. Adjacent faces share coordinates,
        // eliminating both floating paint and depth flicker at the crest of a hill.
        let edge = -half;
        function mark(at: number, radius: number, paint: T.Color) {
          strip(edge, at - radius, roadTop, surface);
          strip(at - radius, at + radius, roadTop, paint);
          edge = at + radius;
        }
        if (major || lanes > 2) mark(-half + 0.35, 0.08, white);
        for (let lane = 1; lane < lanes; lane++) {
          const split = -half + lane * 3.2;
          const divided = s.l[1] > 0 && lane === s.l[0];
          if (divided && lanes >= 3) mark(split, 0.11, center);
          else mark(split, 0.095, distance % 10 < 5 ? white : surface);
        }
        if (major || lanes > 2) mark(half - 0.35, 0.08, white);
        strip(edge, half, roadTop, surface);
        if (Math.max(za, zb) > 0.12) {
          const width = half + 1.25;
          // Keep the shadow below any crossing street and align both sides of each pier.
          quad(
            x0 - ax * width,
            y0 - ay * width,
            x1 - bx * width,
            y1 - by * width,
            x1 + bx * width,
            y1 + by * width,
            x0 + ax * width,
            y0 + ay * width,
            0.08,
            0.08,
            0.08,
            0.08,
            underpass,
          );
          const pier = za > 1 && distance >= nextPier;
          if (pier) nextPier = distance + 14;
          for (const side of [-1, 1]) {
            const edge = side * width;
            strip(edge, edge, 0.35, concrete, -0.72);
            strip(edge, edge, 0.88, support, 0.35);
            strip(edge - 0.1, edge + 0.1, 0.93, white);
            if (pier) {
              const px = x0 + ax * side * half * 0.65,
                py = y0 + ay * side * half * 0.65;
              const corners = [
                [-0.68, -0.68],
                [0.68, -0.68],
                [0.68, 0.68],
                [-0.68, 0.68],
              ] as const;
              for (const [k, [u, v]] of corners.entries()) {
                const [r, t] = corners[(k + 1) % 4]!;
                quad(
                  px + u,
                  py + v,
                  px + r,
                  py + t,
                  px + r,
                  py + t,
                  px + u,
                  py + v,
                  -0.25,
                  -0.25,
                  za,
                  za,
                  k % 2 ? shaded : support,
                );
              }
            }
          }
        }
        distance += length * (b - a);
        lastLight = light;
      }
      previous = next;
    }
  };
  for (const s of net.streets) street(s);
  for (const p of net.junctions) {
    if (p.length < 6) continue;
    let x = 0,
      y = 0;
    for (let i = 0; i < p.length; i += 2) {
      x += p[i]!;
      y += p[i + 1]!;
    }
    x /= p.length / 2;
    y /= p.length / 2;
    const k = vertices;
    const light = mode === "class" ? sunlight(field, x, y) : 1;
    // Overlap rounded network endpoints slightly so the ground cannot peek through the join at a low angle.
    const junctionHeight = roadTop - 0.004;
    point(x, y, junctionHeight, asphalt, light);
    for (let i = 0; i < p.length; i += 2) {
      const dx = p[i]! - x,
        dy = p[i + 1]! - y;
      const pad = 0.2 / Math.max(1, Math.hypot(dx, dy));
      point(p[i]! + dx * pad, p[i + 1]! + dy * pad, junctionHeight, asphalt, light);
      face(k, k + 1 + i / 2, k + 1 + ((i + 2) % p.length) / 2);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.BufferAttribute(positions.slice(0, vertices * 3), 3));
  geo.setAttribute("color", new T.BufferAttribute(colors.slice(0, vertices * 3), 3, true));
  const faces = vertices < 65536 ? new Uint16Array(indices.subarray(0, count)) : indices.slice(0, count);
  geo.setIndex(new T.BufferAttribute(faces, 1));
  return new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
}
