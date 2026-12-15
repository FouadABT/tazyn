import * as T from "three";
import { Map as LibreMap, MercatorCoordinate, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import type { Geography } from "./height";
import type { FollowAngle } from "./roadside";
import { roadPoint, type Target } from "../mapCamera";
import { nearestStreet, type StreetIndex } from "../roads";

export type Viewpoint = {
  side?: "road" | "vehicle";
  angle?: FollowAngle;
  pose?: { id: string; speed: number; slope: number };
  pitch: number;
  bearing: number;
  scale: number;
  height: number;
  x: number;
  y: number;
};
export type NavAction =
  "closer" | "farther" | "north" | "downtown" | "region" | "lower" | "higher" | "left" | "right" | "street" | "bridge";
const radians = Math.PI / 180;
// Vite prebundles MapLibre into a separate directory in dev. Bundle its module worker locally too.
setWorkerUrl(workerUrl);
export function navigation(container: HTMLDivElement, data: Geography, inset: number, index: StreetIndex) {
  const ref = MercatorCoordinate.fromLngLat(data.anchor);
  const unit = ref.meterInMercatorCoordinateUnits();
  const coord = (x: number, y: number) =>
    new MercatorCoordinate(ref.x + (x - 7500) * unit, ref.y - (y - 5650) * unit).toLngLat();
  const zoom = (scale: number) => Math.log2(scale / (512 * unit));
  // Leave room for the nearest avenue below the center of tall views.
  const downtown = () =>
    container.clientHeight > 900
      ? { center: coord(7670, 5830), zoom: zoom(1.74), pitch: 71, bearing: -151 }
      : { center: coord(8120, 6112), zoom: zoom(1.83), pitch: 72, bearing: -133 };
  const map = new LibreMap({
    container,
    style: { version: 8, sources: {}, layers: [] },
    attributionControl: false,
    ...downtown(),
    maxPitch: 80,
    minZoom: zoom(0.038),
    maxZoom: zoom(24),
    maxBounds: [coord(-3600, -4000), coord(17200, 16300)],
    pixelRatio: 1,
    refreshExpiredTiles: false,
    hash: false,
    renderWorldCopies: false,
  });
  map.setVerticalFieldOfView(53);
  map
    .getCanvas()
    .setAttribute(
      "aria-label",
      "3D map of simulated traffic in Taza. Drag to pan. Right drag to orbit. Use arrow keys to move, plus and minus to zoom.",
    );
  const camera = new T.PerspectiveCamera();
  let gap = 0;
  function resize(left: number) {
    const next = container.clientWidth >= 870 ? left : 0;
    map.resize();
    if (gap !== next) {
      gap = next;
      map.setPadding({ left: gap, top: 0, right: 0, bottom: 0 });
    }
  }
  resize(inset);
  function sync(): Viewpoint {
    const center = MercatorCoordinate.fromLngLat(map.getCenter());
    const x = 7500 + (center.x - ref.x) / unit,
      y = 5650 - (center.y - ref.y) / unit;
    const w = Math.max(1, container.clientWidth),
      h = Math.max(1, container.clientHeight);
    const scale = 512 * 2 ** map.getZoom() * unit;
    const pitch = map.getPitch(),
      bearing = map.getBearing();
    const a = bearing * radians,
      b = pitch * radians;
    const fov = map.getVerticalFieldOfView();
    const distance = h / (2 * Math.tan(fov * radians * 0.5) * scale);
    const height = data.field.at(x, y);
    const cx = x - distance * Math.sin(a) * Math.sin(b),
      cy = y - distance * Math.cos(a) * Math.sin(b);
    const altitude = Math.max(height + distance * Math.cos(b), data.field.at(cx, cy) + 8);
    camera.position.set(cx, altitude, -cy);
    // Match the geographic camera's compass at all tilts, including a vertical overhead view.
    camera.up.set(Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b));
    camera.lookAt(x, height, -y);
    camera.near = Math.max(0.45, Math.min(40, distance * 0.012));
    camera.far = distance + 35000;
    camera.fov = fov;
    camera.aspect = w / h;
    camera.setViewOffset(w, h, -gap / 2, 0, w, h);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    return { x, y, pitch, bearing, scale, height };
  }
  const locate = (p: Target) =>
    map.jumpTo({ center: coord(p.x, p.y), zoom: zoom(p.scale), pitch: Math.min(58, map.getPitch()) });
  const lookAlong = (x: number, y: number, bearing: number) =>
    map.jumpTo({ center: coord(x, y), zoom: zoom(13), bearing, pitch: 79 });
  const navigate = (action: NavAction) => {
    const p = map.getPitch(),
      r = map.getBearing();
    const options = { duration: 280 };
    switch (action) {
      case "downtown":
        map.jumpTo(downtown());
        break;
      case "region": {
        const pixels = Math.min((container.clientWidth - gap) / 13900, container.clientHeight / 13000);
        map.jumpTo({ center: coord(6650, 5680), pitch: 12, bearing: 0, zoom: zoom(Math.max(0.038, pixels)) });
        break;
      }
      case "street": {
        const origin = sync();
        const road = nearestStreet(index, origin.x, origin.y, 65);
        const near = road && roadPoint(road.p, origin);
        // Look along the road, choosing the travel axis closest to the existing camera.
        const bearing = near ? near.bearing + (Math.cos((near.bearing - r) * radians) < 0 ? 180 : 0) : r;
        map.jumpTo({ center: near ? coord(near.x, near.y) : map.getCenter(), zoom: zoom(8), pitch: 69, bearing });
        break;
      }
      case "bridge": {
        const span = data.spans.find((s) => s.osm === "146832243");
        if (span) {
          const { p } = span;
          map.jumpTo({
            center: coord((p[0]! + p.at(-2)!) / 2, (p[1]! + p.at(-1)!) / 2),
            zoom: zoom(8),
            pitch: 72,
            bearing: -12,
          });
        }
        break;
      }
      case "north":
        map.resetNorth(options);
        break;
      case "right":
      case "left":
        map.rotateTo(r + (action === "right" ? 25 : -25), options);
        break;
      case "higher":
      case "lower":
        map.easeTo({ pitch: T.MathUtils.clamp(p + (action === "higher" ? -10 : 10), 0, 80), ...options });
        break;
      case "closer":
      case "farther":
        map.zoomTo(map.getZoom() + (action === "closer" ? 0.75 : -0.75), options);
        break;
    }
  };
  return { camera, map, sync, resize, locate, navigate, lookAlong };
}
