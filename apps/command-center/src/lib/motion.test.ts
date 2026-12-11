import { describe, expect, it } from "vitest";
import { detectMotion, newMotionState, toGray } from "./motion";

const W = 60;
const H = 40;
const frame = (blobs: [number, number, number, number][]): Uint8Array => {
  const g = new Uint8Array(W * H).fill(90);
  for (const [x, y, w, h] of blobs) for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) g[yy * W + xx] = 220;
  return g;
};

describe("motion detection", () => {
  it("reports nothing on the first frame and on a still scene", () => {
    const st = newMotionState(W, H);
    expect(detectMotion(st, frame([[10, 10, 6, 4]])).boxes).toEqual([]);
    expect(detectMotion(st, frame([[10, 10, 6, 4]])).boxes).toEqual([]); // a parked vehicle is not motion
  });

  it("finds each moving object once, roughly where it is", () => {
    const st = newMotionState(W, H);
    detectMotion(st, frame([]));
    const { boxes } = detectMotion(st, frame([[10, 10, 6, 4], [40, 25, 6, 4]]));
    expect(boxes).toHaveLength(2);
    const b = boxes.find((q) => q.x0 < 0.4)!;
    expect(b.x0 * W).toBeGreaterThanOrEqual(8);
    expect(b.x1 * W).toBeLessThanOrEqual(18);
    expect(b.y0 * H).toBeGreaterThanOrEqual(8);
    expect(b.y1 * H).toBeLessThanOrEqual(16);
  });

  it("ignores single-pixel noise and a whole-picture change (camera moved)", () => {
    const st = newMotionState(W, H);
    detectMotion(st, frame([]));
    expect(detectMotion(st, frame([[5, 5, 1, 1]])).boxes).toEqual([]);
    const all = detectMotion(st, new Uint8Array(W * H).fill(250));
    expect(all.boxes).toEqual([]);
    expect(all.coverage).toBeGreaterThan(0.9);
  });

  it("converts RGBA to grey", () => {
    const out = toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), new Uint8Array(2));
    expect(out[0]).toBeGreaterThan(250);
    expect(out[1]).toBe(0);
  });
});
