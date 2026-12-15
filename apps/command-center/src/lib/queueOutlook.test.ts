import { describe, expect, it } from "vitest";
import type { CityFrame, ControllerReport } from "./city";
import { queueOutlook } from "./queueOutlook";

const id = "junction:test";

function frame(length = 44, cycle = [0, 2, 8, 4]): CityFrame {
  const rows = Array.from({ length }, (_, i) => ({
    t_s: 100.25 + i * 5,
    queues: { [id]: cycle[i % cycle.length]! },
  }));
  const last = rows.at(-1)!;
  return {
    t_s: last.t_s,
    clock: "",
    vehicles: [],
    hotspots: [],
    provenance: {},
    queue_samples: rows,
    stats: { arrived: 0, on_network: 0, mean_speed_kmh: 0, stopped: 0, teleports: 0, demand_this_hour: 0 },
    parking: { areas: [], parked: 0, heading: 0, assigned_total: 0, redirected_total: 0, no_space_total: 0 },
    signals: [{ id, controlled_by: "sumo", queue: last.queues[id]!, state: "Gr", approaches: null, controller: null }],
  };
}

describe("queueOutlook", () => {
  it("learns recurring queue windows and reports comparable errors on held-out 30 s targets", () => {
    // A six-step lead moves the four-point cycle two positions. The unchanged errors alternate 8 and 2.
    const f = frame();
    expect(queueOutlook(f, id)).toEqual({ prediction: 2, mae: 0, steadyMae: 5, trials: 12, seconds: 30 });
    expect(f.queue_samples![0]!.t_s).toBe(100.25);
    expect(queueOutlook(frame(60), id)?.trials).toBe(28);
  });

  it("scores an unexpected last outcome against the prediction made before it was observed", () => {
    const f = frame();
    f.queue_samples!.at(-1)!.queues[id] = 5;
    f.signals[0]!.queue = 5;
    // Eleven exact predictions, then an error of one. An unchanged queue misses by 61 vehicles in total.
    expect(queueOutlook(f, id)).toMatchObject({ mae: 1 / 12, steadyMae: 61 / 12, trials: 12 });
  });

  it("excludes future data and accepts only a recent last observation", () => {
    const f = frame();
    const expected = queueOutlook(f, id);
    f.queue_samples!.push({ t_s: f.t_s + 5, queues: { [id]: 300 } });
    f.t_s += 4.75;
    expect(queueOutlook(f, id)).toEqual(expected);
    f.queue_samples!.pop();
    f.t_s += 0.25;
    expect(queueOutlook(f, id)).toBeNull();
  });

  it("withholds estimates unless mean absolute error improves by at least a quarter vehicle", () => {
    expect(queueOutlook(frame(60, [4]), id)).toBeNull();
    // Three predictable single-vehicle changes among 12 vs 13 checks, with identical absolute errors.
    const pulse = [1, 0, 0, 0, 0, 0, 0, 0];
    expect(queueOutlook(frame(44, pulse), id)).toMatchObject({ mae: 0, steadyMae: 0.25, trials: 12 });
    expect(queueOutlook(frame(45, pulse), id)).toBeNull();
  });

  it("does not bridge missing, duplicated, irregular or invalid readings", () => {
    expect(queueOutlook(frame(43), id)).toBeNull();
    expect(queueOutlook({ ...frame(), queue_samples: undefined }, id)).toBeNull();
    const f = frame();
    const row = f.queue_samples![15]!;
    const time = row.t_s;
    for (const offset of [-5, 0.25, NaN]) {
      row.t_s = time + offset;
      expect(queueOutlook(f, id)).toBeNull();
    }
    row.t_s = time;
    for (const invalid of [-1, 2.5, Infinity, NaN]) {
      row.queues[id] = invalid;
      expect(queueOutlook(f, id)).toBeNull();
    }
    row.queues = {};
    expect(queueOutlook(f, id)).toBeNull();
    const restored = frame(60);
    restored.queue_samples![15]!.queues = {};
    expect(queueOutlook(restored, id)?.trials).toBe(12);
  });

  it("requires a current matching signal and a reporting controller when TAZYN is in charge", () => {
    const f = frame();
    expect(queueOutlook(f, "junction:other")).toBeNull();
    const signal = f.signals[0]!;
    signal.queue++;
    expect(queueOutlook(f, id)).toBeNull();
    signal.queue--;
    signal.controlled_by = "tazyn";
    expect(queueOutlook(f, id)).toBeNull();
    const active = { mode: "ADAPTIVE", lost: null } as ControllerReport;
    const interruptions: Partial<ControllerReport>[] = [
      { lost: "timeout" },
      { mode: "FAULT" },
      { link: { losses: 1, reconnects: 1, resyncing: true, can_reconnect: true } },
    ];
    for (const status of interruptions) {
      signal.controller = { ...active, ...status };
      expect(queueOutlook(f, id)).toBeNull();
    }
    signal.controller = active;
    expect(queueOutlook(f, id)?.prediction).toBe(2);
  });
});
