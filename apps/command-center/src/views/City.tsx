import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentPanel } from "../components/AgentPanel";
import { Panel, Pill, modeTone } from "../components/ui";
import {
  type CityNetwork,
  type CityPoint,
  type CitySignal,
  type CitySnapshot,
  type CityStrategy,
  type SignalMode,
  type Street,
  cityApi,
  useCity,
} from "../lib/city";
import {
  LANE_BUCKETS,
  type MapMode,
  MODE_LABEL,
  SPEED_BUCKETS,
  indexStreets,
  lanesText,
  nearestStreet,
  offsetLine,
  smoothLine,
  streetStyle,
  totalLanes,
} from "../lib/roads";
import { type Proj, VEHICLE_KINDS, type Vehicle, drawVehicle, interpolate, speedColour, sx, sy, toWorld } from "../lib/cars";
import { SIGN_LABEL, type Sign, drawSign } from "../lib/signs";
import { LAMP_COLOUR, drawSignalHead, groupAspect, headAspect } from "../lib/signals";

const SPEEDS = [1, 5, 10, 30, 60] as const;
const ASPHALT = "#2a3446";
const TILT_DEG = 52;
export type CarStyle = "paint" | "speed";
export interface Layers {
  signs: boolean;
  population: boolean;
  parking: boolean;
  places: boolean;
}

/** The cached street layer and the view it was drawn for. */
interface StreetLayer {
  bmp: HTMLCanvasElement;
  scale: number;
  ox: number;
  oy: number;
  k: number;
  margin: number;
  /** logical size of the layer, view + margins */
  w: number;
  h: number;
}

interface View {
  scale: number; // pixels per metre
  ox: number; // screen x of world x=0
  oy: number; // screen y of world y=0 (y axis flipped)
}

function fit(net: CityNetwork, w: number, h: number, zoom: number, k: number): View {
  const [x0, y0, x1, y1] = net.bounds;
  const scale = Math.min(w / (x1 - x0), h / ((y1 - y0) * k)) * 0.95 * zoom;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return { scale, ox: w / 2 - cx * scale, oy: h / 2 + cy * scale * k };
}

function CityMap({
  net,
  snap,
  mode,
  tilt,
  carStyle,
  layers,
  signs,
  focus,
}: {
  net: CityNetwork;
  snap: CitySnapshot | null;
  mode: MapMode;
  tilt: boolean;
  carStyle: CarStyle;
  layers: Layers;
  signs: Sign[];
  /** fly the camera to this world point at street level (n changes on every request) */
  focus: { x: number; y: number; n: number } | null;
}) {
  // Streets with rounded corners (drawing only; the simulation keeps SUMO's exact lanes).
  const smooth = useMemo(() => net.streets.map((s) => (s.p.length > 4 ? { ...s, p: smoothLine(s.p) } : s)), [net]);
  const index = useMemo(() => indexStreets(smooth), [smooth]);
  const [hover, setHover] = useState<{ s: Street; x: number; y: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const streets = useRef<StreetLayer | null>(null);
  const [size, setSize] = useState({ w: 900, h: 640 });
  const [view, setView] = useState<View | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // Draw at the screen's real pixel density (sharp lines on scaled laptop screens), capped for speed.
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const k = tilt ? Math.cos((TILT_DEG * Math.PI) / 180) : 1;
  const project = useCallback(
    (v: View | null): Proj | null =>
      v ? { ...v, k, lift: tilt ? v.scale * Math.sin((TILT_DEG * Math.PI) / 180) : 0 } : null,
    [k, tilt],
  );
  const proj = useMemo(() => project(view), [project, view]);
  // The street layer is expensive (5,000+ streets): redraw it only once panning or zooming pauses. In between,
  // the last layer is moved and scaled with the view, so dragging stays fluid.
  const [settled, setSettled] = useState<View | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSettled(view), 120);
    return () => clearTimeout(t);
  }, [view]);
  const sproj = useMemo(() => project(settled), [project, settled]);

  // Responsive canvas size.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.max(320, Math.floor(e!.contentRect.width));
      setSize({ w, h: Math.max(420, Math.floor(w * 0.62)) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Start zoomed on the urban core (the commune boundary includes long rural roads); refit on tilt change.
  useEffect(() => setView(fit(net, size.w, size.h, 2.8, k)), [net, size, k]);

  // Street level: ~3.2 px per metre, so cars are drawn at close to their real size.
  useEffect(() => {
    if (!focus) return;
    const scale = 5;
    setView({ scale, ox: size.w / 2 - focus.x * scale, oy: size.h * 0.55 + focus.y * scale * k });
  }, [focus, size, k]);

  // World bounding box of every street, to skip the ones outside the drawn area.
  const boxes = useMemo(
    () =>
      smooth.map((s) => {
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (let i = 0; i < s.p.length; i += 2) {
          x0 = Math.min(x0, s.p[i]!);
          x1 = Math.max(x1, s.p[i]!);
          y0 = Math.min(y0, s.p[i + 1]!);
          y1 = Math.max(y1, s.p[i + 1]!);
        }
        return [x0, y0, x1, y1] as const;
      }),
    [smooth],
  );

  // Static street layer: drawn at screen pixel density with a margin around the view (so a pan shows streets
  // at once), in batches (one stroke per style instead of one per street), only when the view settles.
  useEffect(() => {
    const sp = sproj;
    if (!sp) return;
    const M = Math.round(Math.max(size.w, size.h) * 0.3);
    const W = size.w + 2 * M;
    const H = size.h + 2 * M;
    const off = document.createElement("canvas");
    off.width = Math.round(W * dpr);
    off.height = Math.round(H * dpr);
    const g = off.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, M * dpr, M * dpr); // logical pixels; (0, 0) = top-left of the view
    g.imageSmoothingQuality = "high";
    const sky = g.createLinearGradient(0, -M, 0, size.h + M);
    sky.addColorStop(0, tilt ? "#060b16" : "#0b1220");
    sky.addColorStop(1, "#0b1220");
    g.fillStyle = sky;
    g.fillRect(-M, -M, W, H);
    g.lineCap = "round";
    g.lineJoin = "round";
    // visible world window (+20 m) for culling
    const wx0 = (-M - sp.ox) / sp.scale - 20;
    const wx1 = (size.w + M - sp.ox) / sp.scale + 20;
    const wy0 = (sp.oy - (size.h + M)) / (sp.scale * sp.k) - 20;
    const wy1 = (sp.oy + M) / (sp.scale * sp.k) + 20;
    const visible = (i: number) => {
      const b = boxes[i]!;
      return b[2] >= wx0 && b[0] <= wx1 && b[3] >= wy0 && b[1] <= wy1;
    };
    if (layers.population) {
      // ESTIMATED residents per cell (spread by residential street length): darker violet = more people.
      const half = net.population.cell_m / 2;
      const max = Math.max(1, ...net.population.cells.map((c) => c[2]));
      for (const [cx, cy, n] of net.population.cells) {
        g.fillStyle = `rgba(168,85,247,${(0.08 + 0.55 * Math.sqrt(n / max)).toFixed(3)})`;
        g.beginPath();
        g.moveTo(sx(sp, cx - half), sy(sp, cy - half));
        g.lineTo(sx(sp, cx + half), sy(sp, cy - half));
        g.lineTo(sx(sp, cx + half), sy(sp, cy + half));
        g.lineTo(sx(sp, cx - half), sy(sp, cy + half));
        g.closePath();
        g.fill();
        if (sp.scale * net.population.cell_m > 46) {
          g.fillStyle = "rgba(233,213,255,0.85)";
          g.font = "10px sans-serif";
          g.fillText(String(n), sx(sp, cx) - 10, sy(sp, cy) + 3);
        }
      }
    }
    // Batches in drawing order: thin roads first so main roads are drawn on top.
    const order = smooth
      .map((s, i) => ({ s, i }))
      .filter(({ i }) => visible(i))
      .sort((a, b) => totalLanes(a.s) - totalLanes(b.s) || (a.s.k === "residential" ? -1 : 1));
    type Batch = { colour: string; width: number; alpha: number; path: Path2D };
    const batches = new Map<string, Batch>();
    const add = (colour: string, width: number, alpha: number, q: number[]) => {
      const key = `${colour}|${width.toFixed(2)}|${alpha}`;
      let b = batches.get(key);
      if (!b) batches.set(key, (b = { colour, width, alpha, path: new Path2D() }));
      b.path.moveTo(sx(sp, q[0]!), sy(sp, q[1]!));
      for (let i = 2; i < q.length; i += 2) b.path.lineTo(sx(sp, q[i]!), sy(sp, q[i + 1]!));
    };
    const flush = (dash: number[] = []) => {
      g.setLineDash(dash);
      for (const b of batches.values()) {
        g.globalAlpha = b.alpha;
        g.strokeStyle = b.colour;
        g.lineWidth = b.width;
        g.stroke(b.path);
      }
      batches.clear();
      g.setLineDash([]);
      g.globalAlpha = 1;
    };
    if (sp.scale >= 0.9) {
      // Street level: asphalt at real width (3.2 m per lane), junction areas, centre line, then the mode colour
      // as kerb lines along both sides.
      const laneM = 3.2;
      // pavement edge (1.4 m each side) under the asphalt, so every road has a clean border
      for (const { s } of order) add("#141b29", Math.max(3, (totalLanes(s) * laneM + 2.8) * sp.scale), 1, s.p);
      flush();
      const junctions = new Path2D();
      for (const q of net.junctions) {
        junctions.moveTo(sx(sp, q[0]!), sy(sp, q[1]!));
        for (let i = 2; i < q.length; i += 2) junctions.lineTo(sx(sp, q[i]!), sy(sp, q[i + 1]!));
        junctions.closePath();
      }
      g.strokeStyle = "#141b29"; // round-joined outlines soften the junction polygons' corners
      g.lineWidth = Math.max(2, 4.4 * sp.scale);
      g.stroke(junctions);
      for (const { s } of order) add(ASPHALT, Math.max(2, totalLanes(s) * laneM * sp.scale), 1, s.p);
      flush();
      g.fillStyle = ASPHALT;
      g.fill(junctions);
      g.strokeStyle = ASPHALT;
      g.lineWidth = Math.max(1, 1.6 * sp.scale);
      g.stroke(junctions);
      // Road markings (drawn from lane counts; illustrative, not surveyed): lane dividers, then the line between
      // the two directions (solid on roads with 4+ lanes, dashed otherwise).
      const mark = Math.max(1, 0.14 * sp.scale);
      for (const { s } of order) {
        const total = totalLanes(s);
        const split = ((s.l[0] - s.l[1]) / 2) * laneM; // left edge of the forward lanes
        if (sp.scale >= 1.6) {
          for (let i = 1; i < total; i++) {
            const o = total * laneM * 0.5 - i * laneM;
            if (s.l[1] !== 0 && Math.abs(o - split) < 0.01) continue;
            add("rgba(226,232,240,0.38)", mark, 1, offsetLine(s.p, o));
          }
        }
      }
      flush([2.5 * sp.scale, 5 * sp.scale]);
      for (const { s } of order) {
        if (s.l[1] === 0 || totalLanes(s) >= 4) continue;
        add("rgba(241,245,249,0.8)", mark, 1, offsetLine(s.p, ((s.l[0] - s.l[1]) / 2) * laneM));
      }
      flush([3 * sp.scale, 3 * sp.scale]);
      for (const { s } of order) {
        if (s.l[1] === 0 || totalLanes(s) < 4) continue;
        add("rgba(241,245,249,0.85)", mark * 1.3, 1, offsetLine(s.p, ((s.l[0] - s.l[1]) / 2) * laneM));
      }
      flush();
      for (const { s } of order) {
        if (mode === "class" && (s.k === "residential" || s.k === "service" || s.k === "living_street")) continue;
        const st = streetStyle(s, mode, sp.scale);
        const half = (totalLanes(s) * laneM) / 2;
        const w = Math.max(1, 0.35 * sp.scale);
        const a = mode === "class" ? 0.55 : st.alpha;
        add(st.colour, w, a, offsetLine(s.p, half));
        add(st.colour, w, a, offsetLine(s.p, -half));
      }
      flush();
    } else {
      // dark outline under every street, so overlapping lines stay readable
      for (const { s } of order) add("#05080f", streetStyle(s, mode, sp.scale).width + 2.2, 1, s.p);
      flush();
      for (const { s } of order) {
        const st = streetStyle(s, mode, sp.scale);
        add(st.colour, st.width, st.alpha, s.p);
      }
      flush();
    }
    if (layers.places) {
      g.font = "10px sans-serif";
      for (const poi of net.pois) {
        const px = sx(sp, poi.x);
        const py = sy(sp, poi.y);
        if (px < -M || py < -M || px > size.w + M || py > size.h + M) continue;
        g.fillStyle = "#fbbf24";
        g.beginPath();
        g.arc(px, py, 3, 0, Math.PI * 2);
        g.fill();
        if (sp.scale > 0.35) {
          g.fillStyle = "#fde68a";
          g.fillText(poi.name || poi.kind.replace("_", " "), px + 5, py + 3);
        }
      }
    }
    if (layers.signs && sp.scale >= 1.1) {
      // far signs first so nearer ones overlap them in the tilted view
      for (const s of [...signs].sort((a, b) => b.y - a.y)) {
        const px = sx(sp, s.x);
        const py = sy(sp, s.y);
        if (px < -M || py < -M || px > size.w + M || py > size.h + M) continue;
        drawSign(g, sp, s);
      }
    }
    streets.current = { bmp: off, scale: sp.scale, ox: sp.ox, oy: sp.oy, k: sp.k, margin: M, w: W, h: H };
  }, [net, smooth, boxes, sproj, size, dpr, mode, tilt, layers, signs]);

  // Frames arrive a few times per second; keep the last two so cars glide between them.
  const frames = useRef<{ prev: Map<string, Vehicle>; curr: Vehicle[]; tPrev: number; tCurr: number; simT: number }>({
    prev: new Map(),
    curr: [],
    tPrev: 0,
    tCurr: 0,
    simT: -1,
  });
  useEffect(() => {
    const f = snap?.frame;
    const st = frames.current;
    if (!f || f.t_s === st.simT) return;
    const now = performance.now();
    st.prev = new Map(st.curr.map((v) => [v[0], v]));
    st.curr = f.vehicles;
    st.tPrev = st.tCurr;
    st.tCurr = now;
    st.simT = f.t_s;
  }, [snap]);

  const live = useRef({ proj, snap, carStyle, net, layers, size, dpr });
  live.current = { proj, snap, carStyle, net, layers, size, dpr };

  // Animation loop (~60 fps): cached streets (moved/scaled with the view until they are redrawn), then cars
  // back-to-front, then smart junctions.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 15) return;
      last = now;
      const c = canvas.current;
      const g = c?.getContext("2d");
      const { proj: pj, snap: sn, carStyle: cs, net: nt, layers: ly, size: sz, dpr: r } = live.current;
      const L = streets.current;
      if (!c || !g || !pj || !L) return;
      g.setTransform(r, 0, 0, r, 0, 0);
      g.imageSmoothingQuality = "high";
      g.fillStyle = "#0b1220";
      g.fillRect(0, 0, sz.w, sz.h);
      if (Math.abs(pj.k - L.k) < 1e-9) {
        const f = pj.scale / L.scale; // 1 when the layer matches the view; otherwise a pan/zoom in progress
        g.drawImage(L.bmp, pj.ox - f * (L.ox + L.margin), pj.oy - f * (L.oy + L.margin), L.w * f, L.h * f);
      }
      const st = frames.current;
      const span = Math.max(60, Math.min(1200, st.tCurr - st.tPrev || 200));
      const cars = interpolate(st.prev, st.curr, Math.min(1, (now - st.tCurr) / span));
      cars.sort((a, b) => b[2] - a[2]); // far (north, higher y) first when tilted
      if (ly.parking) {
        // where cars are going: a thin line from each parking-bound vehicle to its car park
        g.strokeStyle = "rgba(56,189,248,0.35)";
        g.lineWidth = 1;
        g.setLineDash([4, 4]);
        g.beginPath();
        for (const c of cars) {
          const pa = c[6] >= 0 ? nt.parking[c[6]] : undefined;
          if (!pa) continue;
          g.moveTo(sx(pj, c[1]), sy(pj, c[2]));
          g.lineTo(sx(pj, pa.x), sy(pj, pa.y));
        }
        g.stroke();
        g.setLineDash([]);
      }
      for (const [id, x, y, v, a, kind] of cars) {
        const px = sx(pj, x);
        const py = sy(pj, y);
        if (px < -20 || py < -20 || px > sz.w + 20 || py > sz.h + 20) continue;
        drawVehicle(g, pj, x, y, a, kind, id, v < 5, cs === "speed" ? speedColour(v) : undefined);
      }
      const f = sn?.frame;
      if (ly.parking) {
        const occ = new Map((f?.parking.areas ?? []).map((a) => [a.id, a]));
        g.font = "bold 10px sans-serif";
        for (const pa of nt.parking) {
          const px = sx(pj, pa.x);
          const py = sy(pj, pa.y);
          if (px < -30 || py < -30 || px > sz.w + 30 || py > sz.h + 30) continue;
          const o = occ.get(pa.id);
          const used = o ? (o.occupied + o.heading) / pa.capacity : 0;
          g.fillStyle = used >= 1 ? "#dc2626" : used >= 0.85 ? "#d97706" : "#2563eb";
          g.fillRect(px - 8, py - 22, 16, 16);
          g.fillStyle = "#fff";
          g.fillText("P", px - 3.5, py - 10);
          g.fillStyle = "#0f172a";
          g.fillRect(px - 8, py - 5, 16, 3);
          g.fillStyle = "#e2e8f0";
          g.fillRect(px - 8, py - 5, 16 * Math.min(1, o ? o.occupied / pa.capacity : 0), 3);
          if (pj.scale > 0.5) {
            g.fillStyle = "#e2e8f0";
            g.font = "10px sans-serif";
            g.fillText(`${o?.occupied ?? 0}/${pa.capacity}`, px + 11, py - 9);
            g.font = "bold 10px sans-serif";
          }
        }
      }
      // Smart crossroads. Street level: a signal head and a coloured stop line on every incoming road, lit from
      // the link states the city displays. City level: one pole with an NS head and an EW head.
      const street = pj.scale >= 0.9;
      for (const j of nt.smart_junctions) {
        const sig = f?.signals.find((s) => s.id === j.id);
        const heads = j.heads ?? [];
        const jx = sx(pj, j.x);
        const jy = sy(pj, j.y);
        if (jx < -80 || jy < -80 || jx > sz.w + 80 || jy > sz.h + 80) continue;
        const tazyn = sig?.controlled_by === "tazyn" && !!sig.controller;
        const lost = tazyn && !!sig?.controller?.lost;
        if (street && heads.length) {
          const lampH = Math.max(18, Math.min(40, pj.scale * 6.5));
          for (const h of heads) {
            const a = headAspect(sig?.state, h.links);
            const [x0, y0, x1, y1] = h.stop;
            g.strokeStyle = a === "?" ? "#64748b" : LAMP_COLOUR[a];
            g.lineWidth = Math.max(3, 0.9 * pj.scale);
            g.beginPath();
            g.moveTo(sx(pj, x0), sy(pj, y0));
            g.lineTo(sx(pj, x1), sy(pj, y1));
            g.stroke();
            drawSignalHead(g, sx(pj, h.x), sy(pj, h.y) - pj.lift * 3, lampH, a);
            if (pj.scale > 2.2) {
              g.fillStyle = "#cbd5e1";
              g.font = "bold 10px sans-serif";
              g.fillText(h.group, sx(pj, h.x) + lampH * 0.3, sy(pj, h.y) - pj.lift * 3 - lampH * 0.4);
            }
          }
        } else {
          g.lineWidth = 2.5;
          g.strokeStyle = tazyn ? "#38bdf8" : "#64748b";
          g.beginPath();
          g.ellipse(jx, jy, 11, 11 * pj.k, 0, 0, Math.PI * 2);
          g.stroke();
          const poleH = 14 + pj.lift * 4;
          g.strokeStyle = "#cbd5e1";
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(jx, jy);
          g.lineTo(jx, jy - poleH);
          g.stroke();
          const lampH = 22;
          drawSignalHead(g, jx - 7, jy - poleH, lampH, groupAspect(sig, heads, "NS"));
          drawSignalHead(g, jx + 7, jy - poleH, lampH, groupAspect(sig, heads, "EW"));
          g.fillStyle = "#94a3b8";
          g.font = "8px sans-serif";
          g.textAlign = "center";
          g.fillText("NS", jx - 7, jy - poleH - lampH - 3);
          g.fillText("EW", jx + 7, jy - poleH - lampH - 3);
          g.textAlign = "start";
        }
        const label = street ? j.name : j.name.split(" × ")[0]!.replace("Avenue ", "Av. ");
        const who = !sig ? "" : lost ? " · controller LOST (all red)" : tazyn ? " · decided by TAZYN" : " · SUMO program";
        g.font = street ? "bold 12px sans-serif" : "11px sans-serif";
        const text = label + who;
        const tx = street ? jx - g.measureText(text).width / 2 : jx + 12;
        const ty = street ? jy - 60 - pj.lift * 3 : jy - (14 + pj.lift * 4 + 12);
        if (street) {
          g.fillStyle = "rgba(2,6,23,0.82)";
          g.fillRect(tx - 6, ty - 13, g.measureText(text).width + 12, 18);
        }
        g.fillStyle = lost ? "#fca5a5" : "#e2e8f0";
        g.fillText(text, tx, ty);
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const zoomAt = useCallback((factor: number, px: number, py: number) => {
    setView((v) => (v ? { scale: v.scale * factor, ox: px - (px - v.ox) * factor, oy: py - (py - v.oy) * factor } : v));
  }, []);

  return (
    <div ref={wrap} className="relative w-full">
      <canvas
        ref={canvas}
        width={Math.round(size.w * dpr)}
        height={Math.round(size.h * dpr)}
        role="img"
        aria-label={`Live ${tilt ? "2.5D" : "top-down"} map of ${net.name}: ${snap?.frame?.stats.on_network ?? 0} simulated vehicles on the real street network`}
        className="w-full cursor-grab rounded-lg border border-white/10 shadow-[0_10px_40px_-12px_rgba(0,0,0,0.8)] active:cursor-grabbing"
        onWheel={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, (e.clientX - b.left) * (size.w / b.width), (e.clientY - b.top) * (size.h / b.height));
        }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          if (!drag.current) {
            if (!proj) return;
            const [wx, wy] = toWorld(proj, (e.clientX - b.left) * (size.w / b.width), (e.clientY - b.top) * (size.h / b.height));
            const s = nearestStreet(index, wx, wy, 8 / (proj.scale * proj.k));
            setHover(s ? { s, x: e.clientX - b.left, y: e.clientY - b.top } : null);
            return;
          }
          const dx = (e.clientX - drag.current.x) * (size.w / b.width);
          const dy = (e.clientY - drag.current.y) * (size.h / b.height);
          drag.current = { x: e.clientX, y: e.clientY };
          setView((v) => (v ? { ...v, ox: v.ox + dx, oy: v.oy + dy } : v));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerLeave={() => setHover(null)}
      />
      {hover && (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-10 w-64 rounded border border-slate-600 bg-slate-950/95 p-2 text-xs shadow-lg"
          style={{ left: Math.min(hover.x + 14, size.w - 270), top: hover.y + 14 }}
        >
          <p className="font-semibold text-slate-100">{hover.s.n || "(unnamed street)"}</p>
          <p className="text-slate-400">{hover.s.k.replace("_", " ") || "street"}</p>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
            <dt className="text-slate-400">Lanes</dt>
            <dd className="text-slate-200">
              {lanesText(hover.s)} <span className="text-slate-500">{hover.s.ls ? "· mapped (OSM)" : "· default for road type"}</span>
            </dd>
            <dt className="text-slate-400">Speed limit</dt>
            <dd className="text-slate-200">
              {hover.s.v} km/h <span className="text-slate-500">{hover.s.vs ? "· mapped (OSM)" : "· default"}</span>
            </dd>
            <dt className="text-slate-400">Capacity</dt>
            <dd className="text-slate-200">
              ≈ {hover.s.cap.toLocaleString()} veh/h <span className="text-slate-500">· estimate ({totalLanes(hover.s)} × {net.lane_capacity_vph})</span>
            </dd>
          </dl>
        </div>
      )}
      <div aria-hidden="true" className="map-vignette pointer-events-none absolute inset-0 rounded-lg" />
      <div className="glass absolute left-3 top-3 flex items-stretch gap-4 px-3 py-2" aria-label="City now">
        <div>
          <div className="hud-label">City time</div>
          <div className="font-mono text-xl font-semibold tabular-nums text-sky-300">{snap?.frame?.clock ?? "--:--:--"}</div>
        </div>
        {(
          [
            ["Vehicles", snap?.frame?.stats.on_network],
            ["Mean km/h", snap?.frame?.stats.mean_speed_kmh],
            ["Queuing", snap?.frame?.stats.stopped],
          ] as const
        ).map(([label, v]) => (
          <div key={label} className="hidden border-l border-white/10 pl-4 sm:block">
            <div className="hud-label">{label}</div>
            <div className="font-mono text-xl tabular-nums text-slate-100">{v ?? "–"}</div>
          </div>
        ))}
      </div>
      <div className="glass absolute right-3 top-3 flex gap-1 p-1">
        <button className="btn-ghost" aria-label="Zoom in" onClick={() => zoomAt(1.4, size.w / 2, size.h / 2)}>+</button>
        <button className="btn-ghost" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.4, size.w / 2, size.h / 2)}>−</button>
        <button className="btn-ghost" onClick={() => setView(fit(net, size.w, size.h, 2.8, k))}>Centre</button>
        <button className="btn-ghost" onClick={() => setView(fit(net, size.w, size.h, 1, k))}>Whole commune</button>
      </div>
      <p className="absolute bottom-2 left-3 rounded bg-slate-950/60 px-1.5 py-0.5 text-[11px] text-slate-400">{net.attribution} · scroll to zoom, drag to move</p>
    </div>
  );
}

function Spark({ points, pick, label, unit }: { points: CityPoint[]; pick: (p: CityPoint) => number; label: string; unit: string }) {
  const w = 300;
  const h = 56;
  if (points.length < 2) return <p className="text-xs text-slate-500">{label}: waiting for data</p>;
  const vs = points.map(pick);
  const max = Math.max(1, ...vs);
  const t0 = points[0]!.t;
  const t1 = points[points.length - 1]!.t;
  const d = points
    .map((p, i) => `${i ? "L" : "M"}${(((p.t - t0) / Math.max(1, t1 - t0)) * w).toFixed(1)},${(h - (pick(p) / max) * (h - 4)).toFixed(1)}`)
    .join(" ");
  return (
    <figure>
      <figcaption className="text-xs text-slate-400">
        {label} <span className="font-mono text-slate-200">{vs[vs.length - 1]}</span> {unit} (max {max})
      </figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-14 w-full" role="img" aria-label={`${label} trend`}>
        <path d={d} fill="none" stroke="#38bdf8" strokeWidth="1.5" />
      </svg>
    </figure>
  );
}

/** km of street by lane bucket, and how much of it has lanes mapped in OpenStreetMap. */
function RoadSummary({ net }: { net: CityNetwork }) {
  const rows = useMemo(() => {
    const len = (s: Street) => {
      let m = 0;
      for (let i = 0; i + 3 < s.p.length; i += 2) m += Math.hypot(s.p[i + 2]! - s.p[i]!, s.p[i + 3]! - s.p[i + 1]!);
      return m / 1000;
    };
    const acc = LANE_BUCKETS.map((b) => ({ ...b, km: 0, mappedKm: 0 }));
    for (const s of net.streets) {
      const n = totalLanes(s);
      const r = acc.find((x) => n >= x.min && n <= x.max) ?? acc[0]!;
      const k = len(s);
      r.km += k;
      if (s.ls) r.mappedKm += k;
    }
    return acc;
  }, [net]);
  const total = rows.reduce((a, r) => a + r.km, 0);
  const mapped = rows.reduce((a, r) => a + r.mappedKm, 0);
  return (
    <Panel title="Road network (real map)">
      <table className="w-full text-xs">
        <caption className="sr-only">Street length by number of lanes</caption>
        <thead>
          <tr className="text-left text-slate-400">
            <th className="font-normal">Lanes (both directions)</th>
            <th className="text-right font-normal">km</th>
            <th className="text-right font-normal">mapped</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>
                <span className="mr-1.5 inline-block h-2 w-4 rounded-sm align-middle" style={{ background: r.colour }} />
                {r.label}
              </td>
              <td className="text-right font-mono">{r.km.toFixed(1)}</td>
              <td className="text-right font-mono text-slate-400">{r.km ? Math.round((100 * r.mappedKm) / r.km) : 0} %</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-slate-400">
        {total.toFixed(0)} km of streets. Lane counts are mapped in OpenStreetMap for {Math.round((100 * mapped) / total)} % of
        that length; the rest uses the default for the road type (faded on the map). Capacity ≈ lanes ×{" "}
        {net.lane_capacity_vph} veh/h per lane — a planning estimate, not a measurement.
      </p>
    </Panel>
  );
}

export function City() {
  const { snap, link, history } = useCity();
  const [net, setNet] = useState<CityNetwork | null>(null);
  const [netError, setNetError] = useState<string | null>(null);
  const [startHour, setStartHour] = useState(7);
  const [hours, setHours] = useState(3);
  const [speed, setSpeed] = useState<number>(10);
  const [signalMode, setSignalMode] = useState<SignalMode>("tazyn");
  const realtimeRun = Boolean(snap?.run.realtime);
  const [strategy, setStrategy] = useState<CityStrategy>("queue-weighted");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<MapMode>("class");
  const [tilt, setTilt] = useState(true);
  const [carStyle, setCarStyle] = useState<CarStyle>("paint");
  const [focus, setFocus] = useState<{ x: number; y: number; n: number } | null>(null);
  const [layers, setLayers] = useState<Layers>({ signs: true, population: false, parking: true, places: true });
  const [signs, setSigns] = useState<Sign[]>([]);
  const [signCounts, setSignCounts] = useState<Record<string, number>>({});
  useEffect(() => {
    cityApi.signs().then(
      (d) => {
        setSigns(d.signs);
        setSignCounts(d.counts);
      },
      () => undefined,
    );
  }, []);
  const flyTo = (id: string) => {
    const j = net?.smart_junctions.find((s) => s.id === id);
    if (j) setFocus({ x: j.x, y: j.y, n: Date.now() });
  };
  // Deep link for demos: #city?focus=junction:<slug>
  useEffect(() => {
    if (!net) return;
    const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
    const j = net.smart_junctions.find((s) => s.id === q.get("focus"));
    if (j) setFocus({ x: j.x, y: j.y, n: Date.now() });
  }, [net]);

  useEffect(() => {
    cityApi.network().then(setNet, (e: unknown) => setNetError(String(e)));
  }, []);

  const f = snap?.frame ?? null;
  const status = snap?.status ?? "idle";
  const running = status === "running" || status === "preparing";
  const statusTone = status === "running" ? "ok" : status === "error" ? "bad" : status === "preparing" ? "warn" : "muted";

  return (
    <div className="flex flex-col gap-3">
    <div className="grid gap-3 xl:grid-cols-[1fr_340px]">
      <Panel
        title={`City twin — ${net?.name ?? "Taza"} (live)`}
        aside={
          <span className="flex items-center gap-2">
            <span role="radiogroup" aria-label="Map colours" className="flex gap-1">
              {(Object.keys(MODE_LABEL) as MapMode[]).map((m) => (
                <button
                  key={m}
                  role="radio"
                  aria-checked={mode === m}
                  className={`btn !px-2 !py-0.5 !text-xs ${mode === m ? "btn-primary" : ""}`}
                  onClick={() => setMode(m)}
                >
                  {MODE_LABEL[m]}
                </button>
              ))}
            </span>
            <Pill tone={statusTone}>{status}</Pill>
            <Pill tone={link === "open" ? "ok" : "warn"}>stream {link}</Pill>
          </span>
        }
      >
        {netError && <p role="alert" className="text-sm text-red-300">Could not load the street network: {netError}</p>}
        {!net && !netError && <p className="text-sm text-slate-400">Loading the Taza street network (first time builds it, ~20 s)…</p>}
        <div className="mb-2 flex flex-wrap items-center gap-3 text-xs">
          <span role="radiogroup" aria-label="View" className="flex items-center gap-1">
            <span className="text-slate-400">View</span>
            {([true, false] as const).map((v) => (
              <button key={String(v)} role="radio" aria-checked={tilt === v} className={`btn !px-2 !py-0.5 !text-xs ${tilt === v ? "btn-primary" : ""}`} onClick={() => setTilt(v)}>
                {v ? "2.5D" : "Flat"}
              </button>
            ))}
          </span>
          <span role="radiogroup" aria-label="Car colours" className="flex items-center gap-1">
            <span className="text-slate-400">Vehicles</span>
            {(["paint", "speed"] as const).map((v) => (
              <button key={v} role="radio" aria-checked={carStyle === v} className={`btn !px-2 !py-0.5 !text-xs ${carStyle === v ? "btn-primary" : ""}`} onClick={() => setCarStyle(v)}>
                {v === "paint" ? "Realistic" : "By speed"}
              </button>
            ))}
          </span>
          <span className="flex items-center gap-1" role="group" aria-label="Map layers">
            <span className="text-slate-400">Layers</span>
            {(
              [
                ["signs", "Signs"],
                ["parking", "Parking & trips"],
                ["population", "Population"],
                ["places", "Places"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                aria-pressed={layers[k]}
                className={`btn !px-2 !py-0.5 !text-xs ${layers[k] ? "btn-primary" : ""}`}
                onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}
              >
                {label}
              </button>
            ))}
          </span>
        </div>
        {net && <CityMap net={net} snap={snap} mode={mode} tilt={tilt} carStyle={carStyle} layers={layers} signs={signs} focus={focus} />}
        <ul className="mt-2 flex flex-wrap gap-3 text-xs text-slate-400" aria-label="Legend">
          {carStyle === "speed" ? (
            <>
              <li><span className="mr-1 inline-block h-2.5 w-3.5 rounded-sm bg-green-500" />moving ≥ 25 km/h</li>
              <li><span className="mr-1 inline-block h-2.5 w-3.5 rounded-sm bg-amber-500" />slow 5–25 km/h</li>
              <li><span className="mr-1 inline-block h-2.5 w-3.5 rounded-sm bg-red-500" />stopped / queuing &lt; 5 km/h</li>
            </>
          ) : (
            <li>cars in realistic colours · <span className="text-red-400">red tail-lights</span> = stopped / queuing (&lt; 5 km/h)</li>
          )}
          <li className="text-slate-500">cars drawn ~larger than real when zoomed out</li>
          <li><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border-2 border-sky-400" />smart crossroads: NS and EW signal heads as displayed (zoom in for one head and stop line per road)</li>
        </ul>
        {mode !== "class" && (
          <ul className="mt-1 flex flex-wrap gap-3 text-xs text-slate-400" aria-label={`${MODE_LABEL[mode]} legend`}>
            {(mode === "lanes" ? LANE_BUCKETS : SPEED_BUCKETS).map((b) => (
              <li key={b.label}>
                <span className="mr-1 inline-block h-1.5 w-5 rounded-sm align-middle" style={{ background: b.colour }} />
                {b.label}
              </li>
            ))}
            <li className="text-slate-500">solid = mapped in OpenStreetMap · faded = default for road type · hover a street for details</li>
          </ul>
        )}
      </Panel>

      <div className="flex flex-col gap-3">
        <Panel title="Run">
          <div className="grid grid-cols-2 gap-2 text-sm">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Start time</span>
              <select className="ctl" value={startHour} disabled={running} onChange={(e) => setStartHour(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Duration</span>
              <select className="ctl" value={hours} disabled={running} onChange={(e) => setHours(Number(e.target.value))}>
                {[1, 2, 3, 4, 6, 12, 24].filter((n) => startHour + n <= 24).map((n) => (
                  <option key={n} value={n}>{n} h</option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="mt-2">
            <legend className="text-xs text-slate-400">Speed (simulated seconds per real second)</legend>
            <div className="mt-1 flex gap-1">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  className={`btn ${speed === s ? "btn-primary" : ""}`}
                  aria-pressed={speed === s}
                  disabled={realtimeRun && s !== 1}
                  title={realtimeRun ? "Realtime (QNX) controllers: the run is fixed at ×1" : undefined}
                  onClick={() => {
                    setSpeed(s);
                    if (running) void cityApi.speed(s);
                  }}
                >
                  ×{s}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Signals decided by</span>
              <select
                className="ctl"
                value={signalMode}
                disabled={running}
                onChange={(e) => setSignalMode(e.target.value as SignalMode)}
              >
                <option value="tazyn">TAZYN controllers</option>
                <option value="sumo">SUMO programs (comparison)</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Optimizer (advisory)</span>
              <select
                className="ctl"
                value={strategy}
                disabled={running || signalMode !== "tazyn"}
                onChange={(e) => setStrategy(e.target.value as CityStrategy)}
              >
                <option value="queue-weighted">Adaptive (queue-weighted)</option>
                <option value="fixed-time">None (fixed time)</option>
              </select>
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              className="btn btn-primary"
              disabled={busy || running || startHour + hours > 24}
              onClick={async () => {
                setBusy(true);
                try {
                  await cityApi.start(startHour, hours, speed, signalMode, strategy);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Start
            </button>
            <button className="btn" disabled={!running} onClick={() => void cityApi.stop()}>Stop</button>
          </div>
          {status === "preparing" && <p className="mt-2 text-xs text-amber-300">Generating simulated trips for each hour…</p>}
          {snap?.error && <p role="alert" className="mt-2 text-xs text-red-300">{snap.error}</p>}
        </Panel>

        <Panel title="Now in the city" aside={<span className="font-mono text-lg text-sky-300">{f?.clock ?? "--:--:--"}</span>}>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
            <dt className="text-slate-400">Vehicles on streets</dt><dd className="text-right font-mono">{f?.stats.on_network ?? "–"}</dd>
            <dt className="text-slate-400">Mean speed</dt><dd className="text-right font-mono">{f ? `${f.stats.mean_speed_kmh} km/h` : "–"}</dd>
            <dt className="text-slate-400">Stopped / queuing</dt><dd className="text-right font-mono">{f?.stats.stopped ?? "–"}</dd>
            <dt className="text-slate-400">Trips completed</dt><dd className="text-right font-mono">{f?.stats.arrived ?? "–"}</dd>
            <dt className="text-slate-400">Stuck &gt; 5 min (removed)</dt><dd className="text-right font-mono">{f?.stats.teleports ?? "–"}</dd>
            <dt className="text-slate-400">Demand this hour (assumed)</dt><dd className="text-right font-mono">{f ? `${f.stats.demand_this_hour} veh/h` : "–"}</dd>
          </dl>
          <div className="mt-3 flex flex-col gap-2">
            <Spark points={history} pick={(p) => p.onNetwork} label="Vehicles on streets" unit="" />
            <Spark points={history} pick={(p) => p.speed} label="Mean speed" unit="km/h" />
          </div>
        </Panel>

        <Panel title="Vehicles on the streets">
          <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            {Object.entries(VEHICLE_KINDS).map(([k, spec]) => (
              <li key={k} className="flex justify-between">
                <span className="text-slate-300">{spec.label}</span>
                <span className="font-mono">{f?.stats.by_type?.[k] ?? 0}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-slate-500">Vehicle mix is an assumption (city.toml). Taxi colour is illustrative.</p>
        </Panel>

        <Panel
          title="Parking"
          aside={<span className="font-mono text-xs text-slate-300">{f ? `${f.parking.parked} parked · ${f.parking.heading} on the way` : "–"}</span>}
        >
          <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto text-xs">
            {(net?.parking ?? []).map((pa) => {
              const o = f?.parking.areas.find((a) => a.id === pa.id);
              const pct = o ? Math.round((100 * o.occupied) / pa.capacity) : 0;
              return (
                <li key={pa.id}>
                  <div className="flex justify-between gap-2">
                    <span className="truncate text-slate-300">{pa.name}</span>
                    <span className="whitespace-nowrap font-mono">
                      {o?.occupied ?? 0}/{pa.capacity}
                      {o && o.heading > 0 ? ` (+${o.heading})` : ""}
                    </span>
                  </div>
                  <div className="h-1 rounded bg-slate-800" role="img" aria-label={`${pct} percent full`}>
                    <div className={`h-1 rounded ${pct >= 100 ? "bg-red-500" : pct >= 85 ? "bg-amber-500" : "bg-sky-500"}`} style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-[11px] text-slate-500">
            Locations are real (OpenStreetMap). Capacities and who parks are assumptions.
            {f ? ` Guided so far: ${f.parking.assigned_total}; sent to a second choice because the nearest was full: ${f.parking.redirected_total}; no space nearby: ${f.parking.no_space_total}.` : ""}
          </p>
        </Panel>

        <Panel title="Busiest streets now">
          <ul className="flex flex-col gap-1 text-xs">
            {(f?.hotspots ?? []).slice(0, 5).map((h) => (
              <li key={h.street} className="flex justify-between gap-2">
                <span className="truncate text-slate-300">{h.street}</span>
                <span className="whitespace-nowrap font-mono text-slate-400">
                  {h.vehicles} veh · {h.stopped} stopped · {h.mean_speed_kmh} km/h
                </span>
              </li>
            ))}
            {!f && <li className="text-slate-500">–</li>}
          </ul>
        </Panel>

        <Panel title="Population & signs">
          <p className="text-xs text-slate-300">
            Population: <span className="font-mono">{net?.population.total.toLocaleString() ?? "–"}</span>{" "}
            <span className="text-slate-500">({net?.population.source})</span>
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Where people live is an estimate: the total spread by residential street length. Turn on the Population layer to see it.</p>
          <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
            {Object.entries(signCounts).filter(([k]) => !k.startsWith("signal")).map(([k, n]) => {
              const [kind, src] = k.split(":") as [Sign["k"], string];
              return (
                <li key={k} className="flex justify-between gap-2">
                  <span className="truncate text-slate-300">{SIGN_LABEL[kind] ?? kind}</span>
                  <span className="whitespace-nowrap font-mono text-slate-400">{n} {src}</span>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-[11px] text-slate-500">“Suggested” signs are rule-based proposals for an engineer to review, not a survey of real signs. Zoom to street level to see them.</p>
        </Panel>

        {net && <RoadSummary net={net} />}

        <Panel title="Smart crossroads">
          <ul className="flex flex-col gap-2 text-xs">
            {(net?.smart_junctions ?? []).map((j) => (
              <CrossroadRow key={j.id} name={j.name} sig={f?.signals.find((s) => s.id === j.id)} onZoom={() => flyTo(j.id)} />
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-slate-400">
            {f?.signals.some((s) => s.controlled_by === "tazyn")
              ? "Each crossroad's TAZYN controller decides its lights; the optimizer only recommends, and an independent monitor checks every step. SUMO just displays the lights. Detector data is simulated."
              : "Signals run SUMO's own programs (comparison mode). Start a run with “TAZYN controllers” to hand them to TAZYN."}
          </p>
        </Panel>

        <Panel title="What is real here">
          <dl className="flex flex-col gap-1 text-xs">
            {Object.entries(
              f?.provenance ?? {
                map: "real — OpenStreetMap (© OpenStreetMap contributors, ODbL)",
                traffic: "simulated — assumed volumes",
                field_equipment: "none — nothing is connected to real equipment",
              },
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="inline font-semibold uppercase text-slate-400">{k.replace("_", " ")}: </dt>
                <dd className="inline text-slate-300">{v}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
    </div>
    <AgentPanel />
    </div>
  );
}

const ASPECT_TEXT: Record<string, { label: string; cls: string }> = {
  G: { label: "green", cls: "text-emerald-300" },
  Y: { label: "yellow", cls: "text-amber-300" },
  R: { label: "red", cls: "text-red-300" },
};

function Aspect({ group, value }: { group: string; value: string }) {
  const a = ASPECT_TEXT[value] ?? { label: "red", cls: "text-red-300" };
  return (
    <span className="whitespace-nowrap">
      {group} <b className={a.cls}>{a.label}</b>
    </span>
  );
}

/** One smart crossroad: who decides, what it shows, what the optimizer advised and what the monitor saw. */
function CrossroadRow({ name, sig, onZoom }: { name: string; sig: CitySignal | undefined; onZoom: () => void }) {
  const c = sig?.controller;
  // The platform is what the controller's gateway reports about itself (unauthenticated): never more.
  const platform = c ? (c.platform === "qnx" ? "QNX target (gateway-reported)" : `${c.platform} build (not QNX)`) : null;
  const d = c?.last_decision;
  return (
    <li className="rounded border border-slate-800 p-1.5">
      <div className="flex items-center gap-2">
        <button className="btn !px-1.5 !py-0 !text-[11px]" aria-label={`Zoom to ${name}`} onClick={onZoom}>
          Zoom
        </button>
        <span className="flex-1 text-slate-300">{name}</span>
      </div>
      <div className="mt-1 pl-1">
        {!sig ? (
          <span className="text-slate-500">–</span>
        ) : c ? (
          <Pill tone={c.lost ? "bad" : c.platform === "qnx" ? "ok" : "info"}>decided by TAZYN · {platform}</Pill>
        ) : (
          <Pill tone="muted">SUMO program</Pill>
        )}
      </div>
      {c && (
        <div className="mt-1 grid grid-cols-2 gap-x-2 gap-y-0.5 pl-1 text-[11px] text-slate-400">
          {c.lost ? (
            <span role="alert" className="col-span-2 text-red-300">
              Controller lost ({c.lost}) — shown all red
            </span>
          ) : (
            <span className="col-span-2 flex items-center gap-3">
              <Aspect group="N-S" value={c.ns} />
              <Aspect group="E-W" value={c.ew} />
              <Pill tone={modeTone(c.mode)}>{c.mode}</Pill>
            </span>
          )}
          <span>
            plan N-S {Math.round(c.plan_ns_ms / 1000)} s · E-W {Math.round(c.plan_ew_ms / 1000)} s
          </span>
          <span>queue {sig?.queue ?? 0} stopped</span>
          <span className="col-span-2">
            advice: {c.recommendations.accepted} accepted · {c.recommendations.rejected} rejected ·{" "}
            {c.recommendations.withheld} withheld
            {d && (
              <>
                {" "}
                · last <b className={d.verdict === "ACCEPTED" ? "text-emerald-300" : "text-amber-300"}>{d.verdict}</b>
                {d.verdict !== "ACCEPTED" && ` (${d.code})`}
              </>
            )}
          </span>
          <span className={`col-span-2 ${c.monitor.violations ? "text-red-300" : "text-emerald-300"}`}>
            independent monitors: controller {c.monitor.checks} checks · display {c.monitor.display_checks} checks ·{" "}
            {c.monitor.violations} violations
          </span>
          {c.monitor.last_violation && (
            <span role="alert" className="col-span-2 text-red-300">
              last: {c.monitor.last_violation.invariant} ({c.monitor.last_violation.detail})
            </span>
          )}
        </div>
      )}
    </li>
  );
}
