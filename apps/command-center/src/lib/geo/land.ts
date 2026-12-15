import * as THREE from "three";
import type { HeightField } from "./height";

// Elevations always come from the local height field. Colour is a cartographic treatment,
// using altitude, slope and exposure, without implying measured vegetation or parcels.
const valley = new THREE.Color(0xe0efdf);
const grass = new THREE.Color(0xc2d7ab);
const grove = new THREE.Color(0x8fb597);
const ochre = new THREE.Color(0xdfc9a2);
const stone = new THREE.Color(0xc2b5a5);
const blend = THREE.MathUtils.smoothstep;

function hash(x: number, y: number) {
  let seed = Math.imul(x, 0x1f1f1f1f) ^ Math.imul(y, 0x72e2a65b);
  seed = Math.imul(seed ^ (seed >>> 16), 0x45d9f3b);
  return ((seed ^ (seed >>> 16)) >>> 0) / 4294967296;
}

function patch(x: number, y: number, period = Infinity) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const a = blend(x - i, 0, 1);
  const b = blend(y - j, 0, 1);
  const right = i + 1 === period ? 0 : i + 1;
  const top = j + 1 === period ? 0 : j + 1;
  const bottomRow = hash(i, j) * (1 - a) + hash(right, j) * a;
  const topRow = hash(i, top) * (1 - a) + hash(right, top) * a;
  return bottomRow + b * (topRow - bottomRow);
}

/** A subtle repeating grain preserves surface detail at road level. Mipmaps fade it in the distance. */
function groundTexture() {
  const width = 256;
  const data = new Uint8Array(width * width * 4);
  for (let row = 0; row < width; row++) {
    for (let col = 0; col < width; col++) {
      const q = (row * width + col) * 4;
      const variation = 10 * patch(col / 32, row / 32, 8) + 7 * patch(col / 4, row / 4, 64);
      const shade = Math.floor(233 + variation + 5 * hash(col, row));
      data[q] = data[q + 1] = data[q + 2] = shade;
      data[q + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, width, width);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** SW–NE triangles match createField(). World Z points south, so these faces point upwards. */
function triangles(width: number, height: number) {
  const indices = new Uint16Array(width * height * 6);
  let p = 0;
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const sw = j * (width + 1) + i;
      const ne = sw + width + 2;
      indices[p++] = sw;
      indices[p++] = sw + 1;
      indices[p++] = ne;
      indices[p++] = sw;
      indices[p++] = ne;
      indices[p++] = ne - 1;
    }
  }
  return new THREE.BufferAttribute(indices, 1);
}

/** Shared material and index buffers, with independent frustum culling for each 3.36 km tile. */
export function createLand(field: HeightField): THREE.Group {
  const { x0, y0, cols, rows, step } = field;
  const land = new THREE.Group();
  land.name = "Taza elevation";
  const map = groundTexture();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, map });
  material.addEventListener("dispose", () => map.dispose());
  const elevations = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) elevations[j * cols + i] = field.at(x0 + i * step, y0 + j * step);
  }

  const tile = 112;
  const indexBuffers = new Map<number, THREE.BufferAttribute>();
  const tint = new THREE.Color();
  for (let south = 0; south < rows - 1; south += tile) {
    for (let west = 0; west < cols - 1; west += tile) {
      const width = Math.min(tile, cols - 1 - west);
      const height = Math.min(tile, rows - 1 - south);
      const count = (width + 1) * (height + 1);
      const vertices = new Float32Array(count * 3);
      const normals = new Int16Array(count * 3);
      const colours = new Uint8Array(count * 3);
      const uv = new Float32Array(count * 2);
      let vertex = 0;
      for (let j = south; j <= south + height; j++) {
        for (let i = west; i <= west + width; i++) {
          const q = j * cols + i;
          const x = x0 + i * step;
          const y = y0 + j * step;
          const z = elevations[q]!;
          const p = vertex * 3;
          vertices[p] = x;
          vertices[p + 1] = z;
          vertices[p + 2] = -y;
          uv[vertex * 2] = (0.8 * x - 0.6 * y) / 320;
          uv[vertex * 2 + 1] = (0.6 * x + 0.8 * y) / 320;
          vertex++;

          // Centred differences across tile boundaries avoid seams in sunlight and shadows.
          const left = elevations[i ? q - 1 : q]!;
          const right = elevations[i + 1 < cols ? q + 1 : q]!;
          const below = elevations[j ? q - cols : q]!;
          const above = elevations[j + 1 < rows ? q + cols : q]!;
          const dx = (right - left) / (i && i + 1 < cols ? 2 * step : step);
          const dy = (above - below) / (j && j + 1 < rows ? 2 * step : step);
          const slope2 = dx * dx + dy * dy;
          const length = 32767 / Math.sqrt(1 + slope2);
          normals[p] = -dx * length;
          normals[p + 1] = length;
          normals[p + 2] = dy * length;

          // Cooler north-facing slopes, dry sunny slopes and exposed rock on the steepest ridges.
          const variation = 0.64 * patch(x / 720, y / 720) + 0.36 * patch((x + y) / 210, (x - y) / 205);
          const hill = Math.max(blend(z, 460, 840), blend(slope2, 0.001, 0.06));
          const shelter = blend(variation - 0.85 * dy, 0.25, 0.87);
          const rock = blend(slope2, 0.08, 0.38);
          tint.copy(valley).lerp(grass, 0.12 * variation + 0.88 * hill);
          tint.lerp(grove, shelter * hill).lerp(ochre, (1 - shelter) * hill);
          tint.lerp(stone, rock * 0.85);
          // Slight contact shade in concave areas complements the scene's directional light.
          const shade = 1 - 0.12 * blend((left + right + above + below) / 4 - z, 0.1, 3.6);
          colours[p] = 255 * tint.r * shade;
          colours[p + 1] = 255 * tint.g * shade;
          colours[p + 2] = 255 * tint.b * shade;
        }
      }
      const key = width * (tile + 1) + height;
      const indices = indexBuffers.get(key) ?? triangles(width, height);
      indexBuffers.set(key, indices);
      const geometry = new THREE.BufferGeometry();
      geometry.setIndex(indices);
      geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3, true));
      geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3, true));
      geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      land.add(mesh);
    }
  }
  return land;
}
