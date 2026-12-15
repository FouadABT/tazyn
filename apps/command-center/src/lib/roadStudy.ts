import type { CityFrame, CityNetwork } from "./city";
import { loadGeography } from "./geo/height";
import { screenLinks } from "./roadScreen";
import { queueMinute } from "./trafficCheck";
import { queueOutlook } from "./queueOutlook";

export type RoadPreview = {
  junction: [number, number];
  link: [number, number, number, number];
  existing: number[];
};

export type Corridor = Omit<RoadPreview, "junction"> & {
  id: string;
  junctionId: string;
  approach: string;
  from: string;
  to: string;
  distance: number;
  trips: number;
};

type Survey = ReturnType<typeof screenLinks>[number];
export type Idea = Corridor &
  Survey & {
    junction: [number, number];
    name: string;
    direct: number;
  };

export type RoadSet = { tripCount: number; ideas: Idea[] };
type Catalogue = { city: string; tripCount: number; studies: Corridor[] };

export const compass: Record<string, string> = { N: "north", S: "south", W: "west", E: "east" };

function validate(row: Corridor, count: number) {
  const { link, existing, trips, distance } = row;
  return (
    typeof row.id === "string" &&
    typeof row.from === "string" &&
    typeof row.to === "string" &&
    Object.hasOwn(compass, row.approach) &&
    Number.isSafeInteger(trips) &&
    trips >= 0 &&
    trips <= count &&
    Array.isArray(link) &&
    link.length === 4 &&
    link.every(Number.isFinite) &&
    Array.isArray(existing) &&
    existing.length >= 6 &&
    existing.length % 2 === 0 &&
    existing.every(Number.isFinite) &&
    existing[0] === link[0] &&
    existing[1] === link[1] &&
    existing.at(-2) === link[2] &&
    existing.at(-1) === link[3] &&
    Number.isFinite(distance) &&
    distance > Math.hypot(link[2] - link[0], link[3] - link[1])
  );
}

export function assembleStudies(net: CityNetwork, data: Catalogue, screens: Survey[]): RoadSet {
  const { tripCount, studies } = data;
  if (
    data.city !== net.city ||
    !Number.isSafeInteger(tripCount) ||
    tripCount <= 0 ||
    !studies.length ||
    screens.length !== studies.length
  )
    throw new Error("Incomplete Taza road study.");
  const ideas = studies.map((row, i): Idea => {
    const j = net.smart_junctions.find((x) => x.id === row.junctionId);
    if (
      !j ||
      !validate(row, tripCount) ||
      !row.existing.some((x, k, p) => k % 2 === 0 && Math.hypot(x - j.x, p[k + 1]! - j.y) < 3)
    ) {
      throw new Error("The road study does not match this street map.");
    }
    const [x, y, u, v] = row.link;
    return { ...row, ...screens[i]!, junction: [j.x, j.y], name: j.name, direct: Math.hypot(u - x, v - y) };
  });
  return { tripCount, ideas };
}

const cache = new WeakMap<CityNetwork, Promise<RoadSet>>();
export function loadRoads(net: CityNetwork): Promise<RoadSet> {
  const found = cache.get(net);
  if (found) return found;
  const pending = Promise.all([
    loadGeography(net),
    fetch(import.meta.env.BASE_URL + "taza/road-studies.json").then(async (r): Promise<Catalogue> => {
      if (!r.ok) throw new Error("Missing road studies.");
      return r.json();
    }),
  ])
    .then(([geo, data]) =>
      assembleStudies(
        net,
        data,
        screenLinks(
          geo,
          data.studies.map((s) => s.link),
        ),
      ),
    )
    .catch((err: unknown) => {
      cache.delete(net);
      throw err;
    });
  cache.set(net, pending);
  return pending;
}

// A dashboard filter to flag steep sketches, not a road design standard.
export const gradeFlag = 10;
export function reason(c: Idea) {
  if (!c.trips) return "No matching trips";
  if (c.buildings || c.spans) return "Rethink alignment";
  if (c.peakGrade >= gradeFlag) return "Review steep terrain";
  return "Worth studying";
}

export function potential(c: Idea, percent: number) {
  const trips = Math.round((c.trips * Math.min(100, Math.max(0, percent))) / 100);
  return { trips, km: (trips * (c.distance - c.direct)) / 1000 };
}

/** Rank separately from live signal advice. A passing vehicle or busy minute cannot prove A–B demand. */
export function rank(ideas: Idea[], objective: "reach" | "distance") {
  function tier(c: Idea) {
    if (!c.trips) return 3;
    if (c.buildings || c.spans) return 2;
    return c.peakGrade >= gradeFlag ? 1 : 0;
  }
  function merit(c: Idea) {
    return objective === "reach" ? c.trips : potential(c, 100).km;
  }
  const ordered = [...ideas].sort(
    (a, b) =>
      tier(a) - tier(b) ||
      a.buildings + a.spans - b.buildings - b.spans ||
      merit(b) - merit(a) ||
      b.trips - a.trips ||
      b.distance - b.direct - (a.distance - a.direct) ||
      a.id.localeCompare(b.id),
  );
  const chosen: Idea[] = [];
  // Avoid showing three nearly identical routes at a single junction.
  for (const c of ordered) {
    if (chosen.some((v) => v.junctionId === c.junctionId && v.approach === c.approach)) continue;
    chosen.push(c);
    if (chosen.length === 3) break;
  }
  return chosen;
}

export function mapFit(study: RoadPreview, width: number, height: number) {
  const xs = study.existing.filter((_, i) => !(i % 2)),
    ys = study.existing.filter((_, i) => i % 2);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    bottom = Math.min(...ys),
    top = Math.max(...ys);
  const span = Math.max(1, Math.hypot(right - left, top - bottom));
  return { x: (left + right) / 2, y: (bottom + top) / 2, scale: Math.min(5, (0.64 * Math.min(width, height)) / span) };
}

export function trafficAdvice(frame: CityFrame, id: string) {
  const s = frame.signals.find((s) => s.id === id);
  if (!s || !Number.isSafeInteger(s.queue) || s.queue < 0) return null;
  const c = s.controller;
  const mean = queueMinute(frame, id, frame.t_s);
  const model = queueOutlook(frame, id);
  const entries = Object.entries(s.approaches ?? {}).filter(
    ([key, a]) => Object.hasOwn(compass, key) && a.queue != null && Number.isSafeInteger(a.queue) && a.queue > 0,
  );
  const [key, approach] = entries.sort((a, b) => b[1].queue! - a[1].queue!)[0] ?? [];
  const focus = key && approach && s.queue > 0 ? { side: compass[key], count: approach.queue } : null;
  const health = c?.lost || c?.link?.resyncing || c?.mode === "FAULT" || (s.controlled_by === "tazyn" && !c);
  let advice: string;
  if (health) advice = "Check the controller connection before interpreting the queue.";
  else if (c?.preempt && c.preempt !== "none")
    advice = "Priority is active. Measure normal demand again after it clears.";
  else if (c?.advice === "paused" || c?.mode === "FALLBACK")
    advice = "Review fallback timing before judging this junction.";
  else if (!s.queue) advice = "The queue is clear right now. Check another peak before adding capacity.";
  else if (mean == null) advice = "Collect one full minute before comparing timing plans.";
  else if (mean < 1) advice = "Check if the queue clears next green. Few vehicles waited over the past minute.";
  else
    advice =
      "Test adaptive timing first. Check waiting on side streets and completed trips before considering construction.";
  return { mean, model, focus, advice, queue: s.queue, history: (c?.monitor.violations ?? 0) > 0 };
}
