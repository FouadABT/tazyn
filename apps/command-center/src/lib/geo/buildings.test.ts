import { expect, it } from "vitest";
import { Mesh } from "three";
import type { CityNetwork } from "../city";
import { buildingHeight, createBuildings } from "./buildings";

const ring = [3, 4, 13, 4, 13, 14, 3, 14];
const field = { x0: 0, y0: 0, step: 1, rows: 40, cols: 40, at: (x: number) => x };
const net = { bounds: [0, 0, 40, 40], streets: [] } as unknown as CityNetwork;

it("preserves mapped metres, interprets negative levels and derives repeatable estimates", () => {
  expect(buildingHeight([16, ...ring])).toBe(16);
  expect(buildingHeight([-2, ...ring])).toBeCloseTo(6.4);
  const unknown = [null, ...ring];
  expect(buildingHeight(unknown)).toBeGreaterThan(0);
  expect(buildingHeight([...unknown])).toBe(buildingHeight(unknown));
  expect(buildingHeight([null, 0, 0, 4, 0, 4, 4, 0, 4])).toBe(3.4);
});
it("anchors horizontal roofs above the uphill edge with walls grounded on the low side", () => {
  const group = createBuildings([[5, ...ring]], field, net);
  expect(group.children).toHaveLength(2);
  const { geometry } = group.children[0] as Mesh;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  expect(min.y).toBeLessThan(3);
  expect(max.y).toBe(18);
  expect([min.z, max.z]).toEqual([-14, -4]);
  expect(geometry.getAttribute("normal").getY(0)).toBe(1);
});
it("omits a footprint crossing a primary road", () => {
  const road = { p: [0, 8, 30, 8], k: "primary", n: "Test", l: [1, 1], ls: 1, v: 40, vs: 1, cap: 3600 } as const;
  expect(
    createBuildings([[5, ...ring]], field, { ...net, streets: [{ ...road, p: [...road.p], l: [1, 1] }] }).children,
  ).toHaveLength(0);
});
