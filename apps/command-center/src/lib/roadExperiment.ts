/** Offline planning only. All internal times are integer deciseconds since 08:00. */
import type { Corridor } from "./roadStudy";

type Passage = [vehicle: number, offset: number];
type Match = [vehicle: number, fromA: number, toB: number];
type Study = { arm: string; end: string; link: Corridor["link"]; matches: Match[] };
export type RoadDemand = {
  version: number;
  seed: number;
  departures: number[];
  arms: Record<string, Passage[]>;
  merges: Record<string, Passage[]>;
  studies: Record<string, Study>;
};
type Input = Pick<Corridor, "id" | "junctionId" | "approach" | "trips" | "link">;
export type LinkOptions = { speedKmh: 20 | 30 | 40; gapSeconds: 2 | 4 };

let cached: Promise<RoadDemand> | undefined;
export function loadRoadDemand() {
  cached ??= fetch(import.meta.env.BASE_URL + "taza/road-experiment.json")
    .then(async (response): Promise<RoadDemand> => {
      if (!response.ok) throw new Error("Road demand unavailable.");
      return response.json();
    })
    .catch((error: unknown) => {
      cached = undefined;
      throw error;
    });
  return cached;
}

const valid = (t: number | undefined): t is number => t !== undefined && Number.isSafeInteger(t) && t >= 0;
const mismatch = () => new Error("Morning demand does not match the selected road.");

function arrivals(data: RoadDemand, idea: Input) {
  const study = data.studies[idea.id];
  if (
    data.version !== 1 || data.seed !== 2034 || !study || !idea.trips ||
    study.arm !== `${idea.junctionId}/${idea.approach}` ||
    study.matches.length !== idea.trips || !idea.link.every((n, i) => study.link[i] === n)
  ) throw mismatch();
  const at = (id: number, offset: number) => {
    const depart = data.departures[id];
    if (!valid(id) || !valid(depart) || depart >= 36000 || !valid(offset)) throw mismatch();
    return depart + offset;
  };
  const arm = new Map<number, number>();
  for (const [id, offset] of data.arms[study.arm]!) {
    if (arm.has(id)) throw mismatch();
    arm.set(id, at(id, offset));
  }
  const merge = new Map<number, number>();
  const matching = new Map<number, number>();
  for (const [id, a, b] of study.matches) {
    const start = at(id, a), end = at(id, b), stop = arm.get(id);
    if (matching.has(id) || stop === undefined || start >= stop || stop >= end) throw mismatch();
    matching.set(id, start);
    merge.set(id, end);
  }
  // Model one passage per vehicle. For a loop, use the matched B or the first downstream B.
  const verified = new Set<number>();
  for (const [id, offset] of data.merges[study.end]!) {
    const t = at(id, offset);
    if (matching.has(id)) {
      if (merge.get(id) === t) verified.add(id);
    } else if (t > (arm.get(id) ?? -1) && !merge.has(id)) merge.set(id, t);
  }
  if (verified.size !== idea.trips) throw mismatch();
  return { arm, merge, matching };
}

// One FIFO lane. Both variants use the same two fixed service windows, unrelated to any live lights.
function queue(arrivals: Map<number, number>, gap: number, greenStart?: number) {
  const wait = new Map<number, number>();
  const releases: number[] = [];
  let total = 0, peak = 0, first = 0;
  for (const [id, t] of [...arrivals].sort(([a, x], [b, y]) => x - y || a - b)) {
    let release = Math.max(t, (releases.at(-1) ?? -gap) + gap);
    if (greenStart !== undefined) {
      // 51 s cycle, 20 s green per direction with 2 s lost at its start, 5.5 s between greens.
      const phase = (release + 510 - greenStart) % 510;
      if (phase < 20) release += 20 - phase;
      else if (phase >= 200) release += 510 - phase + 20;
    }
    wait.set(id, release - t);
    total += release - t;
    releases.push(release);
    while (first < releases.length && releases[first]! <= t) first++;
    peak = Math.max(peak, releases.length - first);
  }
  return { wait, total, peak };
}

export function runRoadExperiment(data: RoadDemand, idea: Input, share: number, options: LinkOptions) {
  if (!Number.isFinite(share) || share < 0 || share > 100) throw new RangeError("Invalid diversion share.");
  const { arm, merge, matching } = arrivals(data, idea);
  const [x, y, u, v] = idea.link;
  const direct = Math.round((36 * Math.hypot(u - x, v - y)) / options.speedKmh);
  const switched = Math.round((share * matching.size) / 100);
  const vehicles = new Set([...arm.keys(), ...merge.keys()]).size;

  function simulate(count: number) {
    const toSignal = new Map(arm);
    const toMerge = new Map(merge);
    for (const [id, start] of matching) {
      if (count-- <= 0) break;
      toSignal.delete(id);
      toMerge.set(id, start + direct);
    }
    const signal = queue(toSignal, 20, ["N", "S"].includes(idea.approach) ? 0 : 255);
    for (const [id, t] of toMerge) toMerge.set(id, t + (signal.wait.get(id) ?? 0));
    const end = queue(toMerge, options.gapSeconds * 10);
    let travel = 0, others = signal.total + end.total;
    for (const [id, start] of matching) {
      travel += toMerge.get(id)! + end.wait.get(id)! - start;
      others -= (signal.wait.get(id) ?? 0) + end.wait.get(id)!;
    }
    return {
      meanAB: travel / (10 * matching.size),
      lightWait: signal.total / 10,
      mergeWait: end.total / 10,
      peakLight: signal.peak,
      peakMerge: end.peak,
      otherWait: others / 10,
      // Every other vehicle's running time is constant and cancels in the paired difference.
      variableTime: (travel + others) / 10,
    };
  }
  const baseline = simulate(0), withLink = simulate(switched);
  const change = Math.round((withLink.variableTime - baseline.variableTime) * 10) / 10;
  return { baseline, withLink, change, switched, vehicles };
}
