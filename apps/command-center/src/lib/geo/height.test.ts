// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createField, createRoadLevels, type Grid, type Span } from "./height";

const grid = { x0: -10, y0: 20, step: 4, cols: 2, rows: 2 };

describe("Terrain sampling", () => {
  it("samples both triangles in the central cell of the bundled Taza elevation grid", async () => {
    const { readFile } = await vi.importActual<{ readFile: (url: URL) => Promise<Uint8Array> }>("node:fs/promises");
    const data = (name: string) => readFile(new URL(`../../../public/taza/${name}`, import.meta.url));
    const meta: Grid = JSON.parse(new TextDecoder().decode(await data("terrain.json")));
    const bytes = await data("terrain.bin");
    const heights = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    const field = createField(meta, heights, false);
    // SW corner at column 500, row 500, followed by points on opposite sides of the diagonal.
    expect(field.at(6660, 6060)).toBeCloseTo(436.9357, 3);
    expect(field.at(6667.5, 6082.5)).toBeCloseTo(440.2188, 3);
    expect(field.at(6682.5, 6067.5)).toBeCloseTo(439.6495, 3);
  });

  it("uses the SW–NE mesh edge and clamps both axes independently at the field boundary", () => {
    const field = createField(grid, Float32Array.of(0, 10, 20, 100));
    expect(field.at(-8, 22)).toBe(50);
    expect(field.at(-6, 24)).toBe(100);
    expect(field.at(-8, 1000)).toBe(60);
    expect(field.at(1000, 22)).toBe(55);
    expect(field.at(-1000, -1000)).toBe(0);
  });

  it("filters only interior samples in one pass without modifying raw readings", () => {
    const raw = new Float32Array(12);
    raw[5] = 80;
    raw[0] = 40;
    const field = createField({ ...grid, cols: 4, rows: 3 }, raw);
    expect(field.at(-6, 24)).toBe(40);
    expect(field.at(-2, 24)).toBe(10);
    expect(field.at(-10, 20)).toBe(40);
    expect(raw[5]).toBe(80);
    expect(raw[6]).toBe(0);
  });

  it("rejects truncated, non-finite and degenerate grids before sampling", () => {
    expect(() => createField(grid, new Float32Array(3))).toThrow(/incomplete/);
    expect(() => createField(grid, Float32Array.of(0, 0, NaN, 0))).toThrow(/incomplete/);
    expect(() => createField({ ...grid, step: 0 }, new Float32Array(4))).toThrow(/incomplete/);
    expect(() => createField({ ...grid, cols: 1 }, new Float32Array(2))).toThrow(/incomplete/);
  });
});

const flat = createField(grid, new Float32Array(4).fill(100));
const bridge: Span = { osm: "b", kind: "bridge", layer: 1, p: [0, 0, 20, 0] };
const tunnel: Span = { osm: "t", kind: "tunnel", layer: -1, p: [10, -10, 10, 10] };

describe("Road levels", () => {
  it("rejects a degenerate crossing before it can corrupt the road geometry", () => {
    expect(() => createRoadLevels(flat, [{ ...bridge, p: [4, 1, 4, 1] }])).toThrow(/Invalid Taza crossing/);
  });

  it("separates perpendicular routes by SUMO heading, including reverse travel", () => {
    const { vehicle } = createRoadLevels(flat, [bridge, tunnel]);
    for (const heading of [90, 270]) expect(vehicle(10, 0, heading)).toBeCloseTo(103.31);
    for (const heading of [0, 180]) expect(vehicle(10, 0, heading)).toBeCloseTo(95.51);
    expect(vehicle(10, 0, 45)).toBeCloseTo(100.31);
  });

  it("tapers both approaches back to ground, leaving crossing and adjacent streets at grade", () => {
    const { offset } = createRoadLevels(flat, [bridge]);
    expect(offset(10, 0, 0, 1)).toBe(0);
    expect(offset(10, 9, 1, 0)).toBe(0);
    expect(offset(10, -9, 1, 0)).toBe(0);
    // A 20 m span rises 3 m, with 36 m approaches on either side.
    expect(offset(0, 0, 1, 0)).toBeCloseTo(3);
    expect(offset(20, 0, -1, 0)).toBeCloseTo(3);
    expect(offset(-9, 0, 1, 0)).toBeCloseTo(2.53125);
    expect(offset(-18, 0, 1, 0)).toBeCloseTo(1.5);
    expect(offset(38, 0, -1, 0)).toBeCloseTo(1.5);
    expect(offset(-36, 0, 1, 0)).toBe(0);
    expect(offset(56, 0, -1, 0)).toBe(0);
  });

  it("prefers the closest parallel span and caps the rise of long bridges", () => {
    const other = { ...bridge, osm: "b2", p: [0, 6, 100, 6] };
    for (const spans of [
      [bridge, other],
      [other, bridge],
    ]) {
      const { offset } = createRoadLevels(flat, spans);
      expect(offset(5, 5, 1, 0)).toBeCloseTo(5.2);
      expect(offset(5, 2, 1, 0)).toBeCloseTo(3);
    }
  });
});
