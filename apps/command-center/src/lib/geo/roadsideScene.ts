import * as T from "three";
import type { CityNetwork } from "../city";
import type { MapMode, StreetIndex } from "../roads";
import type { Geography, createRoadLevels } from "./height";
import { createBuildings } from "./buildings";
import { createStreets } from "./streets";
import type { Viewpoint } from "./view";

// Copy nearby tree instances from the existing city so the same trees remain in place as the camera moves.
function localTrees(trees: T.Group, x: number, y: number, radius: number) {
  const group = new T.Group();
  const m = new T.Matrix4(),
    tint = new T.Color();
  for (const source of trees.children) {
    if (!(source instanceof T.InstancedMesh)) continue;
    const ids: number[] = [];
    for (let i = 0; i < source.count; i++) {
      source.getMatrixAt(i, m);
      if (Math.abs(m.elements[12] - x) < radius && Math.abs(m.elements[14] + y) < radius) ids.push(i);
    }
    if (!ids.length) continue;
    const mesh = new T.InstancedMesh(source.geometry, source.material, ids.length);
    ids.forEach((id, i) => {
      source.getMatrixAt(id, m);
      mesh.setMatrixAt(i, m);
      if (source.instanceColor) {
        source.getColorAt(id, tint);
        mesh.setColorAt(i, tint);
      }
    });
    group.add(mesh);
  }
  return group;
}

/** The static city cache can't follow a moving camera. Draw a small neighborhood at full detail instead. */
export function roadsideScene(
  net: CityNetwork,
  data: Geography,
  levels: ReturnType<typeof createRoadLevels>,
  index: StreetIndex,
  trees: T.Group,
  release: (root: T.Object3D) => void,
) {
  const group = new T.Group(),
    geometry = new T.Group();
  const plane = new T.Plane();
  // Keep scenery behind the focus, so walls or a tree between the car and the lens don't fill the screen.
  const scenery = new T.Group();
  let canopy = new T.Group();
  let last: { x: number; y: number; mode: MapMode } | undefined;
  group.add(geometry, scenery);
  function clear() {
    release(geometry);
    scenery.remove(canopy);
    // Tree meshes borrow textures, materials and geometry from the complete city.
    canopy.children.forEach((m) => {
      if (m instanceof T.InstancedMesh) m.dispose();
    });
    canopy.clear();
    release(scenery);
    last = undefined;
  }
  function show(view: Viewpoint, mode: MapMode, visible: boolean) {
    const { x, y, bearing } = view;
    const a = (bearing * Math.PI) / 180;
    const dx = Math.sin(a),
      dy = Math.cos(a);
    plane.normal.set(dx, 0, -dy);
    plane.constant = -dx * x - dy * y - 2;
    scenery.visible = visible;
    if (last && last.mode === mode && Math.abs(last.x - x) < 85 && Math.abs(last.y - y) < 85) return;
    clear();
    const r = 310;
    const streets = index.streets.filter((_, i) => {
      const b = i * 4;
      return (
        index.boxes[b]! <= x + r &&
        index.boxes[b + 2]! >= x - r &&
        index.boxes[b + 1]! <= y + r &&
        index.boxes[b + 3]! >= y - r
      );
    });
    const junctions = net.junctions.filter((p) => Math.abs(p[0]! - x) < r && Math.abs(p[1]! - y) < r);
    const rows = data.footprints.buildings.filter((p) => Math.abs(p[1]! - x) < r && Math.abs(p[2]! - y) < r);
    const nearby = { ...net, streets, junctions };
    geometry.add(createStreets(nearby, data.field, levels, mode));
    canopy = localTrees(trees, x, y, r);
    scenery.add(createBuildings(rows, data.field, nearby), canopy);
    scenery.traverse((o) => {
      if (o instanceof T.Mesh) o.material.clippingPlanes = [plane];
    });
    last = { x, y, mode };
  }
  return { group, show, clear };
}
