import { describe, expect, it } from "vitest";
import type { CityFrame, CitySnapshot } from "./city";
import { VehiclePlayback } from "./vehiclePlayback";

function frame(time: number, x: number, options: Partial<CitySnapshot> = {}): CitySnapshot {
  return {
    status: "running",
    speed: 1,
    run: {},
    run_id: "city:one",
    error: null,
    frame: { t_s: time, vehicles: [["car", x, 0, 36, 90, "c", -1]] } as CityFrame,
    ...options,
  };
}

describe("city vehicle playback", () => {
  it.each([60, 120])("advances a constant-speed car without pausing under uneven arrivals at %i Hz", (hz) => {
    const p = new VehiclePlayback();
    // One host step per second. A poll either side of a step changes the arrival gap by ~200 ms.
    const arrivals = [0, 178, 1213, 2231, 3237, 4292, 5113, 6126, 7100, 8284, 9095, 10109];
    let i = 0;
    let x = 0;
    for (let tick = 0; tick <= 10 * hz; tick++) {
      const now = (tick * 1000) / hz;
      if (now >= arrivals[i]!) {
        p.receive(frame(i, i * 10), now, false);
        i++;
      }
      const next = p.at(now)[0]![1];
      if (tick >= hz * 2) {
        expect((next - x) * hz).toBeGreaterThan(9.6);
        expect((next - x) * hz).toBeLessThan(10.4);
      }
      x = next;
    }
  });

  it("does not restart on metadata, invent future movement or slide after a long gap", () => {
    const p = new VehiclePlayback();
    p.receive(frame(0, 0), 0, false);
    p.receive(frame(1, 10), 1000, false);
    const before = p.at(1500)[0]![1];
    p.receive(frame(1, 10, { revision: 9 }), 1500, false);
    expect(p.at(1500)[0]![1]).toBe(before);
    expect(p.at(2000)[0]![1]).toBeCloseTo(before * 2);
    expect(p.at(2500)[0]![1]).toBe(10);
    expect(p.moving).toBe(false);
    p.receive(frame(10, 100), 10000, false);
    expect(p.at(10000)[0]![1]).toBe(100);
    expect(p.moving).toBe(false);
  });

  it("animates real-time substeps sharing the same second", () => {
    const p = new VehiclePlayback();
    const run = { realtime: true };
    p.receive(frame(1, 1, { run, revision: 5 }), 1000, false);
    p.receive(frame(1, 3.5, { run, revision: 6 }), 1250, false);
    p.receive(frame(1, 6, { run, revision: 7 }), 1500, false);
    expect(p.at(1600)[0]![1]).toBeGreaterThan(1);
    expect(p.at(1600)[0]![1]).toBeLessThan(3.5);
    expect(p.at(1800)[0]![1]).toBeGreaterThan(3.5);
    expect(p.at(2000)[0]![1]).toBe(6);
  });

  it("allows multiple samples in flight during fast playback", () => {
    const p = new VehiclePlayback();
    for (let i = 0; i < 5; i++) p.receive(frame(i * 12, i * 120, { speed: 60 }), i * 200, false);
    expect(p.at(800)[0]![1]).toBeGreaterThan(120);
    expect(p.at(800)[0]![1]).toBeLessThan(240);
    expect(p.at(1000)[0]![1]).toBeGreaterThan(240);
    expect(p.at(1300)[0]![1]).toBe(480);
  });

  it("resets on a new run, speed change, time reversal, reduced motion, completion or missing data", () => {
    for (const next of [
      frame(2, 70, { run_id: "city:two" }),
      frame(2, 70, { speed: 5 }),
      frame(0, 70),
      frame(2, 70, { status: "finished" }),
      frame(2, 70, { status: "error" }),
    ]) {
      const p = new VehiclePlayback();
      p.receive(frame(0, 0), 0, false);
      p.receive(frame(1, 10), 1000, false);
      p.receive(next, 1200, false);
      expect(p.at(1200)[0]![1]).toBe(70);
      expect(p.moving).toBe(false);
    }
    const p = new VehiclePlayback();
    p.receive(frame(0, 0), 0, false);
    const next = frame(1, 10);
    p.receive(next, 1000, false);
    p.receive(next, 1010, true);
    expect(p.at(1010)[0]![1]).toBe(10);
    p.receive(null, 1020, true);
    expect(p.at(1020)).toEqual([]);
  });
});
