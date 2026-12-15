import type { Street } from "../city";
import { roadPoint } from "../mapCamera";
import { signedGrade } from "./grade";
import type { HeightField } from "./height";

export const hillExample = { x: 8161.6, y: 5798.4, scale: 6, hill: true };
const radians = Math.PI / 180;
export function gradeLabel(degrees: number) {
  if (Math.abs(degrees) < 0.05) return "Level · 0°";
  const rise = 100 * Math.tan(Math.abs(degrees) * radians);
  return (degrees > 0 ? "Uphill" : "Downhill") + " · " + rise.toFixed(1) + "% (" + Math.abs(degrees).toFixed(1) + "°)";
}

// Use the local road tangent for the estimate, never camera tilt or the artificial bridge offsets.
export function gradeAt(road: Street, field: HeightField, x: number, y: number) {
  const p = roadPoint(road.p, { x, y });
  if (!p) return;
  const a = p.bearing * radians;
  const signed = signedGrade(field, p.x, p.y, Math.sin(a), Math.cos(a));
  const percent = Math.abs(signed);
  return {
    profile: streetProfile(road.p, field),
    x: p.x,
    y: p.y,
    up: p.bearing + (signed < 0 ? 180 : 0),
    percent,
    degrees: Math.atan(percent / 100) / radians,
    rise: (percent * field.step) / 100,
  };
}
export type Incline = ReturnType<typeof gradeAt>;

/** Trace the actual polyline in the road record, independent of which end points uphill. */
export function streetProfile(path: number[], field: HeightField) {
  if (path.length < 4) return;
  const samples: [number, number][] = [[0, field.at(path[0]!, path[1]!)]];
  let distance = 0;
  for (let j = 2; j < path.length; j += 2) {
    const x = path[j - 2]!,
      y = path[j - 1]!,
      dx = path[j]! - x,
      dy = path[j + 1]! - y;
    const run = Math.hypot(dx, dy),
      steps = Math.ceil(run / (field.step / 2));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      samples.push([distance + t * run, field.at(x + dx * t, y + dy * t)]);
    }
    distance += run;
  }
  if (distance < field.step) return;
  const min = Math.min(...samples.map((p) => p[1])),
    max = Math.max(...samples.map((p) => p[1]));
  // Keep metres the same size along both axes in the side view.
  const scale = Math.min(208 / distance, 36 / Math.max(1, max - min));
  const points = samples.map(
    ([d, z]) => [110 + (d - distance / 2) * scale, 22 - (z - (min + max) / 2) * scale] as const,
  );
  return { points, distance, low: min, high: max };
}
