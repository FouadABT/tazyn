import type { HeightField } from "./height";

// Sample one terrain cell (30 m in Taza) along the local road direction. This is a
// ground estimate. The decorative bridge and tunnel ramps never enter the calculation.
export function signedGrade(field: HeightField, x: number, y: number, dx: number, dy: number): number {
  const length = Math.hypot(dx, dy);
  if (!length) return 0;
  const half = field.step / (2 * length);
  const ahead = field.at(x + dx * half, y + dy * half);
  const behind = field.at(x - dx * half, y - dy * half);
  return (100 * (ahead - behind)) / field.step;
}

/** Absolute percent grade, independent of the direction of the street geometry. */
export function roadGrade(field: HeightField, x: number, y: number, dx: number, dy: number): number {
  return Math.abs(signedGrade(field, x, y, dx, dy));
}

export const SLOPE_BUCKETS = [
  { below: 3, colour: "#80949c", label: "0–3%" },
  { below: 6, colour: "#d49a24", label: "3–6%" },
  { below: 10, colour: "#db5928", label: "6–10%" },
  { below: Infinity, colour: "#92204c", label: "≥10%" },
] as const;

export function slopeColour(percent: number): string {
  return SLOPE_BUCKETS.find((b) => percent < b.below)!.colour;
}
