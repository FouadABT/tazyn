import type { CityFrame, CityNetwork, SmartJunction } from "./city";

interface Point {
  t: number;
  value: number;
}

export interface JunctionBrief {
  queue: number | null;
  series: Point[];
  /** Vehicles arriving from this side of the junction. */
  direction: string | null;
  waiting: number | null;
  /** Signed change in vehicles between recorded samples, never a percentage. */
  trend: number | null;
  seconds: number;
  nearby: { uphill: number; downhill: number; sample: number } | null;
  place: string | null;
  /** Conditional one-minute projection. Only display while the simulation is running. */
  forecast: number | null;
}

const WINDOW = 60;
const STEP = 5;
const SLOPE_DEG = (Math.atan(0.03) * 180) / Math.PI;
const COMPASS = { N: "North", E: "East", S: "South", W: "West" };
const LANDMARKS = new Set(["hospital", "school", "university", "marketplace", "bus_station", "supermarket"]);

function count(value: number | null | undefined): number | null {
  return value != null && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// The recorder sends up to 60 rows. Resolve duplicate timestamps before dropping unavailable counts.
function history(frame: CityFrame, id: string): Map<number, number | null> {
  const points = new Map<number, number | null>();
  for (const row of frame.queue_samples ?? []) {
    if (Number.isFinite(row.t_s) && row.t_s <= frame.t_s) points.set(row.t_s, count(row.queues[id]));
  }
  return points;
}

function recent(points: Map<number, number | null>, now: number): Point[] {
  const series: Point[] = [];
  for (const [t, value] of points) {
    if (value !== null && now - t <= WINDOW) series.push({ t, value });
  }
  return series.sort((a, b) => a.t - b.t);
}

function coverage(series: Point[], now: number): number {
  const first = series[0],
    last = series.at(-1);
  if (!first || !last || now - last.t > STEP) return 0;
  return last.t - first.t;
}

// Mirror services/city-api/src/tazyn_api/forecast.py. Fit observed counts against actual time
// offsets, apply the slope to the current queue, and round ties to even as Python does.
function project(series: Point[], now: number, queue: number): number | null {
  if (series.length < 5 || coverage(series, now) < 20) return null;
  const mean = series.reduce((sum, p) => sum + (p.t - now), 0) / series.length;
  let numerator = 0,
    denominator = 0;
  for (const { t, value } of series) {
    const offset = t - now - mean;
    numerator += offset * value;
    denominator += offset * offset;
  }
  const estimate = Math.max(0, queue + WINDOW * (numerator / denominator));
  const rounded = Math.round(estimate);
  if (!Number.isSafeInteger(rounded)) return null;
  return rounded % 2 === 1 && rounded - estimate === 0.5 ? rounded - 1 : rounded;
}

// Withhold projections when earlier one-minute predictions on this frame's five-second grid
// missed by more vehicles than simply carrying the observed queue forward (city-api/evidence.py).
function worseThanSteady(points: Map<number, number | null>): boolean {
  let excessError = 0;
  const start = Math.min(...points.keys());
  for (const [t, queue] of points) {
    const actual = points.get(t + WINDOW);
    if (queue === null || actual == null || (t - start) % STEP !== 0) continue;
    const past: Point[] = [];
    for (let offset = WINDOW; offset >= 0; offset -= STEP) {
      const at = t - offset;
      const value = points.get(at);
      if (value != null) past.push({ t: at, value });
    }
    const prediction = project(past, t, queue);
    if (prediction !== null) excessError += Math.abs(prediction - actual) - Math.abs(queue - actual);
  }
  return excessError > 0;
}

function nearbyGrades(frame: CityFrame, junction: SmartJunction): JunctionBrief["nearby"] {
  const slopes = frame.terrain?.slope_deg;
  if (!slopes) return null;
  let uphill = 0,
    downhill = 0,
    sample = 0;
  for (const [id, x, y] of frame.vehicles) {
    const dx = x - junction.x,
      dy = y - junction.y;
    if (!(dx * dx + dy * dy <= 150 ** 2)) continue;
    const slope = slopes[id];
    if (slope == null || !Number.isFinite(slope) || Math.abs(slope) >= 90) continue;
    sample++;
    if (slope >= SLOPE_DEG) uphill++;
    else if (slope <= -SLOPE_DEG) downhill++;
  }
  return sample ? { uphill, downhill, sample } : null;
}

function landmark(net: CityNetwork, junction: SmartJunction): string | null {
  let nearest = Infinity,
    place: string | null = null;
  for (const poi of net.pois) {
    if (!LANDMARKS.has(poi.kind) || !poi.name.trim()) continue;
    const metres = Math.hypot(poi.x - junction.x, poi.y - junction.y);
    if (metres <= 250 && metres < nearest) {
      nearest = metres;
      place = poi.name.trim() + " · " + Math.round(metres) + " m";
    }
  }
  return place;
}

export function junctionBrief(frame: CityFrame, id: string, net: CityNetwork): JunctionBrief {
  const signal = frame.signals.find((s) => s.id === id);
  const junction = net.smart_junctions.find((j) => j.id === id);
  const queue = count(signal?.queue);
  const points = history(frame, id);
  const series = recent(points, frame.t_s);
  const seconds = coverage(series, frame.t_s);
  let direction: string | null = null,
    waiting: number | null = null;
  for (const [key, name] of Object.entries(COMPASS)) {
    const observed = count(signal?.approaches?.[key]?.queue);
    if (observed !== null && observed > (waiting ?? 0)) {
      direction = name;
      waiting = observed;
    }
  }
  const projection = queue === null || signal?.controller?.lost ? null : project(series, frame.t_s, queue);
  return {
    queue,
    series,
    direction,
    waiting,
    seconds,
    trend: series.length >= 3 && seconds >= 2 * STEP ? series.at(-1)!.value - series[0]!.value : null,
    nearby: junction ? nearbyGrades(frame, junction) : null,
    place: junction ? landmark(net, junction) : null,
    forecast: projection !== null && !worseThanSteady(points) ? projection : null,
  };
}

/** Rank active queues by the last minute's mean where available. A cleared queue has zero priority. */
export function priorityJunction(frame: CityFrame, preferred: string): string {
  let best = preferred,
    highest = -1;
  for (const signal of frame.signals) {
    const queue = count(signal.queue);
    if (queue === null) continue;
    let score = queue;
    if (queue > 0) {
      const samples = recent(history(frame, signal.id), frame.t_s);
      if (samples.length >= 3 && coverage(samples, frame.t_s) >= 2 * STEP) {
        if (samples.at(-1)!.t < frame.t_s) samples.push({ t: frame.t_s, value: queue });
        score = samples.reduce((total, p) => total + p.value, 0) / samples.length;
      }
    }
    if (score > highest || (score === highest && signal.id === preferred)) {
      highest = score;
      best = signal.id;
    }
  }
  return best;
}
