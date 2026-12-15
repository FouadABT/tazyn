/**
 * Illustrative scenery only. Taza's road extract doesn't include building footprints.
 * Place lots once in SUMO metres so panning, tilting and vehicle frames never move them.
 * These shapes have no connection to the simulator, detectors or route planning.
 */
import { type Proj, sx, sy } from "./cars";
import type { CityNetwork } from "./city";
import { pitch } from "./mapCamera";
import { totalLanes } from "./roads";

// In oblique view, each vertical metre shifts the projected roof north on the ground.
const rise = Math.tan(pitch);
const crownStretch = 1.02 / Math.cos(pitch);

type BlockNetwork = Pick<CityNetwork, "streets" | "junctions">;
type Lot = {
  x: number;
  y: number;
  /** Unit vector along the facade. */
  u: number;
  v: number;
  w: number;
  d: number;
  height: number;
  variant: number;
  kind: "house" | "garden" | "tree";
};
type Barrier = { x: number; y: number; dx: number; dy: number; len2: number; r: number };

/** Circle against capsules. Include each possible blocker in the centre's cell, even across tile boundaries. */
function clearance() {
  const cells = new Map<number, Barrier[]>();
  const key = (x: number, y: number) => x * 65536 + y;
  const cell = (n: number) => Math.floor(n / 40);
  const reserve = (x: number, y: number, r: number, dx = 0, dy = 0) => {
    const item = { x, y, r, dx, dy, len2: dx * dx + dy * dy };
    const pad = r + 14; // maximum lot half diagonal
    const right = cell(Math.max(x, x + dx) + pad);
    const top = cell(Math.max(y, y + dy) + pad);
    for (let i = cell(Math.min(x, x + dx) - pad); i <= right; i++) {
      for (let j = cell(Math.min(y, y + dy) - pad); j <= top; j++) {
        const id = key(i, j);
        const bucket = cells.get(id);
        if (bucket) bucket.push(item);
        else cells.set(id, [item]);
      }
    }
  };
  const fits = (x: number, y: number, r: number) => {
    const nearby = cells.get(key(cell(x), cell(y)));
    if (!nearby) return true;
    for (const b of nearby) {
      const dx = x - b.x;
      const dy = y - b.y;
      const t = b.len2 ? Math.max(0, Math.min(1, (dx * b.dx + dy * b.dy) / b.len2)) : 0;
      if ((dx - b.dx * t) ** 2 + (dy - b.dy * t) ** 2 < (b.r + r) ** 2) return false;
    }
    return true;
  };
  return { reserve, fits };
}

export function layoutCityBlocks(net: BlockNetwork): Lot[] {
  const roads = clearance();
  const neighbours = clearance();
  const lots: Lot[] = [];
  // A local generator also avoids consuming randomness from any user of the map.
  let seed = 2026;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const fronts = net.streets.map((s) => {
    const curb = 1.6 * totalLanes(s) + 1.6;
    const spans = [];
    let length = 0;
    for (let i = 0; i + 3 < s.p.length; i += 2) {
      const x = s.p[i]!;
      const y = s.p[i + 1]!;
      const dx = s.p[i + 2]! - x;
      const dy = s.p[i + 3]! - y;
      const len = Math.hypot(dx, dy);
      if (len < 0.01) continue;
      roads.reserve(x, y, curb, dx, dy);
      spans.push({ x, y, u: dx / len, v: dy / len, start: length, end: length + len });
      length += len;
    }
    return { spans, length, curb, rural: /motorway|trunk|_link/.test(s.k) };
  });
  for (const q of net.junctions) {
    if (q.length < 6) continue;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < q.length; i += 2) {
      cx += q[i]!;
      cy += q[i + 1]!;
    }
    cx /= q.length / 2;
    cy /= q.length / 2;
    let radius = 0;
    for (let i = 0; i < q.length; i += 2) radius = Math.max(radius, Math.hypot(q[i]! - cx, q[i + 1]! - cy));
    roads.reserve(cx, cy, radius + 1.6);
  }

  // Frontage first, then back lots where blocks are deep enough, then street trees.
  for (const row of [0, 1, 2]) {
    const tree = row === 2;
    for (const { spans, length, curb, rural } of fronts) {
      if (length < 9 || rural) continue;
      for (const side of [-1, 1]) {
        const count = Math.max(1, Math.round(length / (tree ? 10 : 17 + random() * 5)));
        const spacing = Math.min(24, length / count);
        let i = 0;
        for (let n = 0; n < count; n++) {
          const t = (n + 0.5) * spacing;
          while (spans[i]!.end < t) i++;
          const { x: ax, y: ay, u, v, start } = spans[i]!;
          const w = tree ? 1.35 + random() * 1.25 : spacing * (0.3 + random() * 0.095);
          const d = tree ? w : spacing * (0.25 + random() * 0.065);
          const r = tree ? w : Math.hypot(w, d);
          let height = tree ? w * 1.2 : 4 + Math.floor(random() * 4) * 2.2;
          // Set south-side lots back, and allow low roofs at bends and intersections.
          const crown = tree ? w * crownStretch : r;
          const setback = tree ? random() * 2 : 1.8 + 20 * row;
          const offset = curb + crown + setback + Math.max(0, -u * side) * height * rise;
          const x = ax + u * (t - start) - v * offset * side;
          const y = ay + v * (t - start) + u * offset * side;
          if (!roads.fits(x, y, r) || !neighbours.fits(x, y, r)) continue;
          if (!roads.fits(x, y + rise * height, crown)) {
            height *= 0.55;
            if (!roads.fits(x, y + rise * height, crown)) continue;
          }
          const variant = Math.floor(random() * 24);
          if (tree && variant % 3 === 0) continue;
          const kind = tree ? "tree" : variant < (row ? 7 : 3) ? "garden" : "house";
          lots.push({ x, y, u, v, w, d, height, variant, kind });
          neighbours.reserve(x, y, r);
        }
      }
    }
  }
  return lots.sort((a, b) => b.y - a.y);
}

const roofs = ["#fcfbf6", "#f7f5ee", "#fffef9", "#eeeae1", "#f4f5f1", "#faf7f1", "#f4ece1", "#f5f2ed"];
const greens = ["#8ebf97", "#99c798", "#80b599", "#98be89", "#aacb94"];

function tree(g: CanvasRenderingContext2D, x: number, y: number, r: number, lift: number, variant: number) {
  const crown = y - lift;
  const dot = (cx: number, cy: number, w: number, h: number, colour: string) => {
    g.fillStyle = colour;
    g.beginPath();
    g.ellipse(cx, cy, w, h, 0, 0, Math.PI * 2);
    g.fill();
  };
  if (r >= 3) {
    dot(x + 0.55 * r, y + 0.22 * r, r, r * 0.67, "rgba(52,92,70,.14)");
    if (lift) {
      g.fillStyle = "#9e9281";
      g.fillRect(x - r * 0.095, crown, r * 0.19, lift);
    }
    dot(x, crown + 0.16 * r, r, r * 0.86, "#689e81");
  }
  dot(x - r * 0.06, crown, r, r * 0.86, greens[variant % greens.length]!);
  if (r > 4) dot(x - 0.3 * r, crown - 0.28 * r, 0.64 * r, 0.63 * r, "rgba(231,248,188,.33)");
}

function paintLot(g: CanvasRenderingContext2D, p: Proj, lot: Lot) {
  const { u, v, w, d, height, variant, kind } = lot;
  const x = sx(p, lot.x);
  const y = sy(p, lot.y);
  const s = p.scale;
  if (kind === "tree") {
    if (s > 0.66) tree(g, x, y, w * s, height * p.lift, variant);
    return;
  }
  const ax = u * s;
  const ay = -v * s * p.k;
  const bx = -v * s;
  const by = -u * s * p.k;
  if (kind === "garden") {
    g.save();
    g.transform(ax, ay, bx, by, x, y);
    g.fillStyle = variant % 2 ? "#cce3be" : "#c5e1c9";
    g.beginPath();
    g.roundRect(-w, -d, w * 2, d * 2, 2);
    g.fill();
    if (s > 1.6) {
      g.fillStyle = "#e4ead6";
      g.fillRect(-w, -0.54, 2 * w, 1.08);
      g.fillRect(-0.54, -d, 1.08, 2 * d);
    }
    g.restore();
    if (s > 0.66) {
      for (let j = 0; j < 4; j++) {
        const a = ((j % 2) - 0.5) * w;
        const b = (Math.floor(j / 2) - 0.5) * d;
        const size = (0.27 + 0.055 * ((variant + j) % 3)) * w * s;
        tree(g, x + ax * a + bx * b, y + ay * a + by * b, size, p.lift * Math.min(3, height), variant + j);
      }
    }
    return;
  }
  const h = p.lift * height;
  const xs = [x - ax * w - bx * d, x + ax * w - bx * d, x + ax * w + bx * d, x - ax * w + bx * d];
  const ys = [y - ay * w - by * d, y + ay * w - by * d, y + ay * w + by * d, y - ay * w + by * d];
  g.save();
  g.transform(ax, ay, bx, by, x + height * s * 0.48, y + height * s * 0.18);
  g.fillStyle = "rgba(77,99,99,.12)";
  g.fillRect(-w - 0.4, -d - 0.4, w * 2 + 0.8, d * 2 + 0.8);
  g.restore();
  if (h > 0) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const left = xs[i]!;
      const right = xs[j]!;
      const y0 = ys[i]!;
      const y1 = ys[j]!;
      if (right <= left) continue;
      g.fillStyle = y1 < y0 ? "#b4c1c3" : "#ced5d3";
      g.beginPath();
      g.moveTo(left, y0);
      g.lineTo(right, y1);
      g.lineTo(right, y1 - h - 0.5);
      g.lineTo(left, y0 - h - 0.5);
      g.closePath();
      g.fill();
      if (h > 16 && right - left > 20) {
        const floors = Math.max(1, Math.round(height / 3));
        const windows = Math.max(2, Math.round((right - left) / (s * 3)));
        g.save();
        g.transform((right - left) / windows, (y1 - y0) / windows, 0, h / floors, left, y0 - h);
        g.fillStyle = "rgba(71,94,104,.23)";
        for (let a = 0; a < floors; a++) {
          for (let b = 0; b < windows; b++) g.fillRect(b + 0.32, a + 0.28, 0.37, 0.42);
        }
        g.restore();
      }
    }
  }
  g.save();
  g.transform(ax, ay, bx, by, x, y - h);
  g.fillStyle = roofs[variant % roofs.length]!;
  g.fillRect(-w, -d, 2 * w, 2 * d);
  if (s > 0.85) {
    g.lineWidth = Math.max(0.17, 0.85 / s);
    g.strokeStyle = "rgba(126,147,147,.45)";
    g.strokeRect(-w, -d, 2 * w, 2 * d);
    if (s > 1.6) {
      g.strokeStyle = "rgba(165,165,151,.35)";
      g.strokeRect(-w + 0.7, -d + 0.7, 2 * w - 1.4, 2 * d - 1.4);
      if (variant % 4) {
        g.fillStyle = "#d2d7d3";
        g.fillRect(-w * 0.68, -d * 0.56, w * 0.68, d * 0.72);
        g.fillStyle = "#fefdf7";
        g.fillRect(-w * 0.72, -d * 0.65, w * 0.6, d * 0.63);
      }
    }
  }
  g.restore();
}

// A network is immutable for the session. Reuse the geometry on component remounts.
const scenes = new WeakMap<BlockNetwork, Lot[]>();

export function createCityBlocks(net: BlockNetwork) {
  const lots = scenes.get(net) ?? layoutCityBlocks(net);
  scenes.set(net, lots);
  return (g: CanvasRenderingContext2D, p: Proj, width: number, height: number, margin: number) => {
    if (p.scale < 0.15) return;
    const west = (-margin - p.ox) / p.scale - 22;
    const east = (width + margin - p.ox) / p.scale + 22;
    const north = (p.oy + margin) / (p.scale * p.k) + 22;
    const south = (p.oy - height - margin) / (p.scale * p.k) - 22 - 11 * rise;
    g.save();
    for (const lot of lots) {
      if (lot.y < south) break;
      if (lot.y > north || lot.x < west || lot.x > east) continue;
      if (p.scale <= 0.58) {
        if (lot.kind === "tree" || p.scale * lot.w < 1) continue;
        g.fillStyle = lot.kind === "garden" ? "#c4dfc1" : "#d9deda";
        const w = p.scale * lot.w;
        const d = p.scale * lot.d * p.k;
        g.fillRect(sx(p, lot.x) - w, sy(p, lot.y) - d, 2 * w, 2 * d);
      } else paintLot(g, p, lot);
    }
    g.restore();
  };
}
