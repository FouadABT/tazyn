import * as T from "three";
import type { CityNetwork, CitySnapshot } from "../city";
import { mapLabel } from "../mapCamera";
import { headAspect, groupAspect, drawSignalHead } from "../signals";
import { drawSign, type Sign } from "../signs";
import type { Layers } from "../trafficPaint";
import type { RoadPreview } from "../roadStudy";
import type { HeightField } from "./height";
import type { Viewpoint } from "./view";
import { drawStudyOverlay } from "./studyOverlay";

const point = new T.Vector3();
export function pixel(camera: T.Camera, w: number, h: number, x: number, y: number, z: number) {
  point.set(x, z, -y).project(camera);
  if (point.z > 1 || point.z < -1 || Math.abs(point.x) > 1.06 || Math.abs(point.y) > 1.1) return;
  return { x: ((1 + point.x) * w) / 2, y: ((1 - point.y) * h) / 2 };
}

export function drawLabels(
  g: CanvasRenderingContext2D,
  camera: T.Camera,
  w: number,
  h: number,
  net: CityNetwork,
  field: HeightField,
  view: Viewpoint,
  snap: CitySnapshot | null,
  layers: Layers,
  signs: Sign[],
  marker?: { x: number; y: number; name?: string },
  inset = 0,
  roadStudy?: RoadPreview,
) {
  g.clearRect(0, 0, w, h);
  const used: { x: number; y: number; dx: number }[] = [];
  function label(text: string, x: number, y: number, kind: "junction" | "road" | "place" | "parking" | "pin") {
    if (!text || x < 8 || x > w - 8 || y < 14 || y > h - 12) return;
    const badge = kind === "junction" || kind === "parking" || kind === "pin";
    g.font = (badge ? "750 11px" : "650 12px") + " 'Manrope Variable', sans-serif";
    const dx = g.measureText(text).width / 2 + (badge ? 11 : 2);
    if (kind !== "pin") {
      const left = w >= 870 && y < 560 ? inset : 8;
      const right = y > h - 530 && y < h - 86 ? 70 : 8;
      if (x - dx < left || x + dx > w - right || y < (w <= 695 ? 124 : 76)) return;
    }
    if (used.some((a) => Math.abs(a.y - y) < 34 && Math.abs(a.x - x) < a.dx + dx + 12)) return;
    used.push({ x, y, dx });
    g.save();
    g.textAlign = "center";
    g.lineJoin = "round";
    if (badge) {
      g.fillStyle = kind === "parking" ? "#235682" : kind === "pin" ? "#087668" : "#163a3bee";
      g.beginPath();
      g.roundRect(x - dx, y - 13, dx * 2, 26, 8);
      g.fill();
      g.beginPath();
      g.moveTo(x - 5, y + 12);
      g.lineTo(x, y + 18);
      g.lineTo(x + 5, y + 12);
      g.fill();
      g.fillStyle = "white";
    } else {
      g.strokeStyle = "rgba(255,255,255,.96)";
      g.lineWidth = 3.6;
      g.strokeText(text, x, y + 4);
      g.fillStyle = kind === "road" ? "#34474e" : "#166253";
    }
    g.fillText(text, x, y + 4);
    g.restore();
  }
  function project(x: number, y: number, dy = 1) {
    if (Math.hypot(x - view.x, y - view.y) > Math.min(11500, (1.28 * Math.max(w, h)) / view.scale)) return;
    return pixel(camera, w, h, x, y, field.at(x, y) + dy);
  }
  if (layers.population) {
    const max = Math.max(1, ...net.population.cells.map((c) => c[2]));
    for (const [x, y, n] of net.population.cells) {
      const p = project(x, y);
      if (!p) continue;
      g.fillStyle = "rgba(128,62,195," + (0.08 + 0.4 * Math.sqrt(n / max)) + ")";
      g.beginPath();
      g.arc(p.x, p.y, Math.min(85, net.population.cell_m * 0.48 * view.scale), 0, 2 * Math.PI);
      g.fill();
    }
  }
  if (roadStudy) used.push(...drawStudyOverlay(g, roadStudy, project, w, h, inset));
  if (marker?.name) {
    const p = project(marker.x, marker.y, 4);
    if (p) label(mapLabel(marker.name), p.x, p.y - 25, "pin");
  }
  if (layers.signals)
    for (const j of net.smart_junctions) {
      const p = project(j.x, j.y, 3);
      if (!p) continue;
      const s = snap?.frame?.signals.find((v) => v.id === j.id);
      const heads = j.heads ?? [];
      let top = p.y;
      if (view.scale >= 3.3 && heads.length) {
        for (const head of heads) {
          const q = project(head.x, head.y, 3.2);
          if (!q) continue;
          const d = Math.max(17, Math.min(35, view.scale * 4));
          drawSignalHead(g, q.x, q.y, d, headAspect(s?.state, head.links));
          top = Math.min(top, q.y - d);
        }
      } else {
        for (const axis of ["NS", "EW"] as const)
          drawSignalHead(g, p.x + (axis === "NS" ? -5 : 5), p.y, 18, groupAspect(s, heads, axis));
        top -= 20;
      }
      if (view.scale > 0.23)
        label(mapLabel(j.name) + (s?.controller?.lost ? " · Link lost" : ""), p.x, top - 22, "junction");
    }
  if (layers.parking)
    for (const lot of net.parking) {
      const p = project(lot.x, lot.y);
      if (!p) continue;
      const info = snap?.frame?.parking.areas.find((v) => v.id === lot.id);
      label(
        "P" + (info && view.scale > 0.9 ? "  " + info.occupied + "/" + lot.capacity : ""),
        p.x,
        p.y - 22,
        "parking",
      );
    }
  if (layers.signs && view.scale >= 2) {
    for (const s of signs) {
      const p = project(s.x, s.y);
      if (!p) continue;
      drawSign(g, { ox: p.x, oy: p.y, scale: 3, k: 1, lift: 2 }, { ...s, x: 0, y: 0 });
    }
  }
  if (layers.places)
    for (const poi of net.pois) {
      if (
        !poi.name ||
        view.scale < 0.24 ||
        (view.scale < 1.4 && !["hospital", "marketplace", "university", "quarter"].includes(poi.kind))
      )
        continue;
      const p = project(poi.x, poi.y, 10);
      if (p) label(mapLabel(poi.name), p.x, p.y - 12, "place");
    }
  if (view.scale < 0.4) return;
  const named = new Set<string>();
  for (const s of net.streets) {
    if (!s.n || named.has(s.n) || s.p.length < 4) continue;
    const p = s.p;
    const d = Math.hypot(p[0]! - p.at(-2)!, p[1]! - p.at(-1)!);
    if (d * view.scale < 145) continue;
    const i = 2 * Math.floor((p.length - 2) / 4),
      x = (p[i]! + p[i + 2]!) / 2,
      y = (p[i + 1]! + p[i + 3]!) / 2;
    if (Math.hypot(x - view.x, y - view.y) * view.scale > Math.max(w, h) * 0.6) continue;
    const a = project(x, y);
    if (!a || a.y < h * 0.23) continue;
    label(mapLabel(s.n), a.x, a.y + 14, "road");
    named.add(s.n);
  }
}
