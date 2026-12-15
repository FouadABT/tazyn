import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { paint, speedColour, VEHICLE_KINDS, type Vehicle } from "../cars";

const capacity = 4096;
const glass = 0x233f5b;
const tyre = 0x15202b;
const pearl = 0xf1f6fc;
const axleOffset = 0.32; // fraction of body length from centre to either axle
const halfTrack = (width: number) => width / 2 - 0.065;

/** Local axes are right, up, rear. Merge once so windows, wheels and lamps share a draw. */
function model(kind: string) {
  const [l, w, h] = VEHICLE_KINDS[kind]!.dims;
  const panels: THREE.BufferGeometry[] = [];
  const trim: THREE.BufferGeometry[] = [];
  function part(shape: THREE.BufferGeometry, x: number, y: number, z: number, colour?: number) {
    shape.translate(x, y, z);
    if (colour === undefined) return panels.push(shape);
    const rgb = new THREE.Color(colour);
    const attr = new THREE.BufferAttribute(new Float32Array(shape.getAttribute("position").count * 3), 3);
    for (let i = 0; i < attr.count; i++) attr.setXYZ(i, rgb.r, rgb.g, rgb.b);
    trim.push(shape.setAttribute("color", attr));
  }
  // Boxes sit on their lower face. Taper the upper corners for sloped windscreens and bonnets.
  function box(width: number, height: number, length: number, y: number, z = 0, colour?: number, x = 0, taper = 1) {
    const geometry = new THREE.BoxGeometry(width, height, length);
    if (taper < 1) {
      const p = geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * (0.65 + taper * 0.35), p.getY(i), p.getZ(i) * taper);
      }
      geometry.computeVertexNormals();
    }
    part(geometry, x, y + height / 2, z, colour);
  }

  const bike = kind === "m";
  const radius = bike ? 0.29 : Math.min(0.46, w * 0.18);
  for (const side of bike ? [0] : [-1, 1]) {
    for (const axle of [-1, 1]) {
      const x = side * halfTrack(w),
        z = axle * l * axleOffset;
      const wheel = new THREE.CylinderGeometry(radius, radius, 0.22, 12).rotateZ(Math.PI / 2);
      part(wheel, x, radius, z, tyre);
      for (const face of bike ? [-1, 1] : [side]) {
        const hub = new THREE.CircleGeometry(radius * 0.52, 10).rotateY((face * Math.PI) / 2);
        part(hub, x + face * 0.114, radius, z, 0xa9bac8);
      }
    }
  }
  if (bike) {
    box(0.34, 0.33, l * 0.8, 0.32, 0, tyre);
    box(w * 0.8, 0.5, 0.65, 0.57, 0, undefined, 0, 0.76);
    part(new THREE.SphereGeometry(0.2, 8, 5), 0, h - 0.2, -0.13, pearl);
    box(w, 0.09, 0.1, 0.82, -0.45, tyre);
  } else {
    box(w * 0.88, 0.2, l * 0.96, 0.17, 0, tyre);
    if (kind === "b") {
      box(w, h * 0.39, l, 0.29);
      box(w * 0.99, h * 0.39, l * 0.99, h * 0.39 + 0.29, 0, glass);
      for (let i = -2; i <= 2; i++) box(w, h * 0.39, 0.13, h * 0.39 + 0.29, (i * l) / 5);
      box(w, 0.24, l, h - 0.42);
      for (const z of [-0.24, 0.24]) box(w * 0.68, 0.18, l * 0.19, h - 0.18, z * l, pearl);
    } else if (kind === "k" || kind === "a" || kind === "v") {
      const split = l * 0.32;
      const cab = (split - l) / 2;
      box(w * 0.99, h * 0.43, l * 0.996, 0.3);
      box(w * 0.96, h * 0.28, split, 0.3 + h * 0.43, cab, glass, 0, 0.63);
      box(w * 0.84, 0.13, split * 0.66, 0.3 + h * 0.71, cab);
      box(w, h * 0.5, l - split, h * 0.5, split / 2, kind === "k" ? 0xcedbe8 : undefined);
      if (kind === "a") {
        // Steady two-colour light bar remains visible with reduced motion.
        box(w * 0.37, 0.16, 0.34, h, -l * 0.1, 0xff364d, -w * 0.19);
        box(w * 0.37, 0.16, 0.34, h, -l * 0.1, 0x1676ff, w * 0.19);
        box(w * 0.62, 0.03, 0.4, h, l * 0.22, 0xe83a48);
        box(0.4, 0.04, w * 0.62, h, l * 0.22, 0xe83a48);
      }
    } else {
      box(w, 0.6, l, 0.24, 0, undefined, 0, 0.94);
      box(w * 0.94, 0.56, l * 0.64, 0.84, l * 0.06, glass, 0, 0.58);
      // Match the glass taper, with a painted B-pillar just aft of the cabin centre.
      const pillar = l * 0.09;
      box(w * 0.954, 0.56, 0.155, 0.84, pillar, undefined, 0, 0.58);
      box(w * 0.8, 0.1, l * 0.38, 1.4, l * 0.06);
      for (const side of [-1, 1]) {
        const facing = (side * Math.PI) / 2;
        const seam = new THREE.PlaneGeometry(0.018, 0.53).rotateY(facing).rotateZ(side * 0.031);
        part(seam, side * w * 0.498, 0.56, pillar, 0x56636b);
        for (const z of [pillar - 0.24, l * 0.285]) {
          part(new THREE.PlaneGeometry(0.19, 0.045).rotateY(facing), side * w * 0.496, 0.72, z, 0x495861);
        }
        box(0.21, 0.11, 0.15, 0.86, -l * 0.174, glass, side * w * 0.497, 0.76);
      }
      box(0.46, 0.12, 0.052, 0.39, l * 0.492, pearl);
      if (kind === "t") box(w * 0.48, 0.19, 0.34, h, 0.14, 0xfff2a6);
    }
    for (const side of [-1, 1]) {
      box(w * 0.22, 0.17, 0.21, 0.53, -l / 2 + 0.08, 0xfff4cd, side * w * 0.33);
    }
  }
  return { panels: mergeGeometries(panels), trim: mergeGeometries(trim) };
}

/** Shared feathered contact patch, generated without a DOM canvas or external assets. */
function shadowMap() {
  const data = new Uint8Array(32 * 32 * 4).fill(255);
  for (let i = 0; i < 1024; i++) {
    const x = Math.max(0, Math.abs((i % 32) - 15.5) - 9);
    const y = Math.max(0, Math.abs(Math.floor(i / 32) - 15.5) - 10);
    data[i * 4 + 3] = 110 * Math.max(0, 1 - Math.hypot(x, y) / 5.5);
  }
  const texture = new THREE.DataTexture(data, 32, 32);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createFleet() {
  const group = new THREE.Group();
  const patch = shadowMap();
  const panels = new THREE.MeshLambertMaterial();
  const trim = new THREE.MeshLambertMaterial({ vertexColors: true });
  const lights = new THREE.MeshBasicMaterial();
  const shade = new THREE.MeshBasicMaterial({ map: patch, transparent: true, depthWrite: false, color: 0x102234 });
  const batches: THREE.InstancedMesh[] = [];
  function batch(name: string, geometry: THREE.BufferGeometry, material: THREE.Material) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false; // Instances move every frame, so a cached bounding sphere would go stale.
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    batches.push(mesh);
    return mesh;
  }
  const kinds = new Map(
    Object.keys(VEHICLE_KINDS).map((kind) => {
      const shape = model(kind);
      return [kind, { body: batch(kind, shape.panels, panels), detail: batch(kind + "-trim", shape.trim, trim) }];
    }),
  );
  const shadows = batch("shadows", new THREE.PlaneGeometry(1.34, 1.28).rotateX(-Math.PI / 2), shade);
  const lamps = batch(
    "tail-lights",
    mergeGeometries([-1, 1].map((side) => new THREE.BoxGeometry(0.22, 0.11, 0.05).translate(side * 0.32, 0.39, 0.48))),
    lights,
  );
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.87, 1, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x00c4a0, depthWrite: false }),
  );
  ring.matrixAutoUpdate = false;
  ring.visible = false;
  ring.name = "selection";
  group.add(ring);

  const matrix = new THREE.Matrix4();
  const forward = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const right = new THREE.Vector3();
  const dims = new THREE.Vector3();
  const colour = new THREE.Color();
  function update(
    cars: Vehicle[],
    elevation: (x: number, y: number, heading: number, id: string) => number,
    style: "speed" | "paint",
    scale: number,
    selected?: string,
    tracking?: string,
  ) {
    let pose: { id: string; speed: number; slope: number } | undefined;
    for (const mesh of batches) mesh.count = 0;
    ring.visible = false;
    const magnify = Math.max(1, Math.min(2.4, 10 / (4.5 * scale)));
    for (const [id, x, y, speed, heading, kind] of cars) {
      if (shadows.count === capacity) break;
      const { body, detail } = kinds.get(kind) ?? kinds.get("c")!;
      const spec = VEHICLE_KINDS[body.name]!;
      const [length, width, height] = spec.dims;
      const a = (heading * Math.PI) / 180;
      const s = Math.sin(a),
        c = Math.cos(a);
      const span = length + Math.min(length, 4.5) * (magnify - 1);
      // Fit a plane across the wheelbase, averaging the two tyres at each end. This also
      // smooths the change in angle when the first wheel crosses a terrain triangle edge.
      const run = span * axleOffset,
        track = halfTrack(width) * magnify;
      const dx = s * run,
        dy = c * run;
      const rx = c * track,
        ry = -s * track;
      const center = elevation(x, y, heading, id);
      const frontLeft = elevation(x + dx - rx, y + dy - ry, heading, id);
      const frontRight = elevation(x + dx + rx, y + dy + ry, heading, id);
      const rearLeft = elevation(x - dx - rx, y - dy - ry, heading, id);
      const rearRight = elevation(x - dx + rx, y - dy + ry, heading, id);
      const mean = (frontLeft + frontRight + rearLeft + rearRight) / 4;
      const grade = (frontLeft + frontRight - rearLeft - rearRight) / (4 * run);
      const bank = (frontRight + rearRight - frontLeft - rearLeft) / (4 * track);
      // Do not tilt across unrelated bridge decks if a probe lands on the road below.
      const sameLevel = Math.abs(mean - center) < 0.25;
      const pitch = sameLevel ? grade : 0;
      const roll = sameLevel ? bank : 0;
      if (id === tracking) pose = { id, speed, slope: THREE.MathUtils.radToDeg(Math.atan(pitch)) };
      // Preserve the reported horizontal heading. Orthogonal axes keep wheels round on combined slopes.
      forward.set(s, pitch, -c).normalize();
      normal.set(-s * pitch - c * roll, 1, c * pitch - s * roll).normalize();
      right.crossVectors(forward, normal);
      matrix.makeBasis(right, normal, forward.negate()).setPosition(x, sameLevel ? mean : center, -y);
      if (id === selected) {
        const r = span / 2 + 1.2;
        ring.matrix.copy(matrix).scale(dims.set(r, 1, r));
        ring.matrix.elements[13] += 0.08;
        ring.matrixWorldNeedsUpdate = ring.visible = true;
      }
      matrix.scale(dims.set(magnify, 1, span / length));
      const tint = style === "speed" ? speedColour(speed) : (spec.body ?? paint(id));
      body.setColorAt(body.count, colour.set(tint));
      body.setMatrixAt(body.count++, matrix);
      detail.setMatrixAt(detail.count++, matrix);
      matrix.scale(dims.set(width, height, length));
      lamps.setColorAt(lamps.count, colour.setHex(speed < 5 ? 0xff2838 : 0x9d2230));
      lamps.setMatrixAt(lamps.count++, matrix);
      // Only lift the transparent decal, keeping the tyres on the supplied asphalt surface.
      matrix.elements[13] = Math.max(matrix.elements[13], center) + 0.03;
      shadows.setMatrixAt(shadows.count++, matrix);
    }
    for (const mesh of batches) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      for (const attr of [mesh.instanceMatrix, mesh.instanceColor]) {
        if (!attr) continue;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, mesh.count * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
    return pose;
  }
  function dispose() {
    for (const mesh of batches) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    for (const material of [panels, trim, lights, shade, ring.material]) material.dispose();
    ring.geometry.dispose();
    patch.dispose();
    group.clear();
  }
  return { group, update, dispose };
}
