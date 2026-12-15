import * as THREE from "three";
import type { CityNetwork } from "../city";
import type { HeightField } from "./height";

type Row = (number | null)[];
type Point = THREE.Vector2;
const walls = [0xfff9e9, 0xf4e6cf, 0xfffdf5, 0xead6b7, 0xfcf0dd, 0xfbf9ef, 0xfff6e8].map((c) => new THREE.Color(c));
const roofs = [
  0xfffaf0, 0xefe4d5, 0xf9ecd9, 0xeee3cd, 0xe7dfcd, 0xfff8e3, 0xe9d1b7, 0xf4ece3, 0xe9eeee, 0xc98263, 0xa2bfd1,
].map((c) => new THREE.Color(c));

function seed(row: Row) {
  const hash = Math.sin(row[1]! * 13.38 + row[2]! * 8.73) * 43847;
  return hash - Math.floor(hash);
}

/** Metres for display. Negative encoded values are storeys. Remaining heights are illustrative. */
export function buildingHeight(row: Row): number {
  const known = row[0];
  if (known && Number.isFinite(known)) return known > 0 ? known : -known * 3.2;
  let twiceArea = 0;
  for (let i = 1, j = row.length - 2; i + 1 < row.length; j = i, i += 2)
    twiceArea += row[j]! * row[i + 1]! - row[i]! * row[j + 1]!;
  const area = Math.abs(twiceArea) / 2;
  const r = seed(row);
  if (area < 42) return 3.4;
  if (area > 900) return 6.5 + Math.floor(r * 4);
  const floors = area < 90 ? 1 + Math.floor(2.4 * r) : 2 + Math.floor(3.25 * r);
  return 3.2 * floors + 0.55;
}

// A plaster bay repeats across a facade. Mipmaps blend recesses away at city scale.
function facade() {
  const size = 64,
    pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = 4 * (y * size + x);
      let colour = 0xffffff;
      if (y < 3) colour = 0xe7dfd5;
      if (x >= 17 && x < 47 && y >= 14 && y < 49) colour = 0xefdcca;
      if (x >= 20 && x < 44 && y >= 17 && y < 47)
        colour = x === 31 || x === 32 || y === 37 ? 0xcdd5ce : y > 42 ? 0x526675 : 0x8298a2;
      if (x >= 15 && x < 49 && y >= 12 && y <= 14) colour = 0xb7aba1;
      pixels[i] = colour >> 16;
      pixels[i + 1] = (colour >> 8) & 255;
      pixels[i + 2] = colour & 255;
      pixels[i + 3] = 255;
    }
  const t = new THREE.DataTexture(pixels, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Sample major centerlines into 40 m cells. Reject roof outlines enclosing a sample.
function majorRoads(net: CityNetwork) {
  const grid = new Map<number, Point[]>();
  for (const road of net.streets) {
    if (!/^(motorway|trunk|primary|secondary|tertiary)/.test(road.k)) continue;
    const p = road.p;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2]!,
        ay = p[i - 1]!,
        dx = p[i]! - ax,
        dy = p[i + 1]! - ay;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 2));
      for (let j = 0; j <= n; j++) {
        const x = ax + (dx * j) / n,
          y = ay + (dy * j) / n;
        const key = Math.floor(x / 40) * 1024 + Math.floor(y / 40);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key)!.push(new THREE.Vector2(x, y));
      }
    }
  }
  return (ring: Point[]) => {
    const { min, max } = new THREE.Box2().setFromPoints(ring);
    for (let x = Math.floor(min.x / 40); x <= Math.floor(max.x / 40); x++)
      for (let y = Math.floor(min.y / 40); y <= Math.floor(max.y / 40); y++) {
        for (const p of grid.get(x * 1024 + y) ?? []) {
          if (p.x < min.x || p.x > max.x || p.y < min.y || p.y > max.y) continue;
          let inside = false;
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const a = ring[i]!,
              b = ring[j]!;
            if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
          }
          if (inside) return true;
        }
      }
    return false;
  };
}

class Batch {
  pos: number[] = [];
  uv: number[] = [];
  colors: number[] = [];
  index: number[] = [];
  shade: number[] = [];
  alpha: number[] = [];
  shadeIndex: number[] = [];

  vertex(p: Point, height: number, c: THREE.Color, u = 0.1, v = 0.5, k = 1) {
    this.pos.push(p.x, height, -p.y);
    this.uv.push(u, v);
    this.colors.push(c.r * k, c.g * k, c.b * k);
  }
  wall(a: Point, b: Point, base: number, top: number, c: THREE.Color, windows: boolean) {
    const i = this.pos.length / 3;
    const bays = windows ? Math.round(a.distanceTo(b) / 3.6) : 0;
    const floor = bays ? (base - top) / 3.2 : 0.5;
    const u = bays ? 0 : 0.1;
    this.vertex(a, base, c, u, floor, 0.71);
    this.vertex(b, base, c, bays || 0.1, floor, 0.71);
    this.vertex(b, top, c, bays || 0.1, bays ? 0 : 0.5);
    this.vertex(a, top, c, u, bays ? 0 : 0.5);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  shadow(a: Point, b: Point, height: number, field: HeightField) {
    // Outward normal of a CCW edge is (dy, -dx). Sunlight comes from the northwest.
    const dx = b.x - a.x,
      dy = b.y - a.y;
    if (dx + dy <= 0) return;
    const i = this.shade.length / 3;
    for (const t of [0, 0.78, 1]) {
      const d = t * height * 0.54;
      for (const p of [a, b]) {
        const x = p.x + d,
          y = p.y - d;
        this.shade.push(x, field.at(x, y) + 0.09, -y);
        this.alpha.push(1, 1, 1, t === 0 ? 0.28 : t === 1 ? 0 : 0.17);
      }
    }
    for (const j of [i, i + 2]) this.shadeIndex.push(j, j + 2, j + 1, j + 1, j + 2, j + 3);
  }
  // A stairwell cap contained within the largest interior roof triangle.
  stairwell(ring: Point[], faces: number[][], top: number, c: THREE.Color) {
    let best = 0,
      center: Point | undefined,
      direction: Point | undefined;
    for (const f of faces) {
      const a = ring[f[0]!]!,
        b = ring[f[1]!]!,
        d = ring[f[2]!]!;
      const u = a.distanceTo(b),
        v = b.distanceTo(d),
        w = d.distanceTo(a);
      const radius = Math.abs((b.x - a.x) * (d.y - a.y) - (d.x - a.x) * (b.y - a.y)) / (u + v + w);
      if (radius < 1.55 || radius <= best) continue;
      best = radius;
      center = new THREE.Vector2()
        .addScaledVector(a, v)
        .addScaledVector(b, w)
        .addScaledVector(d, u)
        .divideScalar(u + v + w);
      direction = b.clone().sub(a).normalize();
    }
    if (!center || !direction) return;
    const s = Math.min(best, 2.4),
      perp = new THREE.Vector2(-direction.y, direction.x);
    const corner = (x: number, y: number) =>
      center
        .clone()
        .addScaledVector(direction, x * s)
        .addScaledVector(perp, y * s);
    const box = [corner(-0.72, -0.49), corner(0.72, -0.49), corner(0.72, 0.49), corner(-0.72, 0.49)];
    const start = this.pos.length / 3;
    for (const p of box) this.vertex(p, top + 1.55, walls[2]!);
    this.index.push(start, start + 1, start + 2, start, start + 2, start + 3);
    box.forEach((p, i) => this.wall(p, box[(i + 1) % 4]!, top, top + 1.55, c, false));
  }
  add(row: Row, ring: Point[], field: HeightField) {
    const heights = ring.map((p) => field.at(p.x, p.y));
    const h = buildingHeight(row),
      high = Math.max(...heights),
      base = Math.min(...heights) - 1.5,
      top = high + h;
    const code = Math.floor(seed(row) * 100000);
    const wall = walls[code % walls.length]!,
      roof = roofs[(code >> 4) % roofs.length]!;
    const faces = THREE.ShapeUtils.triangulateShape(ring, []);
    const start = this.pos.length / 3;
    for (const p of ring) this.vertex(p, top, roof);
    for (const f of faces) this.index.push(start + f[0]!, start + f[1]!, start + f[2]!);
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      this.wall(a, b, base, top, wall, a.distanceToSquared(b) > 6.25);
      this.shadow(a, b, h, field);
    });
    if (h > 6 && code % 4 !== 0) this.stairwell(ring, faces, top, wall);
  }

  append(group: THREE.Group, solid: THREE.Material, shade: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.index);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    group.add(new THREE.Mesh(g, solid));
    const s = new THREE.BufferGeometry();
    s.setAttribute("position", new THREE.Float32BufferAttribute(this.shade, 3));
    s.setAttribute("color", new THREE.Float32BufferAttribute(this.alpha, 4));
    s.setIndex(this.shadeIndex);
    s.computeBoundingSphere();
    group.add(new THREE.Mesh(s, shade));
  }
}

/** Five by four spatial batches, each drawn once for walls/roofs and once for soft shadows. */
export function createBuildings(rows: Row[], field: HeightField, net: CityNetwork): THREE.Group {
  const group = new THREE.Group();
  group.name = "Taza buildings";
  const coversRoad = majorRoads(net);
  const [x0, y0, x1, y1] = net.bounds;
  const buckets = Array.from({ length: 20 }, () => [] as Row[]);
  for (const row of rows) {
    if (row.length < 7 || row.length % 2 === 0) continue;
    const gx = THREE.MathUtils.clamp(Math.floor((5 * (row[1]! - x0)) / (x1 - x0)), 0, 4);
    const gy = THREE.MathUtils.clamp(Math.floor((4 * (row[2]! - y0)) / (y1 - y0)), 0, 3);
    buckets[gy * 5 + gx]!.push(row);
  }
  const texture = facade();
  const solid = new THREE.MeshLambertMaterial({ vertexColors: true, map: texture });
  solid.addEventListener("dispose", () => texture.dispose());
  const shade = new THREE.MeshBasicMaterial({
    color: 0x29374b,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  shade.forceSinglePass = true;
  for (const bucket of buckets) {
    if (!bucket.length) continue;
    const batch = new Batch();
    for (const row of bucket) {
      const ring: Point[] = [];
      for (let i = 1; i < row.length; i += 2) ring.push(new THREE.Vector2(row[i]!, row[i + 1]!));
      if (coversRoad(ring)) continue;
      batch.add(row, ring, field);
    }
    if (batch.pos.length) batch.append(group, solid, shade);
  }
  return group;
}
