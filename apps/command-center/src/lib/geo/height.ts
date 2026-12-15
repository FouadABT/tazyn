import type { CityNetwork } from "../city";

export interface HeightField {
  x0: number;
  y0: number;
  step: number;
  cols: number;
  rows: number;
  at: (x: number, y: number) => number;
}
export type Grid = Omit<HeightField, "at">;
type Metadata = Grid & { source: string; license: string; url: string; attribution: string; netOffset: number[] };
export type Span = { osm: string; kind: "bridge" | "tunnel"; layer: number; p: number[] };
export type Buildings = { source: string; buildings: (number | null)[][] };
export type Geography = {
  meta: Metadata;
  field: HeightField;
  footprints: Buildings;
  spans: Span[];
  anchor: [number, number];
};

export function createField(grid: Grid, elevation: Float32Array, smooth = true): HeightField {
  const { x0, y0, cols, rows, step } = grid;
  if (!(step > 0 && cols > 1 && rows > 1 && elevation.length === cols * rows) || !elevation.every(Number.isFinite)) {
    throw new Error("The local elevation grid is incomplete.");
  }
  // A small low-pass filter limits the influence of roofs and vegetation in the surface model.
  const values = smooth ? elevation.slice() : elevation;
  if (smooth) {
    for (let j = 1; j < rows - 1; j++)
      for (let i = 1; i < cols - 1; i++) {
        const q = j * cols + i;
        values[q] =
          (elevation[q]! * 4 + elevation[q + cols]! + elevation[q - cols]! + elevation[q + 1]! + elevation[q - 1]!) / 8;
      }
  }
  function at(x: number, y: number) {
    const east = Math.max(0, Math.min(cols - 1, (x - x0) / step)),
      north = Math.max(0, Math.min(rows - 1, (y - y0) / step));
    const i = Math.min(cols - 2, Math.floor(east)),
      j = Math.min(rows - 2, Math.floor(north));
    const u = east - i,
      v = north - j,
      q = j * cols + i;
    // Exactly the same SW–NE split as the land mesh. Bilinear sampling can leave vehicles buried on a slope.
    return (
      (1 - Math.max(u, v)) * values[q]! +
      Math.min(u, v) * values[q + cols + 1]! +
      (u >= v ? (u - v) * values[q + 1]! : (v - u) * values[q + cols]!)
    );
  }
  return { x0, y0, cols, rows, step, at };
}

async function asset(name: string) {
  const r = await fetch(import.meta.env.BASE_URL + "taza/" + name);
  if (!r.ok || r.headers.get("content-type")?.includes("text/html")) throw new Error("Missing local map file: " + name);
  return r;
}
async function read<T>(name: string): Promise<T> {
  return (await asset(name)).json();
}
let cached: Promise<Geography> | undefined;
export function loadGeography(net: CityNetwork) {
  if (net.city !== "city:taza" || Math.abs(net.bounds[2] - 13293.6) > 2 || Math.abs(net.bounds[3] - 12125.5) > 2) {
    return Promise.reject<Geography>(new Error("This road network does not match the Taza terrain."));
  }
  cached ??= Promise.all([
    read<Metadata>("terrain.json"),
    asset("terrain.bin").then((r) => r.arrayBuffer()),
    read<Buildings>("buildings.json"),
    read<{ anchor: [number, number]; spans: Span[] }>("crossings.json"),
  ])
    .then(([meta, buffer, footprints, crossings]) => {
      if (
        !footprints.buildings?.length ||
        !crossings.spans?.length ||
        meta.netOffset[0] !== -399502.8 ||
        meta.netOffset[1] !== -3782250.67
      )
        throw new Error("The Taza map files do not match the simulation.");
      return { meta, field: createField(meta, new Float32Array(buffer)), footprints, ...crossings };
    })
    .catch((error: unknown) => {
      cached = undefined;
      throw error;
    });
  return cached;
}

// Wheel contacts, paint and surfacing must use the same height above the terrain.
export const roadTop = 0.31;
export function createRoadLevels(field: HeightField, spans: Span[]) {
  const crossings = spans.map((span) => {
    const { p } = span;
    const x = p[0]!,
      y = p[1]!,
      dx = p.at(-2)! - x,
      dy = p.at(-1)! - y;
    const len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len === 0) throw new Error("Invalid Taza crossing: " + span.osm);
    const height = span.kind === "bridge" ? Math.min(5.2, len * 0.15) : -4.8;
    return { x, y, len, ex: dx / len, ey: dy / len, height, approach: Math.abs(height) * 12 };
  });
  // Estimate ramps only for travel parallel to the tagged span, leaving the crossing route at grade.
  function offset(x: number, y: number, ex: number, ey: number) {
    let closest = 9,
      value = 0;
    for (const c of crossings) {
      if (Math.abs(x - c.x) > c.len + c.approach + 9 || Math.abs(y - c.y) > c.len + c.approach + 9) continue;
      if (Math.abs(ex * c.ex + ey * c.ey) < 0.74) continue;
      const across = Math.abs((x - c.x) * c.ey - (y - c.y) * c.ex);
      if (across >= closest) continue;
      const along = (x - c.x) * c.ex + (y - c.y) * c.ey;
      const gap = Math.max(-along, along - c.len, 0);
      if (gap >= c.approach) continue;
      const t = gap / c.approach;
      closest = across;
      value = c.height * (1 - t * t * (3 - 2 * t));
    }
    return value;
  }
  const vehicle = (x: number, y: number, heading: number) => {
    const rad = (heading * Math.PI) / 180;
    return field.at(x, y) + roadTop + offset(x, y, Math.sin(rad), Math.cos(rad));
  };
  return { vehicle, offset };
}
