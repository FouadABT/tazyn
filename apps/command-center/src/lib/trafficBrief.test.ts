import { describe, expect, it } from "vitest";
import type { CityFrame, CityNetwork, CitySignal, ControllerReport } from "./city";
import { junctionBrief, priorityJunction } from "./trafficBrief";

const net: CityNetwork = {
  city: "test",
  name: "Test",
  attribution: "",
  lane_capacity_vph: 400,
  bounds: [0, 0, 500, 500],
  streets: [],
  parking: [],
  junctions: [],
  pois: [],
  population: { total: 0, source: "", method: "", cell_m: 10, cells: [] },
  smart_junctions: [{ id: "a", name: "A", sumo_id: "1", snap_m: 0, incoming: 2, x: 100, y: 200 }],
};

function signal(id: string, queue: number): CitySignal {
  return { id, queue, state: "", approaches: null, controlled_by: "sumo", controller: null };
}

function frame(values: number[], overrides: Partial<CityFrame> = {}): CityFrame {
  return {
    t_s: Math.max(0, values.length - 1) * 5,
    clock: "",
    vehicles: [],
    hotspots: [],
    provenance: {},
    stats: { on_network: 0, mean_speed_kmh: 0, stopped: 0, arrived: 0, teleports: 0, demand_this_hour: 0 },
    parking: { areas: [], parked: 0, heading: 0, assigned_total: 0, redirected_total: 0, no_space_total: 0 },
    signals: [signal("a", values.at(-1) ?? 0)],
    queue_samples: values.map((a, index) => ({ t_s: index * 5, queues: { a } })),
    ...overrides,
  };
}

describe("junctionBrief", () => {
  it("uses only valid, distinct samples in the past minute, including the boundary", () => {
    const run = frame([4], {
      t_s: 100,
      queue_samples: [
        { t_s: 75, queues: { a: 8 } },
        { t_s: 35, queues: { a: 12 } },
        { t_s: 40, queues: { a: 9 } },
        { t_s: 65, queues: { a: -1 } },
        { t_s: 105, queues: { a: 100 } },
        { t_s: 75, queues: { a: 6 } },
        { t_s: 80, queues: { b: 3 } },
        { t_s: 85, queues: { a: 0.5 } },
        { t_s: 100, queues: { a: 4 } },
      ],
    });
    const result = junctionBrief(run, "a", net);
    expect(result.series).toEqual([
      { t: 40, value: 9 },
      { t: 75, value: 6 },
      { t: 100, value: 4 },
    ]);
    expect(result).toMatchObject({ queue: 4, trend: -5, seconds: 60, forecast: null });
    expect(run.queue_samples?.[0]?.t_s).toBe(75);
  });

  it("keeps current queue, busiest known approach and total sampled change separate", () => {
    const junction = signal("a", 10);
    junction.approaches = {
      N: { queue: null, rate_vph: 800 },
      W: { queue: 6, rate_vph: null },
      E: { queue: 4, rate_vph: 720 },
    };
    expect(junctionBrief(frame([5, 7, 8], { t_s: 12, signals: [junction] }), "a", net)).toMatchObject({
      queue: 10,
      waiting: 6,
      direction: "West",
      trend: 3,
      seconds: 10,
    });
    junction.approaches = { S: { queue: 0, rate_vph: 200 } };
    expect(junctionBrief(frame([], { signals: [junction] }), "a", net)).toMatchObject({
      direction: null,
      waiting: null,
    });
  });

  it("keeps unknown junctions, missing readings and observed zero distinct", () => {
    expect(junctionBrief(frame([], { queue_samples: undefined }), "missing", net)).toEqual({
      queue: null,
      series: [],
      direction: null,
      waiting: null,
      trend: null,
      seconds: 0,
      nearby: null,
      place: null,
      forecast: null,
    });
    expect(junctionBrief(frame([0]), "a", net)).toMatchObject({ queue: 0, trend: null, forecast: null });
    expect(junctionBrief(frame([0, 0, 0]), "a", net)).toMatchObject({ trend: 0, seconds: 10 });
  });

  it("counts measured vehicles within 150 m using a 3 percent grade in either travel direction", () => {
    const run = frame([], {
      vehicles: [
        ["climb", 190, 320, 25, 0, "c", -1],
        ["descent", 100, 200, 10, 0, "b", -1],
        ["flat", 100, 100, 0, 0, "t", -1],
        ["missing", 100, 200, 24, 0, "c", -1],
        ["far", 100, 350.1, 10, 0, "t", -1],
        ["invalid", 120, 210, 15, 0, "c", -1],
      ],
      terrain: {
        model: "KraussPS",
        uphill: 10,
        downhill: 11,
        slope_deg: { climb: 1.719, descent: -2, flat: 1.718, far: -10, invalid: Number.NaN },
      },
    });
    expect(junctionBrief(run, "a", net).nearby).toEqual({ sample: 3, uphill: 1, downhill: 1 });
    expect(junctionBrief({ ...run, vehicles: [] }, "a", net).nearby).toBeNull();
    expect(junctionBrief({ ...run, terrain: undefined }, "a", net).nearby).toBeNull();
  });

  it("uses the nearest named public destination within 250 m by straight-line distance", () => {
    const pois = [
      { name: " ", kind: "hospital", x: 105, y: 205 },
      { name: "District", kind: "quarter", x: 100, y: 201 },
      { name: "Remote", kind: "school", x: 351, y: 200 },
    ];
    expect(junctionBrief(frame([]), "a", { ...net, pois }).place).toBeNull();
    pois.push({ name: "Hôpital A", kind: "hospital", x: 250, y: 400 });
    expect(junctionBrief(frame([]), "a", { ...net, pois }).place).toBe("Hôpital A · 250 m");
    pois.push({ name: "École B", kind: "school", x: 20, y: 140 });
    expect(junctionBrief(frame([]), "a", { ...net, pois }).place).toBe("École B · 100 m");
  });

  it("projects one minute from the current queue with no future input or negative counts", () => {
    const run = frame([0, 1, 2, 3, 4, 500], { t_s: 20, signals: [signal("a", 4)] });
    expect(junctionBrief(run, "a", net).forecast).toBe(16);
    expect(junctionBrief(frame([7, 6, 5, 4, 3]), "a", net).forecast).toBe(0);
    expect(junctionBrief(frame(Array.from({ length: 25 }, (_, i) => i)), "a", net).forecast).toBe(36);
  });

  it("withholds projections for lost links, sparse or stale readings, and failed past predictions", () => {
    const lost = { ...signal("a", 4), controller: { lost: "disconnected" } as ControllerReport };
    expect(junctionBrief(frame([0, 1, 2, 3, 4], { signals: [lost] }), "a", net).forecast).toBeNull();
    expect(junctionBrief(frame([0, 1, 2, 3]), "a", net).forecast).toBeNull();
    expect(junctionBrief(frame([0, 1, 2, 3, 4], { t_s: 26 }), "a", net)).toMatchObject({ forecast: null, trend: null });
    // Same reversal as the Python API's forecast test. The forecast missed by 16 vs 4 if held steady.
    expect(junctionBrief(frame([0, 1, 2, 3, 4, ...Array<number>(12).fill(0)]), "a", net).forecast).toBeNull();
  });
});

describe("priorityJunction", () => {
  it("favours sustained queues over a single spike and lets a cleared queue drop out", () => {
    const run = frame([], {
      t_s: 20,
      signals: [signal("a", 10), signal("b", 4)],
      queue_samples: [0, 0, 0, 0, 10].map((a, i) => ({ t_s: i * 5, queues: { a, b: 4 } })),
    });
    expect(priorityJunction(run, "a")).toBe("b");
    expect(priorityJunction({ ...run, signals: [signal("a", 10), signal("b", 0)] }, "b")).toBe("a");
  });

  it("uses current counts without fresh history and retains the preferred junction on ties", () => {
    const run = frame([10, 10, 10], { t_s: 100, signals: [signal("a", 1), signal("b", 3)] });
    expect(priorityJunction(run, "a")).toBe("b");
    expect(priorityJunction(frame([], { signals: [signal("a", 2), signal("b", 2)] }), "b")).toBe("b");
    expect(priorityJunction(frame([], { signals: [] }), "b")).toBe("b");
  });
});
