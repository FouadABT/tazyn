import type { CityFrame } from "./city";

const STEP = 5;
const HORIZON = 30;
const AHEAD = HORIZON / STEP;
const WIDTH = 4;
const NEIGHBOURS = 3;
const MIN_EXAMPLES = 18;
const MIN_TRIALS = 12;
// At this index there are 18 complete earlier windows whose 30 s outcomes have arrived.
const FIRST_CHECK = WIDTH - 1 + MIN_EXAMPLES - 1 + AHEAD;

export interface QueueOutlook {
  prediction: number;
  mae: number;
  steadyMae: number;
  trials: number;
  /** Simulated seconds from the latest five-second detector sample. */
  seconds: number;
}

function validCount(value: number | undefined): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0;
}

/** The city feed is chronological. Stop at a gap or invalid reading instead of imputing a count. */
function trailingCounts(frame: CityFrame, id: string, current: number): number[] {
  const rows = frame.queue_samples ?? [];
  const counts: number[] = [];
  let oldest = frame.t_s;
  for (let i = rows.length - 1; i >= 0 && counts.length < 60; i--) {
    const row = rows[i]!;
    if (!Number.isFinite(row.t_s) || row.t_s < 0) break;
    if (!counts.length && row.t_s > frame.t_s) continue;
    const gap = oldest - row.t_s;
    if (counts.length ? gap !== STEP : gap >= STEP) break;
    const queue = row.queues?.[id];
    if (!validCount(queue) || (row.t_s === frame.t_s && queue !== current)) break;
    counts.push(queue);
    oldest = row.t_s;
  }
  return counts.reverse();
}

/** Three nearest four-count windows by squared distance. Prefer more recent examples on ties.
 * Only outcomes already observed by the forecast origin are eligible, including in validation.
 */
function predict(counts: number[], origin: number): number {
  const examples: { distance: number; outcome: number }[] = [];
  for (let end = origin - AHEAD; end >= WIDTH - 1; end--) {
    let distance = 0;
    for (let lag = 0; lag < WIDTH; lag++) {
      distance += (counts[origin - lag]! - counts[end - lag]!) ** 2;
    }
    examples.push({ distance, outcome: counts[end + AHEAD]! });
  }
  examples.sort((a, b) => a.distance - b.distance);
  const nearest = examples.slice(0, NEIGHBOURS);
  return Math.round(nearest.reduce((sum, e) => sum + e.outcome, 0) / NEIGHBOURS);
}

/**
 * Local simulated queue estimate. Replay one prediction every five seconds, expanding the
 * training prefix each time. Compare both methods with the same held-out count 30 s later.
 * These horizons overlap, so trials describe recent errors, not independent confidence evidence.
 * The caller must also check stream freshness and run status, which CityFrame cannot report.
 */
export function queueOutlook(frame: CityFrame, id: string): QueueOutlook | null {
  const signal = frame.signals.find((s) => s.id === id);
  if (!signal || !validCount(signal.queue) || !Number.isFinite(frame.t_s)) return null;
  const controller = signal.controller;
  if (signal.controlled_by === "tazyn" && !controller) return null;
  if (
    controller &&
    (controller.lost || controller.link?.resyncing || !["ADAPTIVE", "FIXED_TIME", "FALLBACK"].includes(controller.mode))
  )
    return null;

  const counts = trailingCounts(frame, id, signal.queue);
  const trials = counts.length - AHEAD - FIRST_CHECK;
  if (trials < MIN_TRIALS) return null;
  let error = 0,
    steadyError = 0;
  for (let at = FIRST_CHECK; at + AHEAD < counts.length; at++) {
    const observed = counts[at + AHEAD]!;
    error += Math.abs(predict(counts, at) - observed);
    steadyError += Math.abs(counts[at]! - observed);
  }
  if (steadyError - error < 0.25 * trials) return null;
  return {
    prediction: predict(counts, counts.length - 1),
    mae: error / trials,
    steadyMae: steadyError / trials,
    trials,
    seconds: HORIZON,
  };
}
