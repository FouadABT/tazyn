import { describe, expect, it } from "vitest";
import type { Street } from "./city";
import { streetTarget } from "./mapCamera";

const target = { name: "Avenue des Écoles شارع المدارس", x: 6, y: 4, scale: 8 };
const street = (p: number[], n = target.name): Street => ({
  n,
  p,
  k: "primary",
  l: [1, 1],
  ls: 1,
  v: 40,
  vs: 1,
  cap: 800,
});

describe("Street hotspot target", () => {
  it("projects onto the closest matching segment, even when another road crosses the mean", () => {
    const roads = [street([0, 4, 10, 4], "Avenue des Écoles"), street([-20, 0, -10, 0]), street([0, 10, 0, 0, 10, 10])];
    expect(streetTarget(roads, target)).toEqual({ ...target, x: 5, y: 5 });
    expect([target.x, target.y]).toEqual([6, 4]);
  });

  it("clamps to an endpoint and ignores repeated vertices", () => {
    const roads = [street([1, 2, 1, 2, 4, 2])];
    expect(streetTarget(roads, target)).toEqual({ ...target, x: 4, y: 2 });
  });

  it("leaves the target unchanged without a name or usable matching geometry", () => {
    const unnamed = { x: 6, y: 4, scale: 4 };
    expect(streetTarget([street([0, 0, 1, 1], "")], unnamed)).toBe(unnamed);
    expect(streetTarget([street([2, 2, 2, 2]), street([1, 1, 3, 3], "Other")], target)).toBe(target);
  });
});
