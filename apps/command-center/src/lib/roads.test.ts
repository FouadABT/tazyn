import { describe, expect, it } from "vitest";
import type { Street } from "./city";
import { centeredStreet, indexStreets, lanesText, nearestStreet, offsetLine, smoothLine, streetStyle } from "./roads";

const street = (over: Partial<Street>): Street => ({
  k: "residential",
  n: "Test",
  p: [0, 0, 100, 0],
  l: [1, 1],
  ls: 0,
  v: 50,
  vs: 0,
  cap: 1800,
  ...over,
});

describe("road helpers", () => {
  it("centers pavement between the four SUMO lanes on Avenue Bir Anzaren", () => {
    // Taza edge 310022348#8, rounded API shape and the four lane centers at its western end.
    const raw = street({ l: [2, 2], p: [8199.7, 6111.2, 8111.6, 6113.9] });
    const centered = centeredStreet(raw);
    const lanes = [6105.94, 6109.14, 6112.34, 6115.53];
    lanes.forEach((y, i) => expect(Math.abs(centered.p[3]! + (i - 1.5) * 3.2 - y)).toBeLessThan(0.1));
    expect(raw.p[3]).toBe(6113.9);
  });

  it("offsets by the reverse width only and leaves one-way carriageways alone", () => {
    expect(centeredStreet(street({ l: [1, 2] })).p).toEqual([0, 3.2, 100, 3.2]);
    const oneWay = street({ l: [2, 0] });
    expect(centeredStreet(oneWay)).toBe(oneWay);
  });

  it("describes lane layouts the way they are signed in Morocco", () => {
    expect(lanesText(street({ l: [1, 1] }))).toBe("1 + 1 lanes (2 voies)");
    expect(lanesText(street({ l: [2, 2] }))).toBe("2 + 2 lanes (2×2 voies)");
    expect(lanesText(street({ l: [1, 0] }))).toBe("1 lane, one-way (1 voie, sens unique)");
    expect(lanesText(street({ l: [2, 0] }))).toBe("2 lanes, one-way (2 voies, sens unique)");
  });

  it("fades lane counts that are only defaults, not mapped in OpenStreetMap", () => {
    expect(streetStyle(street({ ls: 1 }), "lanes", 1).alpha).toBe(1);
    expect(streetStyle(street({ ls: 0 }), "lanes", 1).alpha).toBeLessThan(1);
    // more lanes => wider line
    expect(streetStyle(street({ l: [2, 2] }), "lanes", 1).width).toBeGreaterThan(streetStyle(street({}), "lanes", 1).width);
  });

  it("finds the street under the pointer and nothing when too far away", () => {
    const a = street({ n: "A", p: [0, 0, 100, 0] });
    const b = street({ n: "B", p: [0, 50, 100, 50] });
    const idx = indexStreets([a, b]);
    expect(nearestStreet(idx, 50, 4, 10)?.n).toBe("A");
    expect(nearestStreet(idx, 50, 47, 10)?.n).toBe("B");
    expect(nearestStreet(idx, 50, 25, 10)).toBeNull();
  });
});

describe("smooth street drawing", () => {
  const distToPolyline = (x: number, y: number, p: number[]) => {
    let best = Infinity;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const [ax, ay, bx, by] = [p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!];
      const L = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / L));
      best = Math.min(best, Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay))));
    }
    return best;
  };

  it("keeps straight two-point streets and the end points", () => {
    expect(smoothLine([0, 0, 100, 0])).toEqual([0, 0, 100, 0]);
    const s = smoothLine([0, 0, 50, 0, 50, 50]);
    expect(s.slice(0, 2)).toEqual([0, 0]);
    expect(s.slice(-2)).toEqual([50, 50]);
  });

  it("rounds a right-angle corner but stays within a few metres of the simulated road", () => {
    const p = [0, 0, 50, 0, 50, 50];
    const s = smoothLine(p, 8);
    expect(s.length).toBeGreaterThan(p.length);
    for (let i = 0; i < s.length; i += 2) expect(distToPolyline(s[i]!, s[i + 1]!, p)).toBeLessThan(3);
    expect(s.some((v, i) => i % 2 === 0 && v === 50 && s[i + 1] === 0)).toBe(false); // the sharp corner is gone
  });

  it("never cuts more than half of a short segment (neighbouring corners do not overlap)", () => {
    const p = [0, 0, 4, 0, 4, 4, 8, 4];
    const s = smoothLine(p, 8);
    for (let i = 0; i < s.length; i += 2) expect(distToPolyline(s[i]!, s[i + 1]!, p)).toBeLessThan(1.5);
  });

  it("skips repeated points", () => {
    expect(() => smoothLine([0, 0, 10, 0, 10, 0, 20, 0])).not.toThrow();
  });

  it("offsets a polyline sideways by the given distance", () => {
    expect(offsetLine([0, 0, 10, 0], 2)).toEqual([0, 2, 10, 2]);
    const o = offsetLine([0, 0, 10, 0, 10, 10], 1);
    expect(o.slice(0, 2)).toEqual([0, 1]);
    expect(o.slice(-2)).toEqual([9, 10]);
  });
});
