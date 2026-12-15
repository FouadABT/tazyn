import { expect, it } from "vitest";
import type { Street } from "../city";
import { gradeAt, gradeLabel, streetProfile } from "./incline";
import { createField } from "./height";

const field = createField(
  { x0: 0, y0: 0, cols: 3, rows: 3, step: 30 },
  Float32Array.of(0, 0, 0, 3, 3, 3, 6, 6, 6),
  false,
);
const avenue: Street = { p: [30, 0, 30, 60], n: "Avenue", l: [1, 1], k: "primary", v: 40, vs: 1, cap: 2000, ls: 1 };

it("preserves the rise to run ratio in the side view and follows bends", () => {
  const p = streetProfile([0, 0, 30, 0, 30, 60], field)!;
  expect(p.distance).toBe(90);
  expect(p.high - p.low).toBeCloseTo(6);
  const [x, y] = p.points[2]!,
    [endX, endY] = p.points.at(-1)!;
  expect((y - endY) / (endX - x)).toBeCloseTo(0.1);
  expect(streetProfile([0, 0, 5, 5], field)).toBeUndefined();
});

it("distinguishes percent grade, elevation and the road angle when looking either way", () => {
  for (const p of [avenue.p, [30, 60, 30, 0]]) {
    const slope = gradeAt({ ...avenue, p }, field, 32, 30)!;
    expect(slope.percent).toBeCloseTo(10);
    expect(slope.degrees).toBeCloseTo(5.71);
    expect(slope.up % 360).toBeCloseTo(0);
    expect(slope.rise).toBeCloseTo(3);
    expect(gradeLabel(slope.degrees)).toBe("Uphill · 10.0% (5.7°)");
    expect(gradeLabel(-slope.degrees)).toBe("Downhill · 10.0% (5.7°)");
  }
});
it("keeps level travel level on a cross-slope and converts a 30 degree angle to 57.7%", () => {
  expect(gradeLabel(gradeAt({ ...avenue, p: [0, 30, 60, 30] }, field, 30, 30)!.degrees)).toBe("Level · 0°");
  expect(gradeLabel(30)).toBe("Uphill · 57.7% (30.0°)");
  expect(gradeAt({ ...avenue, p: [30, 30, 30, 30] }, field, 30, 30)).toBeUndefined();
});
