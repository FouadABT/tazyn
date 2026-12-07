import { type Proj, sx, sy } from "./cars";

/** k = kind, a = heading of the traffic it faces, s = mapped | suggested | simulated, v = value (speed) */
export interface Sign {
  k: "stop" | "yield" | "no_entry" | "one_way" | "roundabout" | "speed" | "crossing" | "signal";
  x: number;
  y: number;
  a: number;
  s: "mapped" | "suggested" | "simulated";
  st: string;
  v?: number;
}

export const SIGN_LABEL: Record<Sign["k"], string> = {
  stop: "Stop",
  yield: "Yield (cédez le passage)",
  no_entry: "No entry (sens interdit)",
  one_way: "One-way",
  roundabout: "Roundabout",
  speed: "Speed limit",
  crossing: "Pedestrian crossing",
  signal: "Traffic signal",
};

/** Draw a sign as a small plate on a pole. Suggested signs are slightly transparent. */
export function drawSign(g: CanvasRenderingContext2D, p: Proj, s: Sign): void {
  if (s.k === "signal") return; // smart junctions draw their own signal pole
  const x = sx(p, s.x);
  const y = sy(p, s.y);
  const r = Math.max(4.5, Math.min(9, p.scale * 1.6));
  const pole = r * 1.3 + p.lift * 2.2;
  const cy = y - pole - r;
  g.globalAlpha = s.s === "suggested" ? 0.85 : 1;
  g.strokeStyle = "#94a3b8";
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x, cy + r);
  g.stroke();
  const ring = (fill: string, edge: string, w: number) => {
    g.beginPath();
    g.arc(x, cy, r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = w;
    g.strokeStyle = edge;
    g.stroke();
  };
  if (s.k === "stop") {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const t = Math.PI / 8 + (i * Math.PI) / 4;
      g.lineTo(x + r * Math.cos(t), cy + r * Math.sin(t));
    }
    g.closePath();
    g.fillStyle = "#dc2626";
    g.fill();
    g.lineWidth = 1;
    g.strokeStyle = "#fff";
    g.stroke();
    g.fillStyle = "#fff";
    g.fillRect(x - r * 0.55, cy - r * 0.14, r * 1.1, r * 0.28);
  } else if (s.k === "yield") {
    g.beginPath();
    g.moveTo(x - r, cy - r * 0.8);
    g.lineTo(x + r, cy - r * 0.8);
    g.lineTo(x, cy + r);
    g.closePath();
    g.fillStyle = "#fff";
    g.fill();
    g.lineWidth = Math.max(1.5, r * 0.3);
    g.strokeStyle = "#dc2626";
    g.stroke();
  } else if (s.k === "no_entry") {
    ring("#dc2626", "#fff", 1);
    g.fillStyle = "#fff";
    g.fillRect(x - r * 0.62, cy - r * 0.18, r * 1.24, r * 0.36);
  } else if (s.k === "roundabout") {
    ring("#1d4ed8", "#fff", 1);
    g.beginPath();
    g.arc(x, cy, r * 0.48, 0.4, Math.PI * 1.75);
    g.lineWidth = Math.max(1, r * 0.22);
    g.strokeStyle = "#fff";
    g.stroke();
  } else if (s.k === "speed") {
    ring("#fff", "#dc2626", Math.max(1.5, r * 0.28));
    g.fillStyle = "#0f172a";
    g.font = `bold ${Math.round(r * 0.95)}px sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(s.v ?? ""), x, cy + 0.5);
    g.textAlign = "start";
    g.textBaseline = "alphabetic";
  } else {
    // one_way and crossing: blue plate
    g.fillStyle = "#1d4ed8";
    g.fillRect(x - r, cy - r * 0.75, r * 2, r * 1.5);
    g.strokeStyle = "#fff";
    g.lineWidth = Math.max(1, r * 0.2);
    g.beginPath();
    if (s.k === "one_way") {
      g.moveTo(x - r * 0.6, cy);
      g.lineTo(x + r * 0.6, cy);
      g.lineTo(x + r * 0.2, cy - r * 0.4);
      g.moveTo(x + r * 0.6, cy);
      g.lineTo(x + r * 0.2, cy + r * 0.4);
    } else {
      g.moveTo(x - r * 0.5, cy + r * 0.45);
      g.lineTo(x, cy - r * 0.45);
      g.lineTo(x + r * 0.5, cy + r * 0.45);
      g.closePath();
    }
    g.stroke();
  }
  g.globalAlpha = 1;
}
