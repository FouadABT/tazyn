import { PerspectiveCamera } from "three";
import { lerpAngle, VEHICLE_KINDS, type Vehicle } from "../cars";
import type { HeightField } from "./height";
import type { Viewpoint } from "./view";

const rad = Math.PI / 180;

export type Subject = { x: number; y: number; heading: number; id?: string; kind?: string };
export type FollowAngle = "Side" | "Wide" | "Behind";
export const subjectOf = ([id, x, y, , heading, kind]: Vehicle): Subject => ({ id, x, y, heading, kind });

/** A level horizon makes road pitch visible. Keep camera height independent of the vehicle's pitch. */
export function roadsideCamera(
  camera: PerspectiveCamera,
  field: HeightField,
  deck: (x: number, y: number, heading: number) => number,
) {
  let heading = 0,
    last: number | undefined;
  function frame(
    target: Subject,
    now: number,
    w: number,
    h: number,
    inset: number,
    instant = false,
    angle: FollowAngle = "Side",
  ): Viewpoint {
    const { x, y, kind } = target;
    // Ease through turns across north, without the lag of following a second position trajectory.
    const mix = last === undefined || instant ? 1 : 1 - Math.exp(-(now - last) / 180);
    heading = lerpAngle(heading, target.heading, mix);
    last = now;
    const wide = angle === "Wide",
      behind = angle === "Behind";
    const bearing = heading - (behind ? 0 : wide ? 64 : 90);
    const a = bearing * rad;
    const gap = w >= 870 ? inset : 0;
    const width = w - gap;
    const vehicle = kind ? (VEHICLE_KINDS[kind] ?? VEHICLE_KINDS.c!) : undefined;
    const span = vehicle
      ? wide
        ? Math.max(54, vehicle.dims[0] * 6)
        : behind
          ? Math.max(12, vehicle.dims[0] * 1.9)
          : Math.max(14, vehicle.dims[0] * 4.1)
      : 62;
    const scale = Math.min(width / span, h / (vehicle ? 9 : 23));
    const distance = Math.max(6, Math.max(width, h * 0.5) / (1.03 * scale));
    const cx = x - distance * Math.sin(a),
      cy = y - distance * Math.cos(a);
    const surface = deck(x, y, target.heading);
    const aim = surface + (vehicle ? vehicle.dims[2] * 0.45 : 0.45);
    // Stay above the near hillside while looking across the carriageway.
    const altitude = Math.max(
      aim + distance * (wide ? 0.32 : vehicle ? 0.185 : 0.24),
      field.at(cx, cy) + (behind ? 3.1 : 2.1),
    );
    const length = Math.hypot(distance, altitude - aim);
    camera.position.set(cx, altitude, -cy);
    camera.up.set(0, 1, 0);
    camera.lookAt(x, aim, -y);
    camera.near = 0.32;
    camera.far = 640;
    camera.fov = (2 * Math.atan(h / (2 * scale * length))) / rad;
    camera.aspect = w / h;
    // Center the subject between the search bar and the selection card.
    camera.setViewOffset(
      w,
      h,
      -gap / 2,
      h * ((w <= 695 ? 0.135 : h < 780 ? 0.115 : 0.045) - (behind && h > 810 ? 0.1 : 0)),
      w,
      h,
    );
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    return { x, y, bearing, pitch: Math.atan2(distance, altitude - aim) / rad, height: field.at(x, y), scale };
  }
  return frame;
}

/** Prefer a visible climb that continues ahead of the car, rather than a momentary reading at a crest. */
export function hillSubject(
  cars: Vehicle[],
  angles: Record<string, number>,
  field: HeightField,
  uphill?: boolean,
  exclude?: string,
) {
  let winner: Vehicle | undefined,
    best = -Infinity;
  for (const v of cars) {
    const [id, x, y, speed, heading, kind] = v;
    const angle = angles[id];
    if (angle === undefined || !Number.isFinite(angle) || id === exclude || speed < 5) continue;
    const sign = Math.sign(angle);
    const grade = Math.tan(Math.abs(angle) * rad);
    if (grade < 0.03 || (uphill !== undefined && sign > 0 !== uphill)) continue;
    const dx = Math.sin(heading * rad),
      dy = Math.cos(heading * rad);
    const base = field.at(x, y);
    const ahead = (run: number) => (sign * (field.at(x + dx * run, y + dy * run) - base)) / run;
    // A moderate speed keeps the grade on screen for longer. Cap the weight of noisy, steep terrain cells.
    const sustained = Math.min(0.16, grade, ahead(15), ahead(40), ahead(70));
    const score = Math.min(grade, 0.18) + 2.5 * sustained - Math.abs(speed - 19) * 0.004 - (kind === "m" ? 0.09 : 0);
    if (score > best) {
      best = score;
      winner = v;
    }
  }
  return winner;
}
