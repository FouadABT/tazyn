import type { CityNetwork, Street } from "./city";
import type { Proj, Vehicle } from "./cars";
import { sx, sy, toWorld } from "./cars";
import { shortName } from "./mobility";

export type Camera = { x: number; y: number; scale: number };
export type Viewport = { w: number; h: number; inset: number };
export type Place = { name: string; x: number; y: number; type: string; id?: string };
export type Target = Camera & { name?: string; hill?: boolean; watch?: boolean; follow?: {id:string;run:string} };
export const pitch = (52 * Math.PI) / 180;
export const anchor = ({ w, h, inset }: Viewport) => [(w + inset) / 2, h * 0.49] as const;

export function project(cam: Camera, box: Viewport, tilted: boolean): Proj {
  const [px, py] = anchor(box);
  const k = tilted ? Math.cos(pitch) : 1;
  return {
    ox: px - cam.x * cam.scale,
    oy: py + cam.y * k * cam.scale,
    scale: cam.scale,
    k,
    lift: tilted ? cam.scale * Math.sin(pitch) : 0,
  };
}

export function cityCenter(net: CityNetwork, box: Viewport): Camera {
  const north = net.smart_junctions.find((j) => j.id === "junction:sidi-mohamed-north");
  const south = net.smart_junctions.find((j) => j.id === "junction:sidi-mohamed-el-wahda");
  if (!north || !south) return fitBounds(net, box, true);
  // Keep the north edge of the district near the top on both landscape and portrait screens.
  const width = box.w - box.inset;
  const scale = Math.min(2.1, Math.max(1.12, width / 735, box.h / 838));
  return {
    x: width < 600 ? north.x - 60 : (north.x + south.x) / 2,
    y: Math.min(north.y - 92, north.y + 232 - (box.h * 0.47) / (scale * Math.cos(pitch))),
    scale,
  };
}

export function fitBounds(net: CityNetwork, box: Viewport, tilt: boolean): Camera {
  const [x0, y0, x1, y1] = net.bounds;
  const scale =
    0.91 *
    Math.min(
      (box.w - box.inset) / Math.max(1, x1 - x0),
      (box.h - 115) / Math.max(1, (y1 - y0) * (tilt ? Math.cos(pitch) : 1)),
    );
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: Math.max(0.01, scale) };
}

export function zoomCamera(
  cam: Camera,
  box: Viewport,
  tilt: boolean,
  factor: number,
  px: number,
  py: number,
  min: number,
): Camera {
  const [x, y] = toWorld(project(cam, box, tilt), px, py);
  const scale = Math.max(min, Math.min(15, cam.scale * factor));
  return { scale, x: x + ((cam.x - x) * cam.scale) / scale, y: y + ((cam.y - y) * cam.scale) / scale };
}

export function closestVehicle(vehicles: Vehicle[], proj: Proj, x: number, y: number): Vehicle | undefined {
  let best: Vehicle | undefined;
  let threshold = Math.max(13, proj.scale * 1.75);
  for (const car of vehicles) {
    const distance = Math.hypot(x - sx(proj, car[1]), y - sy(proj, car[2]) + proj.lift * 0.85);
    if (distance < threshold) {
      threshold = distance;
      best = car;
    }
  }
  return best;
}

export function mapLabel(name: string) {
  return shortName(name.split(/[\u0600-\u06FF]/)[0]?.trim() || name).replace("Boulevard ", "Bd. ");
}

/** Closest point along one road, with the local compass angle in degrees. */
export function roadPoint(p: number[], target: Pick<Target, "x" | "y">) {
  let nearest: { x: number; y: number; bearing: number; distance2: number } | undefined;
  let best = Infinity;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i]!,
      ay = p[i + 1]!;
    const dx = p[i + 2]! - ax,
      dy = p[i + 3]! - ay;
    const length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const t = Math.max(0, Math.min(1, ((target.x - ax) * dx + (target.y - ay) * dy) / length2));
    const x = ax + t * dx,
      y = ay + t * dy;
    const distance2 = (x - target.x) ** 2 + (y - target.y) ** 2;
    if (distance2 < best) {
      best = distance2;
      nearest = { x, y, bearing: (Math.atan2(dx, dy) * 180) / Math.PI, distance2 };
    }
  }
  return nearest;
}

/** A hotspot averages vehicle positions, so a bend can leave the mean off the named street. */
export function streetTarget(streets: Street[], target: Target): Target {
  if (!target.name) return target;
  let nearest = target;
  let best = Infinity;
  for (const { n, p } of streets) {
    if (n !== target.name) continue;
    const pt = roadPoint(p, target);
    if (pt && pt.distance2 < best) {
      best = pt.distance2;
      nearest = { ...target, x: pt.x, y: pt.y };
    }
  }
  return nearest;
}

export function searchPlaces(net: CityNetwork): Place[] {
  const named = new Map<string, { street: Street; len: number }>();
  for (const s of net.streets) {
    if (!s.n || s.p.length < 4) continue;
    const len = Math.hypot(s.p[0]! - s.p.at(-2)!, s.p[1]! - s.p.at(-1)!);
    if ((named.get(s.n)?.len ?? -1) < len) named.set(s.n, { street: s, len });
  }
  return [
    ...net.smart_junctions.map((j) => ({ name: j.name, x: j.x, y: j.y, type: "Intersection", id: j.id })),
    ...[...named.values()].map(({ street: { p, n } }) => {
      const i = Math.floor((p.length - 2) / 4) * 2;
      return { name: n, x: (p[i]! + p[i + 2]!) / 2, y: (p[i + 1]! + p[i + 3]!) / 2, type: "Street" };
    }),
    ...net.pois.filter((p) => p.name).map((p) => ({ ...p, type: p.kind.replaceAll("_", " ") })),
    ...net.parking.map((p) => ({ name: p.name, x: p.x, y: p.y, type: "Parking" })),
  ];
}
export function matchingPlaces(places: Place[], query: string) {
  const norm = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  const q = norm(query);
  return places
    .filter((p) => (!q ? p.type === "Intersection" : norm(p.name + " " + mapLabel(p.name)).includes(q)))
    .slice(0, 7);
}
