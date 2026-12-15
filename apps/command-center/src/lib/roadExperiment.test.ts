// @vitest-environment node
import { expect, it, vi } from "vitest";
import { runRoadExperiment, type RoadDemand } from "./roadExperiment";
import type { Corridor } from "./roadStudy";

const idea = { id: "route", junctionId: "j", approach: "N", trips: 1, link: [0, 0, 100, 0] as Corridor["link"] };
const settings = { speedKmh: 40, gapSeconds: 2 } as const;
function source(): RoadDemand {
  return {
    version: 1,
    seed: 2034,
    departures: [0, 0, 50],
    arms: { "j/N": [[0, 30], [1, 30]] },
    merges: { b: [[0, 120], [2, 40]] },
    studies: { route: { arm: "j/N", end: "b", link: idea.link, matches: [[0, 0, 120]] } },
  };
}

it("moves delay to background traffic at the merge and includes it in the net time", () => {
  const r = runRoadExperiment(source(), idea, 100, settings);
  // Trip 0 and 1 reach the green at 3 s, so 1 waits 2 s. At 40 km/h trip 0 instead reaches
  // B at 9 s alongside trip 2. Trip 2 waits for it, cancelling the saving to trip 1.
  expect(r.vehicles).toBe(3);
  expect(r.switched).toBe(1);
  expect(r.baseline).toMatchObject({ meanAB: 12, lightWait: 2, mergeWait: 0, peakLight: 1, peakMerge: 0 });
  expect(r.withLink).toMatchObject({ meanAB: 9, lightWait: 0, mergeWait: 2, peakLight: 0, peakMerge: 1 });
  expect(r.change).toBe(-3);
  expect(r.withLink.otherWait).toBe(r.baseline.otherWait);
  const busy = runRoadExperiment(source(), idea, 100, { ...settings, gapSeconds: 4 });
  expect(busy.baseline.mergeWait).toBe(1);
  expect(busy.withLink.mergeWait).toBe(4);
  expect(busy.change).toBe(-2);
});

it("reports regressions even if a connector removes waiting at the light", () => {
  const r = runRoadExperiment(source(), idea, 100, { ...settings, speedKmh: 20 });
  expect(r.withLink.lightWait).toBe(0);
  expect(r.change).toBe(4);
});

it("carries the signal delay down to B and completes trips beyond the demand hour", () => {
  const data = source();
  data.departures = [35890, 35890, 35990];
  // 3592 = 70 × 51 + 22. Red until cycle 71 and a 2 s start loss. Two trips leave 2 s apart.
  const r = runRoadExperiment(data, idea, 0, settings);
  expect(r.baseline).toMatchObject({ meanAB: 43, lightWait: 64, peakLight: 2, mergeWait: 0 });
  expect(r.baseline).toEqual(r.withLink);
  expect(r.change).toBe(0);
});

it("rejects incomplete passages and mismatched road ideas", () => {
  const data = source();
  expect(() => runRoadExperiment(data, { ...idea, trips: 2 }, 50, settings)).toThrow();
  expect(() => runRoadExperiment(data, { ...idea, link: [1, 0, 10, 0] }, 50, settings)).toThrow();
  expect(() => runRoadExperiment(data, idea, NaN, settings)).toThrow();
  data.merges.b = [];
  expect(() => runRoadExperiment(data, idea, 50, settings)).toThrow();
});

it("pairs every eligible published corridor with the same seeded departure sample", async () => {
  const { readFile } = await vi.importActual<{ readFile: (url: URL) => Promise<Uint8Array> }>("node:fs/promises");
  const read = async (name: string) =>
    JSON.parse(new TextDecoder().decode(await readFile(new URL(`../../public/taza/${name}.json`, import.meta.url))));
  const data: RoadDemand = await read("road-experiment");
  const catalogue: { tripCount: number; studies: Corridor[] } = await read("road-studies");
  const eligible = catalogue.studies.filter((s) => s.trips > 0);
  expect(data.departures).toHaveLength(catalogue.tripCount);
  expect(Object.keys(data.studies)).toHaveLength(eligible.length);
  expect(eligible.length).toBeGreaterThan(0);
  for (const study of eligible) {
    const zero = runRoadExperiment(data, study, 0, settings);
    expect(zero.baseline).toEqual(zero.withLink);
    const pair = runRoadExperiment(data, study, 50, settings);
    expect(pair.baseline).toEqual(zero.baseline);
    expect(pair.vehicles).toBe(zero.vehicles);
    expect(pair.switched).toBe(Math.round(study.trips / 2));
    expect(pair.vehicles).toBeGreaterThanOrEqual(study.trips);
    expect(pair.change).toBeCloseTo(
      study.trips * (pair.withLink.meanAB - pair.baseline.meanAB) + pair.withLink.otherWait - pair.baseline.otherWait,
    );
  }
});
