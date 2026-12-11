/**
 * 2.5D map rendering: an oblique camera (map squashed vertically by cos(tilt), objects raised by sin(tilt))
 * and simple extruded car bodies. Pure geometry helpers are exported for tests.
 */

export interface Proj {
  scale: number; // pixels per metre
  ox: number; // screen x of world x = 0
  oy: number; // screen y of world y = 0
  k: number; // vertical squash = cos(tilt)
  lift: number; // pixels of screen-up per metre of height = scale * sin(tilt)
}

export const sx = (p: Proj, x: number): number => p.ox + x * p.scale;
export const sy = (p: Proj, y: number): number => p.oy - y * p.scale * p.k;

/** World coordinates of a screen point (inverse of sx/sy on the ground plane). */
export function toWorld(p: Proj, px: number, py: number): [number, number] {
  return [(px - p.ox) / p.scale, (p.oy - py) / (p.scale * p.k)];
}

/** id, x, y, km/h, heading, type code (c car, t taxi, m motorcycle, v van, k truck, b bus), parking index or -1 */
export type Vehicle = [string, number, number, number, number, string, number];

/** Shortest-path interpolation between two headings in degrees. */
export function lerpAngle(a: number, b: number, t: number): number {
  const d = ((((b - a) % 360) + 540) % 360) - 180;
  return (a + d * t + 360) % 360;
}

/** Positions at fraction t (0..1) between the previous and current frame; new vehicles appear in place. */
export function interpolate(prev: Map<string, Vehicle>, curr: Vehicle[], t: number): Vehicle[] {
  return curr.map((v) => {
    const p = prev.get(v[0]);
    if (!p || Math.hypot(v[1] - p[1], v[2] - p[2]) > 120) return v; // unseen or teleported: no sliding
    return [v[0], p[1] + (v[1] - p[1]) * t, p[2] + (v[2] - p[2]) * t, v[3], lerpAngle(p[4], v[4], t), v[5], v[6]];
  });
}

// Typical fleet colours: mostly white, silver and grey, some dark and a few saturated ones.
const PAINT = ["#eef1f5", "#f8fafc", "#c9ced6", "#9aa3af", "#6b7482", "#566173", "#3d4a5e", "#a3262b", "#22498f", "#cdbb99", "#1f6f68", "#7c2d3a"];

/** Stable "paint" colour per vehicle id. */
export function paint(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return PAINT[Math.abs(h) % PAINT.length]!;
}

export function speedColour(kmh: number): string {
  if (kmh < 5) return "#ef4444";
  if (kmh < 25) return "#f59e0b";
  return "#22c55e";
}

const RIDER = ["#f59e0b", "#2563eb", "#dc2626", "#e5e7eb", "#16a34a"];

function paintOf(id: string, palette: string[]): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return palette[Math.abs(h) % palette.length]!;
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (s: number) => Math.max(0, Math.min(255, Math.round(((n >> s) & 255) * f)));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}

type Pt = [number, number];

/** Real dimensions in metres [length, width, height] and how each type is drawn. */
export const VEHICLE_KINDS: Record<string, { label: string; dims: [number, number, number]; body?: string }> = {
  c: { label: "Car", dims: [4.5, 1.8, 1.5] },
  t: { label: "Taxi", dims: [4.3, 1.75, 1.5], body: "#f1e9c9" },
  m: { label: "Motorcycle", dims: [2.1, 0.8, 1.3], body: "#111827" },
  v: { label: "Van", dims: [5.8, 2.0, 2.4], body: "#f1f5f9" },
  k: { label: "Truck", dims: [9.5, 2.5, 3.4] },
  b: { label: "Bus", dims: [12, 2.5, 3.2], body: "#e2e8f0" },
};

type P3 = [number, number, number]; // along the vehicle (px), to its right (px), up (px)

const GLASS = "#22344a";
const GLASS_LIT = "#3d5a78";

/**
 * Draw one vehicle centred on world (x, y), heading `deg` (SUMO: 0 = north, clockwise).
 * Street level: a small solid model (body, glass cabin, wheels, lights, soft shadow, headlight glow) built from
 * convex solids with back-face culling, so it reads correctly from every heading in the flat and tilted views.
 * Zoomed out: a clean capsule. `tint` overrides the body colour (used for "colour by speed").
 */
export function drawVehicle(
  g: CanvasRenderingContext2D,
  p: Proj,
  x: number,
  y: number,
  deg: number,
  kind: string,
  id: string,
  braking: boolean,
  tint?: string,
): void {
  const spec = VEHICLE_KINDS[kind] ?? VEHICLE_KINDS.c!;
  // Exaggerated so a car stays ~8 px long when zoomed out; the same factor for every type keeps proportions.
  const ex = Math.max(1, 8 / (4.5 * p.scale));
  const L = spec.dims[0] * ex * p.scale;
  const W = spec.dims[1] * ex * p.scale;
  const H = spec.dims[2] * ex * p.lift;
  const colour = tint ?? spec.body ?? paint(id);
  const a = (deg * Math.PI) / 180;
  const fx = Math.sin(a);
  const fy = -Math.cos(a) * p.k; // screen direction of travel
  const rx = Math.cos(a);
  const ry = Math.sin(a) * p.k; // screen direction to the vehicle's right
  const cx = sx(p, x);
  const cy = sy(p, y);
  const at = (l: number, w: number, up: number): Pt => [cx + fx * l + rx * w, cy + fy * l + ry * w - up];

  // ---- zoomed out: capsule with a dark outline, red when braking -------------------------------------------
  if (4.5 * ex * p.scale < 11) {
    const r = Math.max(1.6, W / 2);
    const [x0, y0] = at(-L / 2 + r, 0, 0);
    const [x1, y1] = at(L / 2 - r, 0, 0);
    g.lineCap = "round";
    g.strokeStyle = "rgba(2,6,23,0.85)";
    g.lineWidth = 2 * r + 1.6;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    g.strokeStyle = colour;
    g.lineWidth = 2 * r;
    g.stroke();
    if (braking) {
      g.fillStyle = "#ff3b3b";
      g.beginPath();
      g.arc(x0, y0, r * 0.8, 0, Math.PI * 2);
      g.fill();
    }
    return;
  }

  const fill = (pts: Pt[], style: string) => {
    g.fillStyle = style;
    g.beginPath();
    g.moveTo(pts[0]![0], pts[0]![1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]![0], pts[i]![1]);
    g.closePath();
    g.fill();
  };
  const area = (pts: Pt[]) => {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i]!;
      const [bx, by] = pts[(i + 1) % pts.length]!;
      s += ax * by - bx * ay;
    }
    return s;
  };
  /**
   * Convex solid between a base outline and a top outline (same number of points, same order).
   * Side faces turned away from the camera are skipped; visible ones are shaded by where they face.
   * `side(i)` may return a colour for one side face (glass, grille); `band` paints a window strip.
   */
  const solid = (
    base: P3[],
    top: P3[],
    topFill: string,
    sideFill: string,
    opt: { side?: (i: number) => string | undefined; band?: [number, number, string] } = {},
  ) => {
    const b = base.map(([l, w, z]) => at(l, w, z));
    const tp = top.map(([l, w, z]) => at(l, w, z));
    const sign = Math.sign(area(tp)) || 1;
    const n = b.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const quad: Pt[] = [b[i]!, b[j]!, tp[j]!, tp[i]!];
      const A = area(quad);
      if (A * sign <= 0.01) continue; // facing away (or edge-on)
      const special = opt.side?.(i);
      // light from the upper left of the screen: faces looking left are brighter
      const nx = b[j]![1] - b[i]![1];
      const len = Math.hypot(b[j]![0] - b[i]![0], nx) || 1;
      const lit = 0.66 - 0.16 * ((nx / len) * sign);
      fill(quad, special ?? shade(sideFill, lit));
      if (opt.band && !special) {
        const [f0, f1, c] = opt.band;
        const mix = (u: Pt, v: Pt, f: number): Pt => [u[0] + (v[0] - u[0]) * f, u[1] + (v[1] - u[1]) * f];
        fill([mix(b[i]!, tp[i]!, f0), mix(b[j]!, tp[j]!, f0), mix(b[j]!, tp[j]!, f1), mix(b[i]!, tp[i]!, f1)], c);
      }
    }
    fill(tp, topFill);
  };
  /** Outline of a rounded box footprint from l0 (rear) to l1 (front), width w, at height z. */
  const outline = (l0: number, l1: number, w: number, z: number, cf = 0.1, cr = 0.07): P3[] => {
    const c1 = (l1 - l0) * cf;
    const c0 = (l1 - l0) * cr;
    const cw = w * 0.2;
    return [
      [l1 - c1, -w / 2, z],
      [l1, -w / 2 + cw, z],
      [l1, w / 2 - cw, z],
      [l1 - c1, w / 2, z],
      [l0 + c0, w / 2, z],
      [l0, w / 2 - cw, z],
      [l0, -w / 2 + cw, z],
      [l0 + c0, -w / 2, z],
    ];
  };
  const rect = (l0: number, l1: number, w: number, z: number): P3[] => [
    [l1, -w / 2, z],
    [l1, w / 2, z],
    [l0, w / 2, z],
    [l0, -w / 2, z],
  ];
  const tilted = H > 1;
  const wheelR = 0.33 * ex; // metres
  const wheels = (ls: number[], w: number) => {
    if (!tilted) return;
    const side = ry > 0 ? 1 : -1; // the long side turned towards the camera
    if (Math.abs(ry) < 0.12 * p.k) return;
    const rg = wheelR * p.scale;
    const rh = wheelR * p.lift;
    for (const l0 of ls) {
      const tyre: Pt[] = [];
      const hub: Pt[] = [];
      for (let s = 0; s < 10; s++) {
        const th = (s / 10) * Math.PI * 2;
        tyre.push(at(l0 + rg * Math.cos(th), (side * w) / 2, rh + rh * Math.sin(th)));
        hub.push(at(l0 + rg * 0.5 * Math.cos(th), (side * w) / 2, rh + rh * 0.5 * Math.sin(th)));
      }
      fill(tyre, "#0b0f17");
      fill(hub, "#8b95a5");
    }
  };
  const lamp = (l: number, w: number, z: number, r: number, c: string, glow?: string) => {
    for (const s of [-1, 1]) {
      const [lx, ly] = at(l, s * w, z);
      if (glow) {
        g.fillStyle = glow;
        g.beginPath();
        g.arc(lx, ly, r * 2.6, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = c;
      g.beginPath();
      g.arc(lx, ly, r, 0, Math.PI * 2);
      g.fill();
    }
  };
  /** Head and tail lights. In the tilted view a light is drawn only when its end faces the camera. */
  const lights = (wl: number, z: number, top: number) => {
    const r = Math.max(1, W * 0.1);
    const zl = tilted ? z : top;
    const inset = tilted ? 0 : L * 0.03;
    if (!tilted || fy > 0.05) lamp(L / 2 - inset, wl, zl, r, "#fff7d6", "rgba(255,244,200,0.22)");
    if (!tilted || fy < -0.05) {
      lamp(-L / 2 + inset, wl, zl, r, braking ? "#ff3030" : "#a11d1d", braking ? "rgba(255,48,48,0.4)" : undefined);
    }
  };

  // ---- on the road: headlight glow and a soft shadow ------------------------------------------------------
  if (kind !== "m") {
    const beam = 4.5 * ex * p.scale; // a short pool of light, the same length for every vehicle
    fill([at(L / 2, -W * 0.32, 0), at(L / 2, W * 0.32, 0), at(L / 2 + beam, W * 0.7, 0), at(L / 2 + beam, -W * 0.7, 0)], "rgba(255,244,200,0.06)");
  }
  const sh = Math.max(1.5, W * 0.12);
  fill(outline(-L / 2, L / 2, W * 1.06, 0).map(([l, w]) => { const q = at(l, w, 0); return [q[0] + sh, q[1] + sh] as Pt; }), "rgba(0,0,0,0.38)");

  const roofTint = shade(colour, 1.08);
  if (kind === "k") {
    // truck: dark chassis, light cargo box, coloured cab with a glass cabin
    solid(rect(-L / 2, L / 2, W * 0.9, 0), rect(-L / 2, L / 2, W * 0.9, H * 0.26), "#111827", "#1f2937");
    wheels([-L * 0.36, -L * 0.24, L * 0.36], W * 0.92);
    const cargo = tint ?? "#d5dae2";
    solid(rect(-L / 2, L * 0.2, W, H * 0.26), rect(-L / 2, L * 0.2, W, H), shade(cargo, 1.05), cargo);
    solid(outline(L * 0.24, L / 2, W * 0.96, H * 0.14, 0.2, 0.02), outline(L * 0.24, L / 2, W * 0.96, H * 0.52, 0.2, 0.02), colour, colour);
    solid(outline(L * 0.25, L * 0.48, W * 0.92, H * 0.52, 0.2, 0.02), outline(L * 0.26, L * 0.44, W * 0.84, H * 0.8, 0.1, 0.02), roofTint, GLASS, { side: (i) => (i === 1 ? GLASS_LIT : undefined) });
    lights(W * 0.34, H * 0.3, H * 0.52);
  } else if (kind === "b") {
    // bus: long body with a window band, lighter roof with two units
    solid(outline(-L / 2, L / 2, W, H * 0.1, 0.03, 0.03), outline(-L / 2, L / 2, W, H, 0.03, 0.03), roofTint, colour, {
      band: [0.46, 0.84, tint ? "rgba(15,23,42,0.55)" : GLASS],
    });
    wheels([-L * 0.3, L * 0.32], W);
    if (!tint) {
      solid(rect(-L * 0.36, -L * 0.16, W * 0.6, H), rect(-L * 0.36, -L * 0.16, W * 0.6, H * 1.06), "#b6bfcc", "#94a3b8");
      solid(rect(L * 0.08, L * 0.28, W * 0.6, H), rect(L * 0.08, L * 0.28, W * 0.6, H * 1.06), "#b6bfcc", "#94a3b8");
    }
    // windscreen and rear window wrap onto the roof edge, so the bus also reads from straight above
    fill([at(L * 0.47, -W * 0.4, H), at(L * 0.47, W * 0.4, H), at(L * 0.42, W * 0.42, H), at(L * 0.42, -W * 0.42, H)], GLASS_LIT);
    fill([at(-L * 0.45, -W * 0.4, H), at(-L * 0.45, W * 0.4, H), at(-L * 0.48, W * 0.38, H), at(-L * 0.48, -W * 0.38, H)], GLASS);
    lights(W * 0.36, H * 0.25, H);
  } else if (kind === "m") {
    // motorcycle: slim body, rider and helmet
    solid(outline(-L / 2, L / 2, W * 0.5, H * 0.12, 0.25, 0.2), outline(-L * 0.42, L * 0.42, W * 0.45, H * 0.5, 0.25, 0.2), "#1f2937", "#111827");
    solid(rect(-L * 0.18, L * 0.1, W * 0.85, H * 0.5), rect(-L * 0.14, L * 0.08, W * 0.75, H * 0.92), tint ?? paintOf(id, RIDER), tint ?? paintOf(id, RIDER));
    const [hx, hy] = at(L * 0.02, 0, tilted ? H : 0);
    g.fillStyle = "#e5e7eb";
    g.beginPath();
    g.arc(hx, hy, Math.max(1.2, W * 0.34), 0, Math.PI * 2);
    g.fill();
    if (braking) lamp(-L / 2, 0, tilted ? H * 0.4 : 0, Math.max(1, W * 0.2), "#ff3030");
  } else if (kind === "v") {
    // van: body, tall cargo section, short glass cabin
    solid(outline(-L / 2, L / 2, W, H * 0.1, 0.08, 0.03), outline(-L / 2, L / 2, W, H * 0.5, 0.08, 0.03), colour, colour);
    wheels([-L * 0.3, L * 0.3], W);
    solid(rect(-L / 2, L * 0.16, W * 0.98, H * 0.5), rect(-L * 0.49, L * 0.15, W * 0.94, H), roofTint, colour);
    solid(outline(L * 0.16, L * 0.4, W * 0.94, H * 0.5, 0.3, 0.01), outline(L * 0.15, L * 0.27, W * 0.86, H * 0.96, 0.1, 0.01), roofTint, GLASS, { side: (i) => (i === 1 ? GLASS_LIT : undefined) });
    lights(W * 0.36, H * 0.32, H * 0.5);
  } else {
    // car / taxi: body, glass cabin tapering to the roof
    const belt = H * 0.58;
    solid(outline(-L / 2, L / 2, W, H * 0.13), outline(-L / 2, L / 2, W, belt), colour, colour);
    wheels([-L * 0.3, L * 0.3], W);
    solid(outline(-L * 0.36, L * 0.2, W * 0.9, belt, 0.02, 0.02), outline(-L * 0.24, L * 0.06, W * 0.74, H, 0.04, 0.04), roofTint, GLASS, {
      side: (i) => (i === 1 ? GLASS_LIT : undefined), // windscreen catches the light
    });
    if (kind === "t") solid(rect(-L * 0.12, -L * 0.04, W * 0.42, H), rect(-L * 0.12, -L * 0.04, W * 0.42, H * 1.14), "#fde047", "#eab308"); // roof sign
    lights(W * 0.34, H * 0.38, belt);
  }
}
