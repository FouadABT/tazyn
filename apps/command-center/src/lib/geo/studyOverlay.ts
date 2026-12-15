import type { RoadPreview } from "../roadStudy";
import { roadTop } from "./height";

type Point = { x: number; y: number };
type Project = (x: number, y: number, height: number) => Point | undefined;
const PROPOSED = "#7c3aed",
  EXISTING = "#1467df";

// Project through the same Three camera and height field as the labels. The strokes are screen-space
// annotations: constant-width at every tilt, visible over roofs, and never part of the drivable surface.
export function drawStudyOverlay(
  g: CanvasRenderingContext2D,
  study: RoadPreview,
  project: Project,
  w: number,
  h: number,
  inset: number,
) {
  const reserved: (Point & { dx: number })[] = [];
  const ground = (x: number, y: number) => project(x, y, roadTop);
  function route(path: number[], dashed: boolean) {
    if (path.length < 4) return;
    g.beginPath();
    let connected = false;
    for (let i = 0; i + 3 < path.length; i += 2) {
      const x = path[i]!,
        y = path[i + 1]!,
        dx = path[i + 2]! - x,
        dy = path[i + 3]! - y;
      // Include bends and sample the ground along long straight chords, not just their endpoints.
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 4));
      for (let j = i === 0 ? 0 : 1; j <= steps; j++) {
        const p = ground(x + (dx * j) / steps, y + (dy * j) / steps);
        if (!p) {
          connected = false;
          continue;
        }
        if (connected) g.lineTo(p.x, p.y);
        else g.moveTo(p.x, p.y);
        connected = true;
      }
    }
    g.setLineDash([]);
    g.strokeStyle = dashed ? "#ffffffed" : "#ffffffdb";
    g.lineWidth = dashed ? 9 : 7.5;
    g.stroke();
    if (dashed) g.setLineDash([10, 10]);
    g.strokeStyle = dashed ? PROPOSED : EXISTING;
    g.lineWidth = dashed ? 5 : 4;
    g.stroke();
  }

  const [ax, ay, bx, by] = study.link;
  const a = ground(ax, ay),
    b = ground(bx, by);
  g.save();
  g.lineJoin = g.lineCap = "round";
  route(study.existing, false);
  route(study.link, true);
  g.setLineDash([]);
  g.textAlign = "center";
  g.textBaseline = "middle";

  // Place the study caption on the side facing away from the junction and its signal labels.
  const mid = ground((ax + bx) / 2, (ay + by) / 2);
  const length = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
  if (a && b && mid && length > 125) {
    const junction = ground(...study.junction);
    const nx = (b.y - a.y) / length,
      ny = (a.x - b.x) / length;
    const side = junction && (junction.x - mid.x) * nx + (junction.y - mid.y) * ny > 0 ? -1 : 1;
    g.font = "800 11px 'Manrope Variable', sans-serif";
    const caption = "Study only";
    const dx = Math.ceil(g.measureText(caption).width / 2) + 10;
    const offset = side * (19 + Math.abs(nx) * dx + Math.abs(ny) * 10);
    const x = mid.x + nx * offset,
      y = mid.y + ny * offset;
    if (x - dx > (w >= 870 ? inset : 8) && x + dx < w - 70 && y > (w <= 695 ? 124 : 76) && y < h - 55) {
      g.strokeStyle = PROPOSED;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(mid.x, mid.y);
      g.lineTo(x, y);
      g.stroke();
      g.beginPath();
      g.roundRect(x - dx, y - 11, dx * 2, 22, 11);
      g.fillStyle = "#faf7ff";
      g.fill();
      g.stroke();
      g.fillStyle = "#5320af";
      g.fillText(caption, x, y + 0.5);
      reserved.push({ x, y, dx });
    }
  }

  function pin(p: Point, name: string) {
    g.beginPath();
    g.arc(p.x, p.y, 11.5, 0, Math.PI * 2);
    g.strokeStyle = "white";
    g.lineWidth = 3;
    g.fillStyle = PROPOSED;
    g.fill();
    g.stroke();
    g.font = "850 12px 'Manrope Variable', sans-serif";
    g.fillStyle = "white";
    g.fillText(name, p.x, p.y + 0.5);
    reserved.push({ ...p, dx: 13 });
  }
  // Split the pins at city scale, keeping a short leader attached to each true endpoint.
  if (a && b && length < 32) {
    const dx = length ? (b.x - a.x) / length : 1,
      dy = length ? (b.y - a.y) / length : 0;
    const extra = 26 - length / 2;
    const left = { x: a.x - dx * extra, y: a.y - dy * extra };
    const right = { x: b.x + dx * extra, y: b.y + dy * extra };
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(left.x, left.y);
    g.moveTo(b.x, b.y);
    g.lineTo(right.x, right.y);
    g.strokeStyle = PROPOSED;
    g.lineWidth = 2;
    g.stroke();
    pin(left, "A");
    pin(right, "B");
  } else {
    if (a) pin(a, "A");
    if (b) pin(b, "B");
  }
  g.restore();
  return reserved;
}
