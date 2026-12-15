// @vitest-environment node
import { expect, it } from "vitest";
import { Color } from "three";
import type { CityNetwork, Street } from "../city";
import { roadGrade, signedGrade, slopeColour, SLOPE_BUCKETS } from "./grade";
import { createField, createRoadLevels, type Span } from "./height";
import { createStreets } from "./streets";
import { distantCars, overview } from "./overview";
import { roadPoint } from "../mapCamera";

function network(p: number[]): CityNetwork {
  const street: Street = { p, k: "residential", n: "Test", l: [1, 1], ls: 1, v: 30, vs: 1, cap: 3000 };
  return {
    city: "test",
    name: "Test",
    attribution: "",
    lane_capacity_vph: 1500,
    bounds: [0, 0, 24, 24],
    streets: [street],
    junctions: [],
    smart_junctions: [],
    pois: [],
    parking: [],
    population: { total: 0, source: "", method: "", cell_m: 100, cells: [] },
  };
}

const grid = { x0: 0, y0: 0, cols: 3, rows: 3, step: 12 };

it("measures signed rise over horizontal run along the road, with direction-independent colors", () => {
  const field = { ...grid, step: 30, at: (x: number, y: number) => 450 + 0.06 * x + 0.08 * y };
  expect(signedGrade(field, 60, 75, 3, 4)).toBeCloseTo(10);
  expect(signedGrade(field, 60, 75, -6, -8)).toBeCloseTo(-10);
  expect(roadGrade(field, 60, 75, -6, -8)).toBeCloseTo(10);
  expect(roadGrade(field, 60, 75, 4, -3)).toBeCloseTo(0);
  expect(roadGrade(field, 60, 75, 0, 0)).toBe(0);
});

it("uses the steeper color at each exact grade threshold", () => {
  const colors = SLOPE_BUCKETS.map((b) => b.colour);
  expect(new Set(colors).size).toBe(4);
  expect([0, 3, 6, 10].map(slopeColour)).toEqual(colors);
  expect([2.999, 5.999, 9.999, 42].map(slopeColour)).toEqual(colors);
});

it("colors local slopes at street and regional scale without counting a visual bridge ramp", () => {
  const field = { ...grid, step: 30, at: (_x: number, y: number) => 450 + Math.max(0, y - 60) * 0.14 };
  const route = network([12, 0, 12, 120]);
  const bridge: Span = { osm: "bridge", layer: 1, kind: "bridge", p: [12, 10, 12, 35] };
  const mesh = createStreets(route, field, createRoadLevels(field, [bridge]), "slope");
  const region = overview(route, field);
  region.show("slope", 0.05, 15);
  for (const obj of [mesh, region.lines]) {
    const color = obj.geometry.getAttribute("color");
    const location = obj.geometry.getAttribute("position");
    const flat = new Set<string>(),
      steep = new Set<string>();
    for (let i = 0; i < color.count; i++) {
      const value = "#" + new Color().fromBufferAttribute(color, i).getHexString();
      if (!SLOPE_BUCKETS.some((b) => b.colour === value)) continue;
      const y = -location.getZ(i);
      if (y < 40) flat.add(value);
      if (y > 80) steep.add(value);
    }
    expect(flat).toEqual(new Set([slopeColour(0)]));
    expect(steep).toEqual(new Set([slopeColour(14)]));
    obj.geometry.dispose();
    obj.material.dispose();
  }
});

it("orients street level along the nearest segment, measuring clockwise from north", () => {
  const bend = [0, 0, 0, 12, 10, 12];
  expect(roadPoint(bend, { x: 1, y: 4 })).toMatchObject({ x: 0, y: 4, bearing: 0 });
  expect(roadPoint(bend, { x: 7, y: 9 })).toMatchObject({ x: 7, y: 12, bearing: 90 });
});

it("uses the same coordinates at regional zoom and hides tiny markers near street level", () => {
  const terrain = createField(grid, new Float32Array(9).fill(98));
  const roads = overview(network([0, 0, 0, 12, 10, 12]), terrain);
  const traffic = distantCars();
  roads.show("class", 0.05, 15);
  expect(roads.lines.visible).toBe(true);
  expect(roads.lines.geometry.getAttribute("position").count).toBe(4);
  traffic.update([["one", 0, 12, 35, 90, "c", -1]], terrain, 0.05, "paint");
  expect(traffic.dots.geometry.drawRange.count).toBe(1);
  expect([...traffic.dots.geometry.getAttribute("position").array.slice(0, 3)]).toEqual([0, 99, -12]);
  roads.show("class", 4, 58);
  traffic.update([], terrain, 4, "paint");
  expect(roads.lines.visible).toBe(false);
  expect(traffic.dots.visible).toBe(false);
  for (const obj of [roads.lines, traffic.dots]) {
    obj.geometry.dispose();
    obj.material.dispose();
  }
});

it("subdivides long street segments over a ridge and maps north to negative Z", () => {
  const terrain = createField(grid, Float32Array.of(0, 8, 0, 0, 8, 0, 0, 8, 0), false);
  const route = network([0, 12, 0, 12, 24, 12]);
  const mesh = createStreets(route, terrain, createRoadLevels(terrain, []), "class");
  const pos = mesh.geometry.getAttribute("position");
  const samples = new Set<number>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    samples.add(x);
    expect(z).toBeLessThan(0);
    const clearance = pos.getY(i) - terrain.at(x, -z);
    // Only the outer footway walls touch the terrain.
    if (Math.abs(z + 12) > 4.5) expect(clearance).toBeGreaterThanOrEqual(0);
    else expect(clearance).toBeGreaterThan(0);
    expect(clearance).toBeLessThan(1);
  }
  expect(samples.has(12)).toBe(true);
  expect(samples.size).toBeGreaterThan(3);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

it("keeps paint flush through a crest and dip between regular samples and shades opposing grades", () => {
  const row = [0, 2, 0, 1];
  const terrain = createField({ ...grid, step: 10, cols: 4 }, Float32Array.of(...row, ...row, ...row), false);
  const mesh = createStreets(network([0, 10, 29, 10]), terrain, createRoadLevels(terrain, []), "class");
  const pos = mesh.geometry.getAttribute("position");
  const color = mesh.geometry.getAttribute("color");
  const crossings = new Set<number>();
  const shades = new Set<number>();
  let whitePaint = false;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = -pos.getZ(i);
    if (Math.abs(y - 10) > 0.1) continue;
    expect(pos.getY(i) - terrain.at(x, y)).toBeCloseTo(0.31, 4);
    crossings.add(x);
    if (color.getX(i) > 0.5) whitePaint = true;
    else shades.add(color.getX(i));
  }
  expect(crossings.has(10)).toBe(true);
  expect(crossings.has(20)).toBe(true);
  expect(whitePaint).toBe(true);
  expect(shades.size).toBeGreaterThan(1);
  mesh.geometry.dispose();
  mesh.material.dispose();
});

it("joins a raised footway to the asphalt and terrain with vertical faces on both sides", () => {
  const terrain = createField(grid, new Float32Array(9));
  const mesh = createStreets(network([0, 12, 24, 12]), terrain, createRoadLevels(terrain, []), "class");
  const pos = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex()!;
  const walls = new Map<number, number>();
  for (let i = 0; i < index.count; i += 3) {
    const triangle = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    const y = -pos.getZ(triangle[0]!);
    if (!triangle.every((vertex) => -pos.getZ(vertex) === y)) continue;
    const heights = triangle.map((vertex) => pos.getY(vertex));
    walls.set(Math.round((y - 12) * 100), Math.max(...heights) - Math.min(...heights));
  }
  for (const side of [-1, 1]) {
    expect(walls.get(side * 320)).toBeCloseTo(0.15);
    expect(walls.get(side * 455)).toBeCloseTo(0.46);
  }
  mesh.geometry.dispose();
  mesh.material.dispose();
});

it("elevates the bridge deck and keeps a perpendicular road below it", () => {
  const terrain = createField(grid, new Float32Array(9));
  const bridge: Span = { osm: "b", layer: 1, kind: "bridge", p: [0, 12, 24, 12] };
  const levels = createRoadLevels(terrain, [bridge]);
  const top = (line: number[]) => {
    const mesh = createStreets(network(line), terrain, levels, "class");
    mesh.geometry.computeBoundingBox();
    const height = mesh.geometry.boundingBox!.max.y;
    mesh.geometry.dispose();
    mesh.material.dispose();
    return height;
  };
  expect(top(bridge.p)).toBeGreaterThan(3.6);
  expect(top([12, 0, 12, 24])).toBeLessThan(1);
});
