import { type CityNetwork, type CitySnapshot, type Street } from "./city";
import { indexStreets, type MapMode, offsetLine, smoothLine, streetStyle, totalLanes } from "./roads";
import { speedColour, drawVehicle, type Proj, type Vehicle, sx, sy } from "./cars";
import { drawSign, type Sign } from "./signs";
import { createCityBlocks } from "./cityBlocks";
import { drawSignalHead, headAspect, groupAspect, LAMP_COLOUR } from "./signals";
import { mapLabel } from "./mapCamera";

export type Layers = {
  signs: boolean;
  places: boolean;
  signals: boolean;
  parking: boolean;
  population: boolean;
  scenery: boolean;
};
export type CarStyle = "paint" | "speed";
const ASPHALT = "#94a3ab";

export function prepareTerrain(net: CityNetwork) {
  const smooth = net.streets.map((s) => (s.p.length > 4 ? { ...s, p: smoothLine(s.p) } : s));
  return { index: indexStreets(smooth), blocks: createCityBlocks(net) };
}

function labels(
  g: CanvasRenderingContext2D,
  p: Proj,
  net: CityNetwork,
  order: { s: Street }[],
  margin: number,
  w: number,
  h: number,
  places: boolean,
) {
  g.save();
  g.textAlign = "center";
  g.lineJoin = "round";
  const seen = new Set<string>();
  const reserved = net.smart_junctions.map((j) => ({ x: sx(p, j.x), y: sy(p, j.y) - 30, dx: 89, dy: 48 }));
  function name(text: string, x: number, y: number, angle: number, poi = false) {
    if (!text || seen.has(text) || x < -margin || y < -margin || x > w + margin || y > h + margin) return;
    g.font = (poi ? "bold 11px" : "650 11px") + " 'Manrope Variable', sans-serif";
    const width = g.measureText(text).width / 2;
    if (width > 98) return;
    const dx = width * Math.abs(Math.cos(angle)) + 14,
      dy = width * Math.abs(Math.sin(angle)) + 13;
    if (reserved.some((b) => Math.abs(b.x - x) < dx + b.dx && Math.abs(b.y - y) < dy + b.dy)) return;
    reserved.push({ x, y, dx, dy });
    seen.add(text);
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.lineWidth = 3.5;
    g.strokeStyle = "rgba(255,255,255,.93)";
    g.strokeText(text, 0, 4);
    g.fillStyle = poi ? "#247364" : "#435659";
    g.fillText(text, 0, 4);
    g.restore();
  }
  if (places)
    for (const poi of net.pois) {
      if (
        !poi.name ||
        p.scale < 0.17 ||
        (p.scale < 0.65 && !["quarter", "hospital", "university", "marketplace"].includes(poi.kind))
      )
        continue;
      name((poi.kind === "hospital" ? "+  " : "") + mapLabel(poi.name), sx(p, poi.x), sy(p, poi.y) - 10, 0, true);
    }
  const streets = order
    .filter(({ s }) => s.n)
    .map(({ s }) => {
      const dx = (s.p.at(-2)! - s.p[0]!) * p.scale,
        dy = (s.p[1]! - s.p.at(-1)!) * p.scale * p.k;
      return { s, dx, dy, len: Math.hypot(dx, dy) };
    })
    .sort((a, b) => b.len - a.len);
  for (const { s, dx, dy, len } of streets) {
    if (len < 48 || p.scale < 0.11) continue;
    const angle = Math.atan2(dy, dx) + (dx < 0 ? Math.PI : 0);
    const offset = 12 + totalLanes(s) * 1.7 * p.scale;
    name(
      mapLabel(s.n),
      sx(p, s.p[0]!) + dx / 2 + Math.sin(angle) * offset,
      sy(p, s.p[1]!) + dy / 2 - Math.cos(angle) * offset,
      angle,
    );
  }
  g.restore();
}

export function paintBase(
  g: CanvasRenderingContext2D,
  net: CityNetwork,
  terrain: ReturnType<typeof prepareTerrain>,
  sp: Proj,
  size: { w: number; h: number },
  M: number,
  mode: MapMode,
  layers: Layers,
  signs: Sign[],
) {
  g.fillStyle = "#e7eee6";
  g.fillRect(-M, -M, size.w + 2 * M, size.h + 2 * M);
  if (layers.scenery) {
    g.save();
    terrain.blocks(g, sp, size.w, size.h, M);
    g.restore();
  }
  g.lineCap = "round";
  g.lineJoin = "round";
  const { streets: smooth, boxes } = terrain.index;
  const wx0 = (-M - sp.ox) / sp.scale - 20;
  const wx1 = (size.w + M - sp.ox) / sp.scale + 20;
  const wy0 = (sp.oy - (size.h + M)) / (sp.scale * sp.k) - 20;
  const wy1 = (sp.oy + M) / (sp.scale * sp.k) + 20;
  const visible = (i: number) =>
    boxes[i * 4 + 2]! >= wx0 && boxes[i * 4]! <= wx1 && boxes[i * 4 + 3]! >= wy0 && boxes[i * 4 + 1]! <= wy1;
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
        g.fillStyle = "#6e3fa0";
        g.font = "10px sans-serif";
        g.fillText(String(n), sx(sp, cx) - 10, sy(sp, cy) + 3);
      }
    }
  }
  // Batches in drawing order: thin roads first so main roads are drawn on top.
  const order = smooth
    .map((s, i) => ({ s, i }))
    .filter(({ i }) => visible(i))
    .sort(
      (a, b) => totalLanes(a.s) - totalLanes(b.s) || Number(b.s.k === "residential") - Number(a.s.k === "residential"),
    );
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
  if (sp.scale >= 0.67) {
    // Street level: asphalt at real width (3.2 m per lane), junction areas, centre line, then the mode colour
    // as kerb lines along both sides.
    const laneM = 3.2;
    // pavement edge (1.4 m each side) under the asphalt, so every road has a clean border
    for (const { s } of order) add("#fafbf7", Math.max(3, (totalLanes(s) * laneM + 2.8) * sp.scale), 1, s.p);
    flush();
    const junctions = new Path2D();
    for (const q of net.junctions) {
      junctions.moveTo(sx(sp, q[0]!), sy(sp, q[1]!));
      for (let i = 2; i < q.length; i += 2) junctions.lineTo(sx(sp, q[i]!), sy(sp, q[i + 1]!));
      junctions.closePath();
    }
    g.strokeStyle = "#fafbf7"; // round-joined outlines soften the junction polygons' corners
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
      if (sp.scale >= 1.1) {
        for (let i = 1; i < total; i++) {
          const o = total * laneM * 0.5 - i * laneM;
          if (s.l[1] !== 0 && Math.abs(o - split) < 0.01) continue;
          add("rgba(255,255,255,0.84)", mark, 1, offsetLine(s.p, o));
        }
      }
    }
    flush([2.5 * sp.scale, 5 * sp.scale]);
    for (const { s } of order) {
      if (s.l[1] === 0 || totalLanes(s) >= 4) continue;
      add("rgba(255,255,255,0.84)", mark, 1, offsetLine(s.p, ((s.l[0] - s.l[1]) / 2) * laneM));
    }
    flush([3 * sp.scale, 3 * sp.scale]);
    for (const { s } of order) {
      if (s.l[1] === 0 || totalLanes(s) < 4) continue;
      add("rgba(255,241,193,0.9)", mark * 1.3, 1, offsetLine(s.p, ((s.l[0] - s.l[1]) / 2) * laneM));
    }
    flush();
    for (const { s } of order) {
      if (mode === "class") continue;
      const st = streetStyle(s, mode, sp.scale);
      const half = (totalLanes(s) * laneM) / 2;
      const w = Math.max(2, 0.5 * sp.scale);
      const a = st.alpha;
      add(st.colour, w, a, offsetLine(s.p, half));
      add(st.colour, w, a, offsetLine(s.p, -half));
    }
    flush();
  } else {
    for (const { s } of order) add("#fbfcfa", Math.max(2, streetStyle(s, mode, sp.scale).width * 2.3 + 1.6), 1, s.p);
    flush();
    for (const { s } of order) {
      const st = streetStyle(s, mode, sp.scale);
      const color =
        mode === "class"
          ? /primary|trunk|secondary|motorway/.test(s.k)
            ? "#778e96"
            : s.k === "tertiary"
              ? "#8da1a5"
              : "#b2c2c1"
          : st.colour;
      add(color, Math.max(1.15, st.width * 2.1), st.alpha, s.p);
    }
    flush();
  }
  labels(g, sp, net, order, M, size.w, size.h, layers.places);
  if (layers.signs && sp.scale >= 1.1) {
    // far signs first so nearer ones overlap them in the tilted view
    for (const s of [...signs].sort((a, b) => b.y - a.y)) {
      const px = sx(sp, s.x);
      const py = sy(sp, s.y);
      if (px < -M || py < -M || px > size.w + M || py > size.h + M) continue;
      drawSign(g, sp, s);
    }
  }
}

export function paintTraffic(
  g: CanvasRenderingContext2D,
  pj: Proj,
  nt: CityNetwork,
  sn: CitySnapshot | null,
  ly: Layers,
  cs: CarStyle,
  sz: { w: number; h: number },
  cars: Vehicle[],
  selected?: string,
) {
  const captions: { x: number; y: number; w: number }[] = [];
  if (selected) {
    const car = cars.find((v) => v[0] === selected);
    if (car) {
      g.beginPath();
      g.arc(sx(pj, car[1]), sy(pj, car[2]) - pj.lift, Math.max(14, 3.6 * pj.scale), 0, Math.PI * 2);
      g.fillStyle = "rgba(13,148,136,.25)";
      g.fill();
      g.strokeStyle = "white";
      g.lineWidth = 5;
      g.stroke();
      g.strokeStyle = "#007967";
      g.lineWidth = 2.5;
      g.stroke();
    }
  }
  if (ly.parking) {
    // where cars are going: a thin line from each parking-bound vehicle to its car park
    g.strokeStyle = "rgba(14,114,149,0.50)";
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
    // At city scale a small point preserves the vehicle's position without hiding its neighbors.
    if (pj.scale < 0.18 && kind !== "a") {
      g.beginPath();
      g.arc(px, py, Math.max(2.2, pj.scale * 21), 0, Math.PI * 2);
      g.fillStyle = cs === "speed" ? speedColour(v) : "#176d76";
      g.fill();
      g.strokeStyle = "#fff";
      g.lineWidth = 1;
      g.stroke();
    } else drawVehicle(g, pj, x, y, a, kind, id, v < 5, cs === "speed" ? speedColour(v) : undefined);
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
        g.fillStyle = "#233c50";
        g.font = "10px sans-serif";
        g.fillText(`${o?.occupied ?? "–"}/${pa.capacity}`, px + 11, py - 9);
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
    if (!ly.signals) continue;
    if (pj.scale < 0.18 && !lost) {
      g.fillStyle = "#1e3540";
      g.beginPath();
      g.roundRect(jx - 9, jy - 6, 18, 12, 4);
      g.fill();
      for (const direction of ["NS", "EW"] as const) {
        const aspect = groupAspect(sig, heads, direction);
        g.fillStyle = aspect === "?" ? "#b7c8cf" : LAMP_COLOUR[aspect];
        g.beginPath();
        g.arc(jx + (direction === "NS" ? -3.8 : 3.8), jy, 2.8, 0, Math.PI * 2);
        g.fill();
      }
      continue;
    }
    let captionY = jy - 62;
    if (street && heads.length) {
      const lampH = Math.max(16, Math.min(36, pj.scale * 6.2));
      for (const h of heads) {
        captionY = Math.min(captionY, sy(pj, h.y) - pj.lift * 3 - lampH - 24);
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
          g.fillStyle = "#184843";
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
      g.strokeStyle = "#5a6b6a";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(jx, jy);
      g.lineTo(jx, jy - poleH);
      g.stroke();
      const lampH = 20;
      drawSignalHead(g, jx - 7, jy - poleH, lampH, groupAspect(sig, heads, "NS"));
      drawSignalHead(g, jx + 7, jy - poleH, lampH, groupAspect(sig, heads, "EW"));
      g.fillStyle = "#253e40";
      g.font = "8px sans-serif";
      g.textAlign = "center";
      g.fillText("NS", jx - 7, jy - poleH - lampH - 3);
      g.fillText("EW", jx + 7, jy - poleH - lampH - 3);
      g.textAlign = "start";
    }

    if (pj.scale < 0.13 && !lost) continue;
    const label = mapLabel(street ? j.name : j.name.split(" × ")[0]!) + (lost ? " · Link lost" : "");
    g.font = "bold 11px 'Manrope Variable', sans-serif";
    const width = g.measureText(label).width + 24;
    const tx = jx, ty = captionY;
    if (captions.some((b) => Math.abs(b.x - tx) < (b.w + width) / 2 + 5 && Math.abs(b.y - ty) < 32) && !lost) continue;
    captions.push({ x: tx, y: ty, w: width });
    g.save();
    g.fillStyle = lost ? "#96332d" : "#153e3d";
    g.beginPath();
    g.roundRect(tx - width / 2, ty - 13, width, 26, 8);
    g.fill();
    g.beginPath();
    g.moveTo(tx - 5, ty + 12);
    g.lineTo(tx, ty + 18);
    g.lineTo(tx + 5, ty + 12);
    g.fill();
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.fillText(label, tx, ty + 4);
    g.restore();
  }
}
