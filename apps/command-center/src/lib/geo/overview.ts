import * as T from "three";
import type { Vehicle } from "../cars";
import { speedColour } from "../cars";
import type { CityNetwork } from "../city";
import { streetStyle, type MapMode } from "../roads";
import { roadGrade, slopeColour } from "./grade";
import type { HeightField } from "./height";
import type { CarStyle } from "../trafficPaint";

// A road or car can be a fraction of a pixel at regional zoom. Draw the same paths and live
// locations with a minimum screen footprint there, switching to physical meshes up close.
export function overview(net: CityNetwork, field: HeightField) {
  const positions: number[] = [];
  const widths: number[] = [];
  for (const street of net.streets) {
    const p = street.p;
    const first = positions.length;
    for (let i = 2; i < p.length; i += 2) {
      // Long straight roads can climb and descend within a single OSM segment.
      const x0 = p[i - 2]!, y0 = p[i - 1]!;
      const dx = p[i]! - x0, dy = p[i + 1]! - y0;
      const steps = Math.ceil(Math.hypot(dx, dy) / 15);
      for (let j = 0; j < steps; j++) {
        for (const t of [j / steps, (j + 1) / steps]) {
          const x = x0 + dx * t, y = y0 + dy * t;
          positions.push(x, field.at(x, y) + 1, -y);
        }
      }
    }
    widths.push((positions.length - first) / 3);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  const colors = new T.Float32BufferAttribute(positions.length, 3);
  geo.setAttribute("color", colors);
  const lines = new T.LineSegments(
    geo,
    new T.LineBasicMaterial({ vertexColors: true, transparent: true, fog: false, depthWrite: false, depthTest: false }),
  );
  lines.renderOrder = 10;
  let last: MapMode | undefined;
  const tint = new T.Color();
  function show(mode: MapMode, scale: number, pitch: number) {
    const opacity = (1 - T.MathUtils.smoothstep(scale, 0.095, 0.3)) * (1 - T.MathUtils.smoothstep(pitch, 43, 65));
    lines.visible = opacity > 0;
    lines.material.opacity = opacity;
    if (!lines.visible || last === mode) return;
    last = mode;
    if (mode === "slope") {
      for (let i = 0; i < positions.length; i += 6) {
        const x = positions[i]!, y = -positions[i + 2]!;
        const dx = positions[i + 3]! - x, dy = -positions[i + 5]! - y;
        tint.set(slopeColour(roadGrade(field, x + dx / 2, y + dy / 2, dx, dy)));
        colors.setXYZ(i / 3, tint.r, tint.g, tint.b);
        colors.setXYZ(i / 3 + 1, tint.r, tint.g, tint.b);
      }
      colors.needsUpdate = true;
      return;
    }
    let cursor = 0;
    for (const [idx, street] of net.streets.entries()) {
      const main = /primary|secondary|trunk|motorway/.test(street.k);
      tint.set(mode === "class" ? (main ? "#355158" : "#81938e") : streetStyle(street, mode, 1).colour);
      for (let j = 0; j < widths[idx]!; j++) colors.setXYZ(cursor++, tint.r, tint.g, tint.b);
    }
    colors.needsUpdate = true;
  }
  return { lines, show };
}

export function distantCars() {
  const geo = new T.BufferGeometry();
  const dots = new T.Points(
    geo,
    new T.PointsMaterial({
      size: 4.5,
      vertexColors: true,
      depthTest: false,
      depthWrite: false,
      sizeAttenuation: false,
      fog: false,
      transparent: true,
    }),
  );
  dots.frustumCulled = false;
  const tint = new T.Color();
  function update(cars: Vehicle[], field: HeightField, scale: number, style: CarStyle, selected?: string) {
    dots.visible = scale < 0.62 && cars.length > 0;
    if (!dots.visible) return;
    dots.material.opacity = 1 - T.MathUtils.smoothstep(scale, 0.28, 0.62);
    if (!geo.hasAttribute("position") || geo.getAttribute("position").count < cars.length) {
      geo.dispose();
      const size = Math.max(1024, cars.length * 2);
      for (const attribute of ["position", "color"])
        geo.setAttribute(attribute, new T.Float32BufferAttribute(size * 3, 3).setUsage(T.DynamicDrawUsage));
    }
    const points = geo.getAttribute("position"),
      color = geo.getAttribute("color");
    for (const [i, [id, x, y, speed]] of cars.entries()) {
      points.setXYZ(i, x, field.at(x, y) + 1, -y);
      tint.set(id === selected ? "#ffd700" : style === "speed" ? speedColour(speed) : "#007769");
      color.setXYZ(i, tint.r, tint.g, tint.b);
    }
    points.needsUpdate = color.needsUpdate = true;
    geo.setDrawRange(0, cars.length);
  }
  return { dots, update };
}
