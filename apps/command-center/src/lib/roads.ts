import type { Street } from "./city";

export type MapMode = "class" | "lanes" | "speed";

export const MODE_LABEL: Record<MapMode, string> = {
  class: "Road type",
  lanes: "Lanes & capacity",
  speed: "Speed limit",
};

const CLASS_STYLE: Record<string, [string, number]> = {
  motorway: ["#f59e0b", 3],
  trunk: ["#f59e0b", 3],
  primary: ["#f97316", 2.6],
  secondary: ["#eab308", 2.2],
  tertiary: ["#cbd5e1", 1.7],
  unclassified: ["#8b9bb4", 1.1],
  residential: ["#6b7a93", 0.9],
  living_street: ["#6b7a93", 0.8],
  service: ["#4b5870", 0.6],
};

export const LANE_BUCKETS = [
  { min: 1, max: 1, colour: "#94a3b8", label: "1 lane (one-way)" },
  { min: 2, max: 2, colour: "#38bdf8", label: "2 lanes (2 voies)" },
  { min: 3, max: 3, colour: "#a78bfa", label: "3 lanes" },
  { min: 4, max: 99, colour: "#f472b6", label: "4+ lanes (2×2 voies)" },
] as const;

export const SPEED_BUCKETS = [
  { max: 30, colour: "#22c55e", label: "≤ 30 km/h" },
  { max: 40, colour: "#84cc16", label: "40 km/h" },
  { max: 50, colour: "#eab308", label: "50 km/h" },
  { max: 60, colour: "#f97316", label: "60 km/h" },
  { max: 999, colour: "#ef4444", label: "> 60 km/h" },
] as const;

export const totalLanes = (s: Street): number => s.l[0] + s.l[1];

/** French-style description used on the map: "2×2 voies", "1+1 voies", "1 voie, sens unique". */
export function lanesText(s: Street): string {
  const [a, b] = s.l;
  if (b === 0) return `${a} ${a > 1 ? "lanes" : "lane"}, one-way (${a} voie${a > 1 ? "s" : ""}, sens unique)`;
  if (a === b) return `${a} + ${b} lanes (${a === 1 ? "2 voies" : `${a}×2 voies`})`;
  return `${a} + ${b} lanes`;
}

/** Colour, width in pixels and opacity for a street in the given mode. */
export function streetStyle(s: Street, mode: MapMode, zoom: number): { colour: string; width: number; alpha: number } {
  const z = Math.min(2.2, Math.sqrt(zoom * 2));
  if (mode === "lanes") {
    const n = totalLanes(s);
    const b = LANE_BUCKETS.find((x) => n >= x.min && n <= x.max) ?? LANE_BUCKETS[LANE_BUCKETS.length - 1]!;
    // Faded = lane count is a class default, not mapped in OpenStreetMap.
    return { colour: b.colour, width: Math.max(0.8, 0.9 * n * z), alpha: s.ls ? 1 : 0.45 };
  }
  if (mode === "speed") {
    const b = SPEED_BUCKETS.find((x) => s.v <= x.max) ?? SPEED_BUCKETS[SPEED_BUCKETS.length - 1]!;
    return { colour: b.colour, width: Math.max(0.7, 1.3 * z), alpha: s.vs ? 1 : 0.45 };
  }
  const [colour, w] = CLASS_STYLE[s.k.replace("_link", "")] ?? ["#4b5870", 0.6];
  return { colour, width: Math.max(0.5, w * z), alpha: 1 };
}

/** Squared distance from point (px, py) to segment (ax, ay)-(bx, by). */
function seg2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  const qx = ax + t * dx - px;
  const qy = ay + t * dy - py;
  return qx * qx + qy * qy;
}

export interface StreetIndex {
  streets: Street[];
  boxes: Float64Array; // [xmin, ymin, xmax, ymax] per street
}

export function indexStreets(streets: Street[]): StreetIndex {
  const boxes = new Float64Array(streets.length * 4);
  streets.forEach((s, i) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let k = 0; k < s.p.length; k += 2) {
      x0 = Math.min(x0, s.p[k]!);
      x1 = Math.max(x1, s.p[k]!);
      y0 = Math.min(y0, s.p[k + 1]!);
      y1 = Math.max(y1, s.p[k + 1]!);
    }
    boxes.set([x0, y0, x1, y1], i * 4);
  });
  return { streets, boxes };
}

/** Nearest street to world point (x, y) within `maxDist` metres, or null. */
export function nearestStreet(idx: StreetIndex, x: number, y: number, maxDist: number): Street | null {
  let best: Street | null = null;
  let bestD = maxDist * maxDist;
  for (let i = 0; i < idx.streets.length; i++) {
    const b = i * 4;
    if (x < idx.boxes[b]! - maxDist || x > idx.boxes[b + 2]! + maxDist) continue;
    if (y < idx.boxes[b + 1]! - maxDist || y > idx.boxes[b + 3]! + maxDist) continue;
    const p = idx.streets[i]!.p;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const d = seg2(x, y, p[k]!, p[k + 1]!, p[k + 2]!, p[k + 3]!);
      if (d < bestD) {
        bestD = d;
        best = idx.streets[i]!;
      }
    }
  }
  return best;
}
