import { afterEach, describe, expect, it } from "vitest";
import { Color, InstancedMesh, Matrix4, Vector3 } from "three";
import { paint, speedColour, VEHICLE_KINDS, type Vehicle } from "../cars";
import { createFleet } from "./vehicles";

const car: Vehicle = ["car1", 42, 120, 35, 0, "c", -1];
const flat = () => 0;
let fleet: ReturnType<typeof createFleet>;

function batch(name: string) {
  return fleet.group.getObjectByName(name) as InstancedMesh;
}

function pose(name = "c") {
  const matrix = new Matrix4();
  batch(name).getMatrixAt(0, matrix);
  return matrix;
}

afterEach(() => fleet.dispose());

describe("instanced city vehicles", () => {
  it("maps SUMO north, east, south and west into the world without mirroring", () => {
    fleet = createFleet();
    for (const [i, [x, z]] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ].entries()) {
      fleet.update([[car[0], 42, 120, 35, i * 90, "c", -1]], flat, "paint", 4);
      const m = pose();
      const nose = new Vector3(0, 0, -1).transformDirection(m);
      expect(nose.x).toBeCloseTo(x!);
      expect(nose.z).toBeCloseTo(z!);
      expect(m.determinant()).toBeCloseTo(1);
      expect(m.elements[12]).toBe(42);
      expect(m.elements[14]).toBe(-120);
    }
  });

  it.each([0, 90, 180, 270, 32.6, 207.8])("points the nose along the signed grade at %s degrees", (heading) => {
    fleet = createFleet();
    const angle = (heading * Math.PI) / 180;
    const grade = 0.04 * Math.sin(angle) + 0.12 * Math.cos(angle);
    fleet.update([[car[0], 42, 120, 35, heading, "c", -1]], (x, y) => x * 0.04 + y * 0.12, "paint", 3);
    const m = pose();
    const nose = new Vector3(0, 0, -1).transformDirection(m);
    expect(nose.y / Math.hypot(nose.x, nose.z)).toBeCloseTo(grade, 6);
    expect(nose.x * Math.cos(angle) + nose.z * Math.sin(angle)).toBeCloseTo(0, 6);
    expect(m.determinant()).toBeCloseTo(1, 6);
    const up = new Vector3(0, 1, 0).transformDirection(m);
    expect(up.x / up.y).toBeCloseTo(-0.04, 6);
    expect(up.z / up.y).toBeCloseTo(0.12, 6);
  });

  it.each([1, 5])("places every tyre and the shadow on the road plane at scale %s", (scale) => {
    fleet = createFleet();
    const surface = (x: number, y: number) => 455 + x * 0.06 - y * 0.11;
    const cars: Vehicle[] = Object.keys(VEHICLE_KINDS).map((kind) => [kind, 42, 120, 35, 147, kind, -1]);
    fleet.update(cars, surface, "paint", scale);
    for (const [kind] of cars) {
      const trim = kind + "-trim";
      const points = batch(trim).geometry.getAttribute("position");
      const matrix = pose(trim);
      const wheels = new Set<string>();
      for (let i = 0; i < points.count; i++) {
        if (Math.abs(points.getY(i)) > 1e-5) continue;
        const p = new Vector3().fromBufferAttribute(points, i);
        wheels.add((kind === "m" ? "" : Math.sign(p.x)) + "/" + Math.sign(p.z));
        p.applyMatrix4(matrix);
        expect(p.y).toBeCloseTo(surface(p.x, -p.z), 4);
      }
      expect(wheels.size).toBe(kind === "m" ? 2 : 4);
    }
    const shadow = pose("shadows");
    for (const x of [-0.5, 0.5]) {
      for (const z of [-0.5, 0.5]) {
        const p = new Vector3(x, 0, z).applyMatrix4(shadow);
        expect(p.y - surface(p.x, -p.z)).toBeCloseTo(0.03, 4);
      }
    }
  });

  it.each([-30, 30])("keeps a continuous synthetic %s degree grade visible at the wheelbase", (degrees) => {
    fleet = createFleet();
    const grade = Math.tan((degrees * Math.PI) / 180);
    const reading = fleet.update([car], (_x, y) => y * grade, "paint", 10, undefined, car[0]);
    const nose = new Vector3(0, 0, -1).transformDirection(pose());
    expect(nose.y / -nose.z).toBeCloseTo(grade, 5);
    expect(reading?.slope).toBeCloseTo(degrees);
    expect(reading?.speed).toBe(car[3]);
  });

  it("stays level on a bridge when a wheel probe touches the road underneath", () => {
    fleet = createFleet();
    fleet.update([car], (x) => (x > car[1] + 0.5 ? 10 : 15), "paint", 4);
    expect(pose().elements[13]).toBeCloseTo(15);
    expect(new Vector3(0, 1, 0).transformDirection(pose()).y).toBeCloseTo(1);
  });

  it("magnifies the footprint at district zoom, keeps height and updates selection and speed tint", () => {
    fleet = createFleet();
    fleet.update([car], flat, "paint", 1, car[0]);
    const size = new Vector3().setFromMatrixScale(pose());
    expect(size.z * 4.5).toBeCloseTo(10);
    expect(size.y).toBeCloseTo(1);
    const colour = new Color();
    batch("c").getColorAt(0, colour);
    expect(colour.getHexString()).toBe(paint(car[0]).slice(1));
    const ring = fleet.group.getObjectByName("selection")!;
    expect(ring.visible).toBe(true);
    fleet.update([car], flat, "speed", 4);
    batch("c").getColorAt(0, colour);
    expect(colour.getHexString()).toBe(speedColour(car[3]).slice(1));
    expect(ring.visible).toBe(false);
  });

  it("reuses batches for all vehicle types and clears old instances", () => {
    fleet = createFleet();
    const cars: Vehicle[] = Object.keys(VEHICLE_KINDS).map((kind) => [kind, 0, 0, 0, 0, kind, -1]);
    fleet.update(cars, flat, "paint", 1);
    for (const [id] of cars) expect(batch(id).count).toBe(1);
    expect(batch("shadows").count).toBe(cars.length);
    expect(fleet.group.children.length).toBeLessThanOrEqual(17);
    fleet.update([], flat, "paint", 1);
    expect(fleet.group.children.every((mesh) => !mesh.visible)).toBe(true);
  });
});
