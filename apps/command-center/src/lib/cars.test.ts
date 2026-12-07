import { describe, expect, it } from "vitest";
import { type Proj, type Vehicle, interpolate, lerpAngle, paint, sx, sy, toWorld } from "./cars";

describe("2.5D car rendering helpers", () => {
  it("turns through the short way across north", () => {
    expect(lerpAngle(350, 10, 0.5)).toBeCloseTo(0, 6);
    expect(lerpAngle(10, 350, 0.5)).toBeCloseTo(0, 6);
    expect(lerpAngle(90, 180, 0.5)).toBeCloseTo(135, 6);
  });

  it("glides between frames, but never slides a teleported or new vehicle", () => {
    const prev = new Map<string, Vehicle>([
      ["a", ["a", 0, 0, 36, 90, "c", -1]],
      ["far", ["far", 0, 0, 0, 0, "b", -1]],
    ]);
    const curr: Vehicle[] = [
      ["a", 10, 0, 36, 90, "c", -1],
      ["far", 500, 0, 0, 0, "b", -1],
      ["new", 5, 5, 20, 0, "k", 2],
    ];
    const out = interpolate(prev, curr, 0.5);
    expect(out[0]![1]).toBeCloseTo(5);
    expect(out[1]![1]).toBe(500);
    expect(out[2]).toEqual(curr[2]);
    expect(out[0]!.slice(5)).toEqual(["c", -1]); // type and parking target survive interpolation
  });

  it("maps screen points back to the ground in the tilted view (hover works in 2.5D)", () => {
    const p: Proj = { scale: 2, ox: 100, oy: 400, k: Math.cos(0.9), lift: 2 * Math.sin(0.9) };
    const [x, y] = toWorld(p, sx(p, 123), sy(p, 45));
    expect(x).toBeCloseTo(123);
    expect(y).toBeCloseTo(45);
  });

  it("gives each vehicle a stable colour", () => {
    expect(paint("h07_12")).toBe(paint("h07_12"));
  });
});
