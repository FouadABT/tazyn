import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cityApi, type CityFrame, type CitySnapshot, type ControllerReport } from "./city";
import type { Mobility } from "./mobility";
import { queueMinute, updateCheck, useTrafficCheck, type TrafficCheck } from "./trafficCheck";

const id = "junction:test",
  run = "run:first";
const link = { losses: 0, reconnects: 0, resyncing: false, can_reconnect: true };

function frame(t = 60, changes: Partial<ControllerReport> = {}): CityFrame {
  const controller: ControllerReport = {
    platform: "host",
    clock: "simulation",
    mode: "ADAPTIVE",
    state: "NS_GREEN",
    ns: "G",
    ew: "R",
    advice: "on",
    lost: null,
    link,
    plan_ns_ms: 12000,
    plan_ew_ms: 12000,
    strategy: "queue-weighted",
    last_decision: null,
    recommendations: { accepted: 3, rejected: 0, withheld: 0, optimizer_errors: 0 },
    monitor: {
      checks: 24,
      violations: 0,
      controller_violations: 0,
      display_checks: 12,
      display_violations: 0,
      last_violation: null,
    },
    ...changes,
  };
  return {
    t_s: t,
    clock: "",
    vehicles: [],
    hotspots: [],
    provenance: {},
    stats: { arrived: 0, on_network: 0, mean_speed_kmh: 0, stopped: 0, teleports: 0, demand_this_hour: 0 },
    parking: { areas: [], parked: 0, heading: 0, assigned_total: 0, redirected_total: 0, no_space_total: 0 },
    signals: [{ id, controlled_by: "tazyn", queue: 7, state: "Gr", approaches: null, controller }],
    queue_samples: Array.from({ length: 12 }, (_, i) => ({ t_s: t - 55 + i * 5, queues: { [id]: i } })),
  };
}

function feed(current: CityFrame | null = frame(), runId = run): Mobility {
  const snap: CitySnapshot = {
    run_id: runId,
    frame: current,
    status: current ? "running" : "preparing",
    speed: 1,
    error: null,
    run: {},
  };
  return { run: runId, snap, frame: current, replay: false, link: "open" } as Mobility;
}

describe("queueMinute", () => {
  it("averages exactly twelve readings in (end − 60, end] including zero without mutating telemetry", () => {
    const f = frame(60.25);
    f.queue_samples!.reverse().push({ t_s: 0.25, queues: { [id]: 88 } }, { t_s: 65.25, queues: { [id]: 99 } });
    expect(queueMinute(f, id, 60.25)).toBe(5.5);
    expect(f.queue_samples![0]!.t_s).toBe(60.25);
    expect(queueMinute(f, "junction:other", 60.25)).toBeNull();
  });

  it("rejects missing, incomplete, uneven, duplicate and invalid detector samples", () => {
    const f = frame();
    const rows = f.queue_samples!;
    expect(queueMinute({ ...f, queue_samples: undefined }, id, 60)).toBeNull();
    expect(queueMinute({ ...f, queue_samples: rows.slice(1) }, id, 60)).toBeNull();
    for (const t_s of [9, 10]) {
      rows[0]!.t_s = t_s;
      expect(queueMinute(f, id, 60)).toBeNull();
    }
    rows[0]!.t_s = 5;
    for (const invalid of [NaN, Infinity, -1]) {
      rows[0]!.queues[id] = invalid;
      expect(queueMinute(f, id, 60)).toBeNull();
    }
  });
});

describe("updateCheck", () => {
  const check: TrafficCheck = {
    id,
    run,
    kind: "watch",
    start: { t: 60, queue: 6, mean: 4, accepted: 2, violations: 0, losses: 0, mode: "ADAPTIVE" },
  };

  it("freezes the first completed minute and ignores other runs or subsequent frames", () => {
    expect(updateCheck(check, "run:other", frame(120))).toBe(check);
    expect(updateCheck(check, run, frame(119.75))).toBe(check);
    const done = updateCheck(check, run, frame(120));
    expect(done.end).toEqual({ t: 120, queue: 7, mean: 5.5, accepted: 3, violations: 0, losses: 0, mode: "ADAPTIVE" });
    expect(done.interrupted).toBeFalsy();
    expect(updateCheck(done, run, frame(180, { lost: "timeout" }))).toBe(done);
    expect(updateCheck(check, run, frame(125.25)).interrupted).toBe(true);
  });

  it("compares a frozen forecast only with its exact detector timestamp", () => {
    const prediction = { count: 5, target: 90 };
    const opened = { ...check, prediction };
    const earlier = updateCheck(opened, run, frame(89));
    expect(earlier.prediction).toEqual(prediction);
    expect(updateCheck(earlier, run, frame(91)).prediction).toEqual(prediction);
    const measured = updateCheck(earlier, run, frame(90));
    expect(measured.prediction).toEqual({ ...prediction, observed: 11 });
    expect(updateCheck(measured, run, frame(120)).prediction).toEqual(measured.prediction);
  });

  it("keeps disruptions visible even when the controller reports normally at the end", () => {
    for (const disrupted of [
      frame(75, { lost: "timeout" }),
      frame(75, { link: { ...link, resyncing: true } }),
      frame(75, { mode: "FAULT" }),
      { ...frame(75), signals: [] },
      frame(59),
    ]) {
      const interrupted = updateCheck(check, run, disrupted);
      expect(interrupted.interrupted).toBe(true);
      expect(updateCheck(interrupted, run, frame(120))).toMatchObject({ interrupted: true, end: { t: 120 } });
    }
  });

  it("detects a lost and restored controller even when the feed skipped the outage", () => {
    const restored = frame(120, { link: { ...link, losses: 1, reconnects: 1 } });
    expect(updateCheck(check, run, restored)).toMatchObject({ interrupted: true, end: { losses: 1 } });
  });

  it("distinguishes a normal fallback during a pause from advice changing mid-check", () => {
    const paused = frame(75, { advice: "paused", mode: "FALLBACK" });
    const pause: TrafficCheck = { ...check, kind: "pause" };
    expect(updateCheck(pause, run, paused).interrupted).toBeFalsy();
    expect(updateCheck(pause, run, frame(75)).interrupted).toBe(true);
    expect(updateCheck({ ...check, kind: "resume" }, run, paused).interrupted).toBe(true);
  });
});

describe("useTrafficCheck", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(cityApi, "advice").mockResolvedValue({ queued: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("expires frozen telemetry despite re-renders and marks an active watch interrupted", () => {
    const { result, rerender } = renderHook(useTrafficCheck, { initialProps: feed() });
    act(() => result.current.start(id, "watch"));
    act(() => {
      vi.advanceTimersByTime(4999);
    });
    rerender(feed());
    expect(result.current.live).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toMatchObject({ live: false, expired: true, check: { interrupted: true } });
    rerender(feed(frame(61)));
    expect(result.current).toMatchObject({ live: true, expired: false, check: { interrupted: true } });
    rerender(feed(frame(120)));
    const end = result.current.check?.end;
    expect(end?.t).toBe(120);
    rerender(feed(frame(180)));
    expect(result.current.check?.end).toBe(end);
    expect(cityApi.advice).not.toHaveBeenCalled();
  });

  it("requires advancing telemetry after a reconnect", () => {
    const { result, rerender } = renderHook(useTrafficCheck, { initialProps: feed() });
    rerender({ ...feed(), link: "closed" });
    rerender(feed());
    expect(result.current.live).toBe(false);
    rerender(feed(frame(61)));
    expect(result.current.live).toBe(true);
  });

  it("blocks commands on replay, closed links, stale frames and incompatible controllers", () => {
    const { result, rerender } = renderHook(useTrafficCheck, { initialProps: feed() });
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    act(() => result.current.start(id, "pause"));
    rerender({ ...feed(frame(61)), replay: true });
    act(() => result.current.start(id, "pause"));
    rerender({ ...feed(frame(62)), link: "closed" });
    act(() => result.current.start(id, "pause"));
    rerender(feed(frame(63, { strategy: "fixed-time" })));
    act(() => result.current.start(id, "pause"));
    expect(cityApi.advice).not.toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
  });

  it.each(["pause", "resume"] as const)("sends one %s request and waits for later matching telemetry", async (kind) => {
    const before = kind === "pause" ? "on" : "paused";
    const after = kind === "pause" ? "paused" : "on";
    const { result, rerender } = renderHook(useTrafficCheck, { initialProps: feed(frame(60, { advice: before })) });
    await act(async () => {
      result.current.start(id, kind);
      result.current.start(id, kind);
    });
    expect(cityApi.advice).toHaveBeenCalledExactlyOnceWith(kind === "resume", id);
    expect(result.current.check).toBeUndefined();
    rerender(feed(frame(60, { advice: after })));
    expect(result.current.pending?.kind).toBe(kind);
    const other = frame(61, { advice: before });
    other.signals.push({ ...frame(61, { advice: after }).signals[0]!, id: "junction:other" });
    rerender(feed(other));
    rerender(feed(frame(62, { advice: after, lost: "timeout" })));
    expect(result.current.check).toBeUndefined();
    rerender(feed(frame(63, { advice: after })));
    expect(result.current.pending).toBeUndefined();
    expect(result.current.check).toMatchObject({ id, kind, run, start: { t: 63, mean: 5.5 } });
    act(() => result.current.start(id, kind === "pause" ? "resume" : "pause"));
    expect(cityApi.advice).toHaveBeenCalledTimes(1);
  });

  it("expires an unconfirmed change without treating late telemetry as confirmation", () => {
    const { result, rerender } = renderHook(useTrafficCheck, { initialProps: feed() });
    act(() => result.current.start(id, "pause"));
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(result.current.pending).toBeUndefined();
    expect(result.current.error).toMatch(/unconfirmed/i);
    rerender(feed(frame(71, { advice: "paused" })));
    expect(result.current.check).toBeUndefined();
  });

  it("surfaces a failed request and releases the pending state for an explicit retry", async () => {
    vi.mocked(cityApi.advice).mockRejectedValueOnce(new Error("Request rejected"));
    const { result } = renderHook(useTrafficCheck, { initialProps: feed() });
    await act(async () => result.current.start(id, "pause"));
    expect(result.current).toMatchObject({ pending: undefined, check: undefined, error: "Request rejected" });
    act(() => result.current.start(id, "pause"));
    expect(cityApi.advice).toHaveBeenCalledTimes(2);
    expect(result.current).toMatchObject({ pending: { id, kind: "pause" }, error: "" });
  });

  it("discards pending requests and late HTTP errors from a previous run", async () => {
    let reject!: (reason: Error) => void;
    vi.mocked(cityApi.advice).mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const { result, rerender } = renderHook(useTrafficCheck, { initialProps: feed() });
    act(() => result.current.start(id, "pause"));
    rerender(feed(frame(61, { advice: "paused" }), "run:second"));
    await act(async () => reject(new Error("previous run failed")));
    expect(result.current).toMatchObject({ pending: undefined, check: undefined, error: "" });
  });

  it("allows a new observation after switching runs through a preparing state", () => {
    const { result, rerender } = renderHook(useTrafficCheck, { initialProps: feed() });
    act(() => result.current.start(id, "watch"));
    rerender(feed(null, "run:second"));
    expect(result.current.check).toBeUndefined();
    rerender(feed(frame(30), "run:second"));
    act(() => result.current.start(id, "watch"));
    expect(result.current.check).toMatchObject({ run: "run:second", start: { t: 30 } });
  });
});
