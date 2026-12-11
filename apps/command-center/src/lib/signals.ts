/** Traffic-light display helpers for the city map (drawing only: the controller decides, the map shows). */
import type { CitySignal, SignalHead } from "./city";

export type Lamp = "G" | "Y" | "R" | "?";

/** Aspect of one signal head from the SUMO link states the city actually displays (what drivers see). */
export function headAspect(state: string | undefined, links: number[]): Lamp {
  if (!state || links.length === 0) return "?";
  const cs = links.map((i) => state[i]);
  if (cs.some((c) => c === undefined)) return "?";
  if (cs.some((c) => c === "G" || c === "g")) return "G";
  if (cs.some((c) => c === "y" || c === "Y")) return "Y";
  if (cs.every((c) => c === "r" || c === "R" || c === "s")) return "R";
  return "?";
}

/** Aspect of a signal group (NS or EW) at a crossroad: the TAZYN controller's displayed aspect when it decides,
 * otherwise derived from the heads of that group. */
export function groupAspect(sig: CitySignal | undefined, heads: SignalHead[], group: "NS" | "EW"): Lamp {
  if (!sig) return "?";
  const ctl = sig.controlled_by === "tazyn" ? sig.controller : null;
  if (ctl) {
    if (ctl.lost) return "R"; // a lost controller is displayed all red
    const a = group === "NS" ? ctl.ns : ctl.ew;
    return a === "G" || a === "Y" || a === "R" ? a : "?";
  }
  const mine = heads.filter((h) => h.group === group).map((h) => headAspect(sig.state, h.links));
  if (mine.length === 0) return "?";
  for (const a of ["G", "Y", "R"] as const) if (mine.includes(a)) return a;
  return "?";
}

export const LAMP_COLOUR: Record<"G" | "Y" | "R", string> = { G: "#22c55e", Y: "#f59e0b", R: "#ef4444" };
export const LAMP_NAME: Record<Lamp, string> = { G: "green", Y: "yellow", R: "red", "?": "unknown" };

/** A three-lamp signal head (red top, yellow middle, green bottom) standing on (x, y), `h` px tall.
 * Only the lit lamp is bright; an unknown aspect leaves every lamp dark. */
export function drawSignalHead(g: CanvasRenderingContext2D, x: number, y: number, h: number, a: Lamp): void {
  const w = h * 0.42;
  const r = h * 0.12;
  g.fillStyle = "#020617";
  g.strokeStyle = "#475569";
  g.lineWidth = 1;
  g.beginPath();
  g.roundRect(x - w / 2, y - h, w, h, w * 0.25);
  g.fill();
  g.stroke();
  (["R", "Y", "G"] as const).forEach((lamp, i) => {
    const cy = y - h + (h * (2 * i + 1)) / 6;
    const lit = a === lamp;
    g.save();
    if (lit) {
      g.shadowColor = LAMP_COLOUR[lamp];
      g.shadowBlur = h * 0.5;
    }
    g.fillStyle = lit ? LAMP_COLOUR[lamp] : "rgba(148,163,184,0.18)";
    g.beginPath();
    g.arc(x, cy, r, 0, Math.PI * 2);
    g.fill();
    g.restore();
  });
}
