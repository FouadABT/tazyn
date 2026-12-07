import { describe, expect, it } from "vitest";
import type { Street } from "./city";
import { indexStreets, lanesText, nearestStreet, streetStyle } from "./roads";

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
