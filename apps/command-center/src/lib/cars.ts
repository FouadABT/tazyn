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

const PAINT = ["#e5e7eb", "#f8fafc", "#9ca3af", "#4b5563", "#1f2937", "#b91c1c", "#1d4ed8", "#d6c3a1", "#0f766e"];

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

/**
 * Draw one vehicle centred on world (x, y), heading `deg` (SUMO: 0 = north, clockwise), as extruded boxes.
 * `tint` overrides the body colour (used for "colour by speed").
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
  const poly = (pts: Pt[], fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(pts[0]![0], pts[0]![1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]![0], pts[i]![1]);
    g.closePath();
    g.fill();
  };
  /** Extruded box from l0 (rear) to l1 (front), full width w, from the ground to height h. */
  const box = (l0: number, l1: number, w: number, h: number, fill: string, band?: string) => {
    const base: Pt[] = [at(l1, -w / 2, 0), at(l1, w / 2, 0), at(l0, w / 2, 0), at(l0, -w / 2, 0)];
    const top: Pt[] = base.map(([px, py]) => [px, py - h]);
    if (h > 0.5) {
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        poly([base[i]!, base[j]!, top[j]!, top[i]!], shade(fill, 0.55));
        if (band) {
          const q = (pt: Pt, f: number): Pt => [pt[0], pt[1] - h * f];
          poly([q(base[i]!, 0.45), q(base[j]!, 0.45), q(base[j]!, 0.82), q(base[i]!, 0.82)], band);
        }
      }
    }
    poly(top, fill);
  };
  // shadow on the road
  poly([at(L / 2, -W / 2, -1.5), at(L / 2, W / 2, -1.5), at(-L / 2, W / 2, -1.5), at(-L / 2, -W / 2, -1.5)], "rgba(0,0,0,0.4)");
  const glass = (l0: number, l1: number, h: number) =>
    poly([at(l1, -W * 0.36, h), at(l1, W * 0.36, h), at(l0, W * 0.36, h), at(l0, -W * 0.36, h)], "rgba(15,23,42,0.75)");
  if (kind === "k") {
    box(-L / 2, L * 0.24, W, H, tint ?? "#cbd5e1"); // cargo box
    box(L * 0.27, L / 2, W * 0.94, H * 0.72, colour); // cab
    glass(L * 0.36, L * 0.47, H * 0.72);
  } else if (kind === "b") {
    box(-L / 2, L / 2, W, H, colour, tint ? undefined : "rgba(30,64,175,0.85)");
    poly([at(L * 0.44, -W * 0.3, H), at(L * 0.44, W * 0.3, H), at(-L * 0.44, W * 0.3, H), at(-L * 0.44, -W * 0.3, H)], shade(colour, 0.85));
  } else if (kind === "v") {
    box(-L / 2, L / 2, W, H, colour);
    glass(L * 0.3, L * 0.44, H);
  } else if (kind === "m") {
    box(-L / 2, L / 2, W, H * 0.55, colour);
    box(-L * 0.12, L * 0.12, W * 0.9, H, tint ?? "#f59e0b"); // rider
  } else {
    box(-L / 2, L / 2, W, H, colour);
    glass(-L * 0.3, L * 0.18, H);
    if (kind === "t") box(-L * 0.05, L * 0.05, W * 0.45, H * 1.2, "#facc15"); // roof light
  }
  if (braking && kind !== "m") {
    const r = Math.max(1, W * 0.14);
    g.fillStyle = "#ff2d2d";
    for (const side of [-1, 1]) {
      const [bx, by] = at(-L / 2, side * W * 0.32, H * 0.5);
      g.beginPath();
      g.arc(bx, by, r, 0, Math.PI * 2);
      g.fill();
    }
  }
}
