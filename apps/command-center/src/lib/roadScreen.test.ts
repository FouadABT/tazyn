import { describe, expect, it, vi } from "vitest";
import { createField, type Geography, type Span } from "./geo/height";
import { screenLinks } from "./roadScreen";

function geography(buildings: (number | null)[][] = [], spans: Span[] = []): Geography {
  const meta = {
    x0: 0,
    y0: 0,
    cols: 2,
    rows: 2,
    step: 100,
    source: "test",
    license: "",
    url: "",
    attribution: "",
    netOffset: [0, 0],
  };
  return {
    meta,
    field: createField(meta, new Float32Array(4)),
    anchor: [0, 0],
    footprints: { source: "test", buildings },
    spans,
  };
}

function box(x0: number, y0: number, x1: number, y1: number) {
  return [null, x0, y0, x1, y0, x1, y1, x0, y1];
}

describe("Direct road screening", () => {
  it("counts crossings, containment and a 4 m inclusive buffer with round caps once per footprint", () => {
    const geo = geography([
      box(34, 10, 36, 90), // both long edges cross, all vertices far away
      box(0, 0, 100, 100), // entire link inside
      box(40, 54, 55, 64), // exactly 4 m alongside
      box(5, 10, 16, 90), // nearest point inside the edge at the start cap
      box(40, 54.01, 55, 64),
      box(84, 54, 86, 60), // inside the bounding box at the far corner, outside the cap
    ]);
    const link = screenLinks(geo, [
      [20, 50, 80, 50],
      [80, 50, 20, 50],
    ]);
    expect(link[0]).toEqual({ buildings: 4, peakGrade: 0, elevationChange: 0, spans: 0 });
    expect(link[1]).toEqual(link[0]);
  });

  it("uses a building's closing edge, skips the open notch and rejects a diagonal near miss", () => {
    const geo = geography([
      [12, 50, 10, 80, 10, 80, 90, 50, 90],
      [null, 5, 5, 45, 5, 45, 95, 38, 95, 38, 15, 12, 15, 12, 95, 5, 95],
    ]);
    const results = screenLinks(geo, [
      [20, 50, 46, 50],
      [20, 50, 30, 50],
      [20, 25, 30, 75],
    ]);
    expect(results.map((r) => r.buildings)).toEqual([2, 0, 0]);
  });

  it("counts each nearby bridge or tunnel polyline once, without connecting its open ends", () => {
    const geo = geography(
      [],
      [
        { osm: "a", kind: "bridge", layer: 1, p: [30, 20, 30, 80, 60, 20] },
        { osm: "b", kind: "tunnel", layer: -1, p: [30, 54, 60, 54] },
        { osm: "c", kind: "bridge", layer: 1, p: [10, 30, 10, 90, 90, 90, 90, 30] },
      ],
    );
    const result = screenLinks(geo, [
      [20, 50, 80, 50],
      [40, 30, 45, 30],
    ]);
    expect(result.map((r) => r.spans)).toEqual([2, 0]);
  });

  it("uses horizontal run for absolute percent grade and signs the change from A to B", () => {
    const geo = geography();
    geo.field = createField(geo.meta, Float32Array.of(0, 10, -10, 0));
    const result = screenLinks(geo, [
      [5, 13, 35, 53],
      [35, 53, 5, 13],
    ]);
    expect(result[0]!.elevationChange).toBeCloseTo(-1);
    expect(result[1]!.elevationChange).toBeCloseTo(1);
    for (const r of result) expect(r.peakGrade).toBeCloseTo(2);
  });

  it("samples an interior slope reversal at a mesh diagonal even with equal endpoint heights", () => {
    const geo = geography();
    geo.field = createField(geo.meta, Float32Array.of(0, 10, 10, 0));
    const result = screenLinks(geo, [
      [0, 100, 100, 0],
      [0, 0, 100, 100],
    ]);
    expect(result[0]!.peakGrade).toBeCloseTo(10 * Math.SQRT2);
    expect(result[0]!.elevationChange).toBe(0);
    expect(result[1]!.peakGrade).toBe(0);
  });

  it("rejects missing, zero-length and out-of-grid links before the grid can clamp them", () => {
    const geo = geography();
    const sample = vi.spyOn(geo.field, "at");
    expect(screenLinks(geo, [])).toEqual([]);
    expect(() => screenLinks(geo, [[10, 20, 10, 20]])).toThrow(RangeError);
    expect(() => screenLinks(geo, [[0, 30, 10, 100.1]])).toThrow(RangeError);
    expect(() => screenLinks(geo, [[NaN, 0, 20, 30]])).toThrow(RangeError);
    expect(sample).not.toHaveBeenCalled();
  });
});
