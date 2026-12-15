import { expect, it } from "vitest";
import type { CityNetwork, CityFrame } from "./city";
import { assembleStudies, mapFit, potential, rank, reason, trafficAdvice, type Idea } from "./roadStudy";

const idea: Idea = {
  id: "a",
  junctionId: "cross",
  approach: "N",
  from: "A",
  to: "B",
  name: "Avenue",
  existing: [0, 0, 50, 40, 100, 0],
  link: [0, 0, 100, 0],
  distance: 130,
  trips: 10,
  junction: [50, 40],
  peakGrade: 4,
  buildings: 0,
  elevationChange: 1,
  spans: 0,
  direct: 100,
};

it("screens conflicts and steep terrain before ranking trips, with a distinct idea per approach", () => {
  const problem = { ...idea, id: "b", buildings: 1, approach: "S", trips: 100 };
  const steep = { ...idea, id: "c", peakGrade: 11, approach: "W", trips: 60 };
  const duplicate = { ...idea, id: "d", trips: 1 };
  const row = [problem, duplicate, steep, idea];
  expect(rank(row, "reach").map((x) => x.id)).toEqual(["a", "c", "b"]);
  expect(row[0]).toBe(problem);
  expect(reason(problem)).toBe("Rethink alignment");
  expect(reason({ ...idea, spans: 1 })).toBe("Rethink alignment");
  expect(reason(steep)).toBe("Review steep terrain");
  expect(reason({ ...idea, trips: 0 })).toBe("No matching trips");
});

it("compares aggregate distance with reach and caps uptake at the matching trips", () => {
  const alt = { ...idea, id: "b", trips: 5, approach: "E", distance: 230 };
  expect(rank([idea, alt], "reach")[0]).toBe(idea);
  expect(rank([idea, alt], "distance")[0]).toBe(alt);
  expect(potential(idea, 50)).toEqual({ trips: 5, km: 0.15 });
  expect(potential(idea, 0)).toEqual({ trips: 0, km: 0 });
  expect(potential(idea, 150)).toEqual({ trips: 10, km: 0.3 });
});

it("verifies route geometry against the current Taza junction and refuses incompatible data", () => {
  const net = { city: "city:taza", smart_junctions: [{ id: idea.junctionId, x: 50, y: 40 }] } as CityNetwork;
  const data = { city: net.city, tripCount: 100, studies: [idea] };
  expect(assembleStudies(net, data, [idea]).ideas[0]?.direct).toBe(100);
  expect(() => assembleStudies(net, { ...data, tripCount: 5 }, [idea])).toThrow();
  expect(() => assembleStudies(net, { ...data, city: "other" }, [idea])).toThrow();
  expect(() =>
    assembleStudies(net, { ...data, studies: [{ ...idea, existing: [0, 0, 1, 1, 100, 0] }] }, [idea]),
  ).toThrow();
  expect(() =>
    assembleStudies(net, { ...data, studies: [{ ...idea, existing: [0, 0, 50, 40, 100, 5] }] }, [idea]),
  ).toThrow();
  expect(mapFit(idea, 600, 800)).toMatchObject({ x: 50, y: 20 });
});

it("separates live pressure from historical trip matching and flags a missing report", () => {
  const frame = {
    t_s: 60,
    signals: [{ id: "cross", queue: 5, approaches: { N: { queue: 2 }, S: { queue: 3 } } }],
    queue_samples: Array.from({ length: 12 }, (_, i) => ({ t_s: 5 * (i + 1), queues: { cross: 4 } })),
  } as unknown as CityFrame;
  expect(trafficAdvice(frame, "missing")).toBeNull();
  expect(trafficAdvice(frame, "cross")).toMatchObject({
    mean: 4,
    focus: { side: "south", count: 3 },
    advice: expect.stringMatching(/adaptive/),
  });
  frame.signals[0]!.controlled_by = "tazyn";
  expect(trafficAdvice(frame, "cross")?.advice).toMatch(/controller connection/);
});
