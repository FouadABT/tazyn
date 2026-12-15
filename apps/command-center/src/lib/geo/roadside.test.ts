// @vitest-environment node
import { expect, it } from "vitest";
import { PerspectiveCamera, Vector3, Matrix4, type InstancedMesh } from "three";
import type { Vehicle } from "../cars";
import { createRoadLevels } from "./height";
import { createFleet } from "./vehicles";
import { hillSubject, roadsideCamera, subjectOf } from "./roadside";
import { pixel } from "./labels";

const field = { x0: 0, y0: 0, cols: 8, rows: 8, step: 30, at: (_x: number, y: number) => 450 + 0.13 * y };
const levels = createRoadLevels(field, []);
const uphill: Vehicle = ["climb", 42, 30, 27, 0, "c", -1];
const downhill: Vehicle = ["drop", 42, 90, 29, 180, "t", -1];

it.each([uphill, downhill].map((car) => ({ car })))(
  "projects the nose and the road in the same direction for $car.0",
  ({ car }) => {
    const camera = new PerspectiveCamera();
    const frame = roadsideCamera(camera, field, levels.vehicle);
    const fleet = createFleet();
    const { x, y, heading } = subjectOf(car);
    for (const [w, h, inset] of [
      [1215, 1290, 348],
      [1440, 760, 348],
      [390, 740, 0],
    ] as const) {
      const view = frame(subjectOf(car), 0, w, h, inset);
      fleet.update([car], levels.vehicle, "paint", view.scale);
      const m = new Matrix4();
      (fleet.group.getObjectByName(car[5]) as InstancedMesh).getMatrixAt(0, m);
      const end = (z: number) => {
        const p = new Vector3(0, 0.7, z).applyMatrix4(m);
        return pixel(camera, w, h, p.x, -p.z, p.y)!;
      };
      const front = end(-2),
        rear = end(2);
      expect(front.x - rear.x).toBeGreaterThan((w - inset) * 0.18);
      const sign = heading === 0 ? 1 : -1;
      expect(sign * (rear.y - front.y)).toBeGreaterThan((front.x - rear.x) * 0.11);
      const road = (dir: number) =>
        pixel(camera, w, h, x, y + dir * sign * 4, levels.vehicle(x, y + dir * sign * 4, heading))!;
      expect((road(-1).y - road(1).y) * sign).toBeGreaterThan(0);
      const level = pixel(camera, w, h, x, y + 4, levels.vehicle(x, y, heading))!;
      expect(level.y).toBeCloseTo(pixel(camera, w, h, x, y, levels.vehicle(x, y, heading))!.y);
      expect(front.x).toBeLessThan(w);
      expect(rear.x).toBeGreaterThan(inset);
    }
    fleet.dispose();
  },
);
it("keeps the target framed through a north crossing, uses the shortest turn and supports wide and rear views", () => {
  const camera = new PerspectiveCamera();
  const frame = roadsideCamera(camera, field, levels.vehicle);
  const target = subjectOf(uphill);
  frame({ ...target, heading: 359 }, 0, 1200, 800, 0);
  const turn = frame({ ...target, heading: 1 }, 100, 1200, 800, 0);
  expect(Math.abs(Math.cos((turn.bearing * Math.PI) / 180))).toBeLessThan(0.02);
  const wide = frame(target, 200, 1200, 800, 0, true, "Wide");
  expect(wide.bearing).toBe(-64);
  expect(wide.scale).toBeLessThan(turn.scale * 0.5);
  const behind = frame(target, 300, 1200, 800, 0, true, "Behind");
  expect(behind.bearing).toBe(0);
  expect(camera.position.x).toBeCloseTo(target.x);
  expect(-camera.position.z).toBeLessThan(target.y);
  expect(camera.position.y).toBeGreaterThan(field.at(camera.position.x, -camera.position.z));
});
it("keeps the road in view with no traffic and aims across the slope", () => {
  const camera = new PerspectiveCamera();
  const frame = roadsideCamera(camera, field, levels.vehicle);
  const target = { x: 30, y: 45, heading: 0 };
  const view = frame(target, 0, 1300, 900, 348);
  expect(view.bearing).toBe(-90);
  const heights = [25, 65].map((y) => pixel(camera, 1300, 900, target.x, y, levels.vehicle(target.x, y, 0))!);
  expect(heights[0]!.y - heights[1]!.y).toBeGreaterThan(70);
});
it("picks a sustained hill over a crest and skips stopped, level, unknown and already followed cars", () => {
  const stopped: Vehicle = ["stopped", 0, 0, 2, 0, "v", -1];
  const crest: Vehicle = ["crest", 0, 95, 23, 0, "c", -1];
  const roads = { ...field, at: (x: number, y: number) => field.at(x, Math.min(100, y)) };
  const cars = [stopped, crest, uphill, downhill];
  const angles = { climb: 7, drop: -7, stopped: 12, crest: 9 };
  expect(hillSubject(cars, angles, roads, true)).toBe(uphill);
  expect(hillSubject(cars, angles, roads, false)).toBe(downhill);
  expect(hillSubject(cars, angles, roads, true, "climb")).toBe(crest);
  expect(hillSubject(cars, { climb: 0, stopped: 12 }, roads)).toBeUndefined();
});
