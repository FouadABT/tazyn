import * as THREE from "three";
import type { CityNetwork } from "../city";
import { totalLanes } from "../roads";
import type { HeightField } from "./height";

// Illustrative planting only. Test the whole canopy against streets and building bounds.
type Blocker = (x: number, y: number, radius: number) => boolean;
const cell = (v: number) => Math.floor(v / 32);
const key = (x: number, y: number) => x * 65536 + y;
const maxRadius = 3.6;
const curb = (lanes: number) => Math.max(1, lanes) * 1.6 + 2;

function clearances(net: CityNetwork, rows: (number | null)[][]) {
  const grid = new Map<number, Blocker[]>();
  function insert(x0: number, y0: number, x1: number, y1: number, test: Blocker) {
    for (let x = cell(x0 - maxRadius); x <= cell(x1 + maxRadius); x++) {
      for (let y = cell(y0 - maxRadius); y <= cell(y1 + maxRadius); y++) {
        const k = key(x, y);
        const bucket = grid.get(k);
        if (bucket) bucket.push(test);
        else grid.set(k, [test]);
      }
    }
  }
  function polygon(p: (number | null)[], start: number) {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (let i = start; i + 1 < p.length; i += 2) {
      const x = p[i]!,
        y = p[i + 1]!;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    insert(x0, y0, x1, y1, (x, y, r) => x + r > x0 && x - r < x1 && y + r > y0 && y - r < y1);
  }
  function reserve(x: number, y: number, radius: number) {
    insert(
      x - radius,
      y - radius,
      x + radius,
      y + radius,
      (px, py, r) => (px - x) ** 2 + (py - y) ** 2 < (radius + r) ** 2,
    );
  }
  for (const row of rows) polygon(row, 1);
  for (const boundary of net.junctions) polygon(boundary, 0);
  for (const j of net.smart_junctions) {
    reserve(j.x, j.y, 23);
    for (const head of j.heads ?? []) reserve(head.x, head.y, 12);
  }
  for (const street of net.streets) {
    const pad = curb(totalLanes(street));
    const p = street.p;
    for (let i = 2; i < p.length; i += 2) {
      const x = p[i - 2]!,
        y = p[i - 1]!,
        u = p[i]!,
        v = p[i + 1]!;
      const dx = u - x,
        dy = v - y;
      const d2 = dx * dx + dy * dy || 1;
      insert(Math.min(x, u) - pad, Math.min(y, v) - pad, Math.max(x, u) + pad, Math.max(y, v) + pad, (px, py, r) => {
        const t = Math.max(0, Math.min(1, ((px - x) * dx + (py - y) * dy) / d2));
        return (px - x - dx * t) ** 2 + (py - y - dy * t) ** 2 < (r + pad) ** 2;
      });
    }
  }
  return (x: number, y: number, r: number) => {
    const nearby = grid.get(key(cell(x), cell(y)));
    if (nearby) for (const test of nearby) if (test(x, y, r)) return false;
    reserve(x, y, r + 0.4);
    return true;
  };
}

type Tree = { x: number; y: number; radius: number; crown: number; trunk: number; colour: number; angle: number };
const olives = [0x88a864, 0x739e68, 0x9cb96c, 0x80ab7c, 0xa6bd70];

function plant(net: CityNetwork, rows: (number | null)[][]) {
  const free = clearances(net, rows);
  const shade: Tree[] = [],
    cypress: Tree[] = [],
    palms: Tree[] = [];
  let seed = 703;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function add(x: number, y: number, row: Tree[], radius: number) {
    if (!free(x, y, radius)) return;
    const palm = row === palms,
      narrow = row === cypress;
    row.push({
      x,
      y,
      radius,
      angle: random() * 2 * Math.PI,
      trunk: palm ? 5.8 + random() * 2 : narrow ? 3.7 : radius * 1.48,
      crown: narrow ? 3.1 + random() * 0.9 : radius * (palm ? 0.68 : 0.92),
      colour: palm ? 0x669956 : narrow ? 0x477e62 : olives[Math.floor(random() * olives.length)]!,
    });
  }
  for (const street of net.streets) {
    if (/motorway|trunk|_link|service/.test(street.k)) continue;
    const avenue = /primary|secondary|tertiary/.test(street.k) || /^avenue|^boulevard/i.test(street.n);
    const spacing = avenue ? 18 : 43;
    const row = avenue && random() < 0.3 ? palms : random() < 0.18 ? cypress : shade;
    const verge = curb(totalLanes(street)) + (avenue ? 4.6 : 3.6);
    let next = 4 + random() * spacing;
    const p = street.p;
    for (let i = 2; i < p.length; i += 2) {
      const x = p[i - 2]!,
        y = p[i - 1]!,
        dx = p[i]! - x,
        dy = p[i + 1]! - y;
      const length = Math.hypot(dx, dy);
      for (; next < length; next += spacing) {
        for (const side of [-1, 1]) {
          if (random() > (avenue ? 0.87 : 0.26)) continue;
          const tx = x + (dx * next + side * dy * verge) / length;
          const ty = y + (dy * next - side * dx * verge) / length;
          add(tx, ty, row, (row === cypress ? 0.88 : avenue ? 2.25 : 1.5) + random() * 0.62);
          if (random() > 0.08) continue;
          const offset = (side * (15 + random() * 18)) / length;
          for (let j = 0; j < 6; j++) {
            add(
              tx + dy * offset + random() * 21 - 10,
              ty - dx * offset + random() * 21 - 10,
              shade,
              2.2 + random() * 1.3,
            );
          }
        }
      }
      next -= length;
    }
  }
  return { shade, cypress, palms };
}

function fronds() {
  const points: number[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i * 2 * Math.PI) / 9;
    const x = Math.sin(a),
      z = Math.cos(a),
      h = i % 2 === 0 ? 0.58 : 0.31;
    const left = [0.53 * x - 0.22 * z, h, 0.53 * z + 0.22 * x];
    const right = [0.53 * x + 0.22 * z, h, 0.53 * z - 0.22 * x];
    points.push(0, 0, 0, ...left, ...right, ...right, ...left, x, h - 0.7, z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Five static instanced batches regardless of the number of trees. */
export function createTrees(field: HeightField, net: CityNetwork, rows: (number | null)[][]): THREE.Group {
  const group = new THREE.Group();
  group.name = "Illustrative trees";
  const { shade, cypress, palms } = plant(net, rows);
  const total = shade.length + cypress.length + palms.length;
  const trunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.12, 0.21, 1, 5, 1, true),
    new THREE.MeshLambertMaterial({ color: 0x886c52 }),
    total,
  );
  const shadow = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 9),
    new THREE.MeshBasicMaterial({ color: 0x465530, opacity: 0.16, transparent: true, depthWrite: false }),
    total,
  );
  group.add(trunks, shadow);
  const m = new THREE.Matrix4();
  const colour = new THREE.Color();
  const size = new THREE.Vector3();
  let index = 0;
  function crowns(trees: Tree[], shape: THREE.BufferGeometry) {
    const leaves = new THREE.InstancedMesh(
      shape,
      new THREE.MeshLambertMaterial({ flatShading: true, side: trees === palms ? THREE.DoubleSide : THREE.FrontSide }),
      trees.length,
    );
    group.add(leaves);
    trees.forEach(({ x, y, radius: r, trunk, crown, angle, colour: tint }, i) => {
      const base = field.at(x, y);
      trunks.setMatrixAt(index, m.makeScale(1, trunk + 0.6, 1).setPosition(x, base + trunk / 2 - 0.3, -y));
      leaves.setMatrixAt(
        i,
        m
          .makeRotationY(angle)
          .scale(size.set(r, crown, r))
          .setPosition(x, base + trunk, -y),
      );
      leaves.setColorAt(i, colour.setHex(tint));
      // Incline a small, translucent shadow to follow the hillside, displaced to the southeast.
      const tx = x + r * 0.54,
        ty = y - r * 0.5;
      const floor = field.at(tx, ty);
      const riseX = field.at(tx + r, ty) - floor,
        riseY = field.at(tx, ty + r) - floor;
      shadow.setMatrixAt(index++, m.set(r, 0, 0, tx, riseX, riseY, 1, floor + 0.09, 0, -r, 0, -ty, 0, 0, 0, 1));
    });
  }
  crowns(shade, new THREE.IcosahedronGeometry(1, 0));
  crowns(cypress, new THREE.DodecahedronGeometry(1, 0));
  crowns(palms, fronds());
  return group;
}
