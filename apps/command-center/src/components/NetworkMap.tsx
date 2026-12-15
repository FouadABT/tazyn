import { useEffect, useMemo, useRef, useState } from "react";
import {
  Ambulance,
  CarFront,
  CircleParking,
  Crosshair,
  LocateFixed,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Siren,
  TrafficCone,
} from "lucide-react";
import type { CityNetwork } from "../lib/city";
import { type Layer, type Mobility, shortName } from "../lib/mobility";

type Camera = { x: number; y: number; zoom: number };
const home: Camera = { x: 7770, y: 4820, zoom: 1 };
const layers = [
  ["junctions", "Traffic", CarFront],
  ["emergency", "Emergency", Siren],
  ["parking", "Parking", CircleParking],
] as const;

function canvasContext(el: HTMLCanvasElement, w: number, h: number) {
  const pixel = Math.min(2, window.devicePixelRatio || 1);
  el.width = Math.round(w * pixel);
  el.height = Math.round(h * pixel);
  const c = el.getContext("2d");
  c?.setTransform(pixel, 0, 0, pixel, 0, 0);
  return c;
}
function streetMap(
  c: CanvasRenderingContext2D,
  network: CityNetwork,
  w: number,
  h: number,
  cam: Camera,
  scale: number,
) {
  const sx = (x: number) => w / 2 + (x - cam.x) * scale,
    sy = (y: number) => h / 2 - (y - cam.y) * scale;
  c.fillStyle = "#ebeee9";
  c.fillRect(0, 0, w, h);
  const paths = [new Path2D(), new Path2D(), new Path2D()];
  const places = new Map<string, { x: number; y: number; angle: number; length: number }>();
  for (const street of network.streets) {
    const i = /primary|trunk/.test(street.k) ? 2 : /tertiary|secondary/.test(street.k) ? 1 : 0;
    const path = paths[i]!;
    const p = street.p,
      x = sx(p[0]!),
      y = sy(p[1]!);
    if (x < -440 || x > w + 440 || y < -440 || y > h + 440) continue;
    path.moveTo(x, y);
    for (let j = 2; j < p.length; j += 2) path.lineTo(sx(p[j]!), sy(p[j + 1]!));
    if ((!i && cam.zoom < 2) || !street.n) continue;
    const name = street.n
      .split(/[\u0600-\u06FF]/)[0]!
      .trim()
      .replace("Avenue ", "Av. ")
      .replace("Boulevard ", "Bd. ");
    const dx = sx(p.at(-2)!) - x,
      dy = sy(p.at(-1)!) - y,
      length = Math.hypot(dx, dy);
    const mx = x + dx / 2,
      my = y + dy / 2;
    if (
      !name ||
      name.length > 32 ||
      mx < 65 ||
      mx > w - 70 ||
      my < 63 ||
      my > h - 40 ||
      length < (places.get(name)?.length ?? 0)
    )
      continue;
    places.set(name, { x: mx, y: my, length, angle: Math.atan2(dy, dx) + (dx < 0 ? Math.PI : 0) });
  }
  const factor = Math.min(2.9, Math.pow(cam.zoom, 0.55));
  c.lineJoin = "round";
  c.lineCap = "round";
  const stroke = (i: number, color: string, width: number) => {
    c.strokeStyle = color;
    c.lineWidth = width * factor;
    c.stroke(paths[i]!);
  };
  stroke(0, "#e0e6e1", 3.8);
  stroke(0, "#ffffff", 2.55);
  stroke(1, "#d1dcd7", 6.4);
  stroke(1, "#fff", 4.6);
  stroke(2, "#bed1c9", 9);
  stroke(2, "#fff", 7);
  stroke(2, "#cee2d9", 3.65);
  const occupied = network.smart_junctions.map((j) => ({ x: sx(j.x), y: sy(j.y) }));
  for (const [name, pos] of [...places].sort((a, b) => b[1].length - a[1].length)) {
    if (occupied.some((l) => Math.abs(l.x - pos.x) < 112 && Math.abs(l.y - pos.y) < 56)) continue;
    c.save();
    c.translate(pos.x, pos.y);
    c.rotate(pos.angle);
    c.textAlign = "center";
    c.font = "600 11px Manrope Variable, sans-serif";
    c.lineWidth = 3.6;
    c.strokeStyle = "#ffffff";
    c.strokeText(name, 0, 3);
    c.fillStyle = "#536c69";
    c.fillText(name, 0, 3);
    c.restore();
    occupied.push(pos);
  }
  for (const p of network.pois) {
    if (!p.name || !["hospital", "marketplace", "quarter", "university"].includes(p.kind) || !/^[A-Za-z]/.test(p.name))
      continue;
    const x = sx(p.x),
      y = sy(p.y);
    if (
      x < 45 ||
      x > w - 50 ||
      y < 72 ||
      y > h - 40 ||
      occupied.some((l) => Math.abs(l.x - x) < 90 && Math.abs(l.y - y) < 37)
    )
      continue;
    c.font = "bold 11px Manrope Variable, sans-serif";
    c.textAlign = "center";
    c.lineWidth = 3;
    const label = p.kind === "hospital" ? "+  " + p.name : p.name;
    c.strokeStyle = "#ffffff";
    c.strokeText(label, x, y);
    c.fillStyle = p.kind === "hospital" ? "#ad4f53" : "#607677";
    c.fillText(label, x, y);
    occupied.push({ x, y });
  }
}

export function NetworkMap({
  m,
  layer,
  onLayer,
  selectedParking,
  onParking,
  onJunction,
}: {
  m: Mobility;
  layer: Layer;
  onLayer: (layer: Layer) => void;
  selectedParking?: string;
  onParking: (id: string) => void;
  onJunction: (id: string) => void;
}) {
  const { network, frame, recording, sample, cursor, replay, trip, focus } = m;
  const base = useRef<HTMLCanvasElement>(null),
    live = useRef<HTMLCanvasElement>(null),
    wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 680, h: 500 });
  const [cam, setCam] = useState(home);
  const drag = useRef<{ x: number; y: number; camera: Camera } | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const node = wrap.current!;
    const resize = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setSize({ w: r.width, h: r.height });
    });
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    if (!wide) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setWide(false);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [wide]);
  const { w, h } = size;
  const scale = Math.min(w / 2100, h / 3530) * cam.zoom;
  const project = useMemo(
    () => (x: number, y: number) => ({ left: w / 2 + (x - cam.x) * scale, top: h / 2 - (y - cam.y) * scale }),
    [cam, scale, w, h],
  );
  const zoom = (amount: number) => setCam((old) => ({ ...old, zoom: Math.min(15, Math.max(0.42, old.zoom * amount)) }));
  useEffect(() => {
    if (!network || !base.current) return;
    const c = canvasContext(base.current, w, h);
    if (c) streetMap(c, network, w, h, cam, scale);
  }, [network, w, h, cam, scale]);
  useEffect(() => {
    if (!live.current) return;
    const c = canvasContext(live.current, w, h);
    if (!c) return;
    c.lineCap = "round";
    c.lineJoin = "round";
    function line(path: number[], color: string, width: number, dash = false) {
      if (!c || path.length < 4) return;
      c.beginPath();
      for (let i = 0; i < path.length; i += 2) {
        const { left, top } = project(path[i]!, path[i + 1]!);
        if (i === 0) c.moveTo(left, top);
        else c.lineTo(left, top);
      }
      c.strokeStyle = "white";
      c.lineWidth = width + 3;
      c.stroke();
      c.setLineDash(dash ? [6, 6] : []);
      c.lineWidth = width;
      c.strokeStyle = color;
      c.stroke();
      c.setLineDash([]);
    }
    if (layer === "junctions") {
      for (const v of frame?.vehicles ?? []) {
        const p = project(v[1], v[2]);
        c.fillStyle = v[3] < 5 ? "#cd5d2d" : "#138679";
        c.beginPath();
        c.arc(p.left, p.top, 2.5, 0, 2 * Math.PI);
        c.fill();
      }
    }
    if (layer !== "parking") {
      const trail = (recording?.samples.slice(0, cursor + 1) ?? []).flatMap((s) => {
        const a = s.ambulances[0];
        return a?.x != null && a.y != null ? [a.x, a.y] : [];
      });
      line(replay ? trail : (trip?.shape ?? []), "#ef693d", 4);
      for (const detour of trip?.proposals ?? [])
        if (detour.status === "pending") line(detour.shape, "#7358cf", 4, true);
      for (const road of frame?.closures ?? [])
        if (road.status !== "open") line(road.shape, "#b13c45", 5, road.status === "reported");
    }
  }, [sample, frame, layer, project, w, h, trip, cursor, replay, recording]);
  const meter = scale > 0.5 ? 100 : scale > 0.16 ? 250 : 500;
  return (
    <div
      ref={wrap}
      className={"network-map" + (wide ? " expanded" : "")}
      role="region"
      aria-label="Interactive street map of Taza"
    >
      <canvas ref={base} aria-hidden="true" />
      <canvas
        ref={live}
        aria-label="Taza street network. Select a junction from the map or the list below."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, camera: cam };
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d && scale)
            setCam({
              ...d.camera,
              x: d.camera.x - (e.clientX - d.x) / scale,
              y: d.camera.y + (e.clientY - d.y) / scale,
            });
        }}
      />
      {!network && (
        <div className="map-fallback">
          {m.netError ? (
            <>
              <p>Street map unavailable</p>
              <button className="action" onClick={m.retry}>
                Reconnect
              </button>
            </>
          ) : (
            "Loading the street map…"
          )}
        </div>
      )}
      {layer !== "parking" &&
        m.junctions.map((j, i) => {
          const p = project(j.x, j.y);
          const active = focus?.id === j.id;
          const label = j.name.split(" × ")[0]!;
          if (p.left < 0 || p.top < 0 || p.left > w || p.top > h) return null;
          return (
            <button
              key={j.id}
              className={"map-pin" + (active ? " chosen" : "") + (j.lost ? " lost" : "")}
              style={p}
              onClick={() => onJunction(j.id)}
              aria-label={j.name}
              aria-pressed={active}
            >
              <span>{active ? <TrafficCone size={17} /> : i + 1}</span>
              <b className={p.left > w * 0.57 ? "to-left" : ""}>{active ? shortName(j.name) : shortName(label)}</b>
            </button>
          );
        })}
      {layer === "parking" &&
        network?.parking.map((a) => {
          const p = project(a.x, a.y);
          if (p.left < 0 || p.top < 0 || p.left > w || p.top > h) return null;
          return (
            <button
              key={a.id}
              style={p}
              className={"map-pin lot" + (a.id === selectedParking ? " chosen" : "")}
              onClick={() => onParking(a.id)}
              aria-label={a.name}
            >
              <span>P</span>
            </button>
          );
        })}
      {layer !== "parking" &&
        m.trips.map(
          (t) =>
            t.x != null &&
            t.y != null && (
              <button
                key={t.id}
                className="map-van"
                style={project(t.x, t.y)}
                onClick={() => m.selectTrip(t)}
                aria-label={"Select " + t.id}
              >
                <Ambulance size={17} />
              </button>
            ),
        )}
      <div className="map-controls" role="group" aria-label="Map layer">
        {layers.map(([key, label, Icon]) => (
          <button key={key} onClick={() => onLayer(key)} aria-pressed={layer === key}>
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>
      <div className="map-tools">
        <button aria-label={wide ? "Exit full screen" : "Expand map"} onClick={() => setWide(!wide)}>
          {wide ? <Minimize2 /> : <Maximize2 />}
        </button>
        <button
          aria-label="Zoom to selection"
          title="Zoom to selection"
          onClick={() => {
            const p = layer === "parking" ? network?.parking.find((a) => a.id === selectedParking) : focus;
            if (p) setCam({ x: p.x, y: p.y, zoom: 2.7 });
          }}
        >
          <LocateFixed />
        </button>
        <button aria-label="Reset map" onClick={() => setCam(home)}>
          <Crosshair />
        </button>
        <button aria-label="Zoom in" onClick={() => zoom(1.5)}>
          <Plus />
        </button>
        <button aria-label="Zoom out" onClick={() => zoom(1 / 1.5)}>
          <Minus />
        </button>
      </div>
      <span className="map-scale" style={{ width: meter * scale }}>
        {meter} m
      </span>
      <span className="osm">© OpenStreetMap contributors · ODbL</span>
    </div>
  );
}
