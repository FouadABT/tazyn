import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { CarFront, LocateFixed, Minus, Plus, Route, Scan, X, ZoomIn } from "lucide-react";
import type { CityNetwork, CitySnapshot, Street } from "../lib/city";
import { toWorld, VEHICLE_KINDS, type Vehicle } from "../lib/cars";
import { VehiclePlayback } from "../lib/vehiclePlayback";
import {
  anchor,
  cityCenter,
  closestVehicle,
  fitBounds,
  mapLabel,
  project,
  zoomCamera,
  type Camera,
  type Target,
  type Viewport,
} from "../lib/mapCamera";
import { nearestStreet, totalLanes, type MapMode } from "../lib/roads";
import type { Sign } from "../lib/signs";
import { paintBase, paintTraffic, prepareTerrain, type CarStyle, type Layers } from "../lib/trafficPaint";

type Options = {
  net: CityNetwork;
  snap: CitySnapshot | null;
  tilt: boolean;
  layers: Layers;
  mode: MapMode;
  signs: Sign[];
  carStyle: CarStyle;
  reduced: boolean;
  showFps: boolean;
  inset: number;
  target?: Target;
};
type Point = { x: number; y: number };
type Pick = { id: string; run?: string | null } | { road: Street } | null;
const margin = 180;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function useMapPainting(
  { net, snap, tilt, layers, mode, signs, carStyle, reduced: reduceVehicles }: Options,
  cam: Camera,
  box: Viewport,
  selected?: string,
) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const meter = useRef<HTMLOutputElement>(null);
  const backdrop = useRef<HTMLCanvasElement>(null);
  const playback = useMemo(() => new VehiclePlayback(), []);
  const terrain = useMemo(() => prepareTerrain(net), [net]);
  const visible = useRef<Vehicle[]>([]);
  const latest = useRef({ snap, selected, carStyle, cam, box, reduceVehicles });
  useLayoutEffect(() => {
    latest.current = { snap, selected, carStyle, cam, box, reduceVehicles };
  });
  useEffect(() => {
    const surface = canvas.current;
    const g = surface?.getContext("2d");
    const base = backdrop.current;
    const bg = base?.getContext("2d", { alpha: false });
    if (!g || !surface || !bg || !base) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let since: number | undefined;
    let draws = 0;
    let cache: ReturnType<typeof project> | undefined;
    let rendered: typeof latest.current | undefined;
    let request = 0,
      movedAt = 0,
      dirty = false,
      reduced = latest.current.reduceVehicles;
    const render = (now: number) => {
      request = requestAnimationFrame(render);
      const state = latest.current;
      const { cam, box, snap } = state;
      // Count completed traffic paints, including intervals where animation is skipped.
      if (!meter.current || document.hidden || state.reduceVehicles !== reduced) {
        since = undefined;
        draws = 0;
      } else {
        since ??= now;
        if (now - since >= 2000) {
          meter.current.textContent = ((1000 * draws) / (now - since)).toFixed(1) + " FPS";
          since = now;
          draws = 0;
        }
      }
      const { w, h } = box;
      if (!w || !h) return;
      const resized = rendered?.box.w !== w || rendered.box.h !== h;
      if (resized) {
        surface.width = Math.round(w * dpr);
        surface.height = Math.round(h * dpr);
        base.width = Math.round((w + margin * 2) * dpr);
        base.height = Math.round((h + margin * 2) * dpr);
        base.style.width = w + margin * 2 + "px";
        base.style.height = h + margin * 2 + "px";
        bg.setTransform(dpr, 0, 0, dpr, margin * dpr, margin * dpr);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        cache = undefined;
      }
      const moved = rendered?.cam !== cam || rendered?.box !== box;
      if (moved) {
        dirty = true;
        movedAt = now;
      }
      if (
        !dirty &&
        !playback.moving &&
        rendered?.snap === snap &&
        rendered?.selected === state.selected &&
        rendered?.carStyle === state.carStyle &&
        state.reduceVehicles === reduced
      )
        return;
      reduced = state.reduceVehicles;
      playback.receive(snap, now, reduced);
      const pj = project(cam, box, tilt);
      const factor = cache ? cam.scale / cache.scale : 1;
      const left = cache ? pj.ox - factor * (cache.ox + margin) : 0;
      const top = cache ? pj.oy - factor * (cache.oy + margin) : 0;
      // Keep the streets on their own surface. Only reproject the background when the camera moves.
      if (
        !cache ||
        (dirty &&
          (now - movedAt > 85 ||
            left > 0 ||
            top > 0 ||
            left + factor * (w + 2 * margin) < w ||
            top + factor * (h + 2 * margin) < h))
      ) {
        bg.save();
        paintBase(bg, net, terrain, pj, box, margin, mode, layers, signs);
        bg.restore();
        cache = pj;
        dirty = false;
        base.style.transform = `translate(${-margin}px, ${-margin}px)`;
      } else if (moved) {
        base.style.transform = `translate(${left}px, ${top}px) scale(${factor})`;
      }
      visible.current = playback.at(now).sort((a, b) => b[2] - a[2]);
      g.clearRect(0, 0, w, h);
      g.save();
      paintTraffic(g, pj, net, snap, layers, state.carStyle, box, visible.current, state.selected);
      g.restore();
      if (since !== undefined) draws++;
      rendered = state;
    };
    request = requestAnimationFrame(render);
    return () => cancelAnimationFrame(request);
  }, [net, terrain, tilt, mode, layers, signs, playback]);
  return { canvas, backdrop, terrain, visible, meter };
}

export function TrafficCanvas(options: Options) {
  const { net, tilt, inset, target, snap } = options;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const box = useMemo(() => ({ ...size, inset: size.w >= 870 ? inset : 0 }), [size, inset]);
  const [view, setView] = useState<Camera>();
  const cam = useMemo(() => view ?? cityCenter(net, box), [view, net, box]);
  const [pick, setPick] = useState<Pick>(null);
  const car =
    pick && "id" in pick && pick.run === snap?.run_id ? snap?.frame?.vehicles.find((v) => v[0] === pick.id) : undefined;
  const road = pick && "road" in pick ? pick.road : undefined;
  const { canvas, backdrop, terrain, visible, meter } = useMapPainting(options, cam, box, car?.[0]);
  const touches = useRef(new Map<number, Point>());
  const start = useRef<Point | null>(null);
  const [cx, cy] = anchor(box);
  const min = fitBounds(net, box, tilt).scale;
  const currentCamera = useRef(cam);
  const animation = useRef<{ request: number; scale: number } | null>(null);
  useLayoutEffect(() => {
    currentCamera.current = cam;
  }, [cam]);
  const cancelZoom = useCallback(() => {
    if (animation.current) cancelAnimationFrame(animation.current.request);
    animation.current = null;
  }, []);
  useEffect(() => cancelZoom, [box, tilt, target, cancelZoom]);
  const zoom = useCallback(
    (factor: number, x = cx, y = cy) => {
      const from = currentCamera.current;
      const scale = (animation.current?.scale ?? from.scale) * factor;
      cancelZoom();
      const to = zoomCamera(from, box, tilt, scale / from.scale, x, y, min);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setView(to);
        return;
      }
      // Accumulate wheel ticks and keep the world point under the pointer fixed throughout.
      const started = performance.now();
      const advance = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - started) / 155));
        const eased = 1 - (1 - t) ** 3;
        setView(t === 1 ? to : zoomCamera(from, box, tilt, (to.scale / from.scale) ** eased, x, y, min));
        animation.current = t === 1 ? null : { request: requestAnimationFrame(advance), scale: to.scale };
      };
      animation.current = { request: requestAnimationFrame(advance), scale: to.scale };
    },
    [box, tilt, min, cx, cy, cancelZoom],
  );
  const reset = (all = false) => {
    cancelZoom();
    setView(all ? fitBounds(net, box, tilt) : undefined);
    setPick(null);
  };
  useEffect(() => {
    if (!target) return;
    setView(target);
    setPick(null);
  }, [target]);
  useLayoutEffect(() => {
    const el = canvas.current!;
    const resize = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return () => observer.disconnect();
  }, [canvas]);
  useEffect(() => {
    const el = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      zoom(Math.exp(-Math.max(-400, Math.min(400, delta)) * 0.0028), e.offsetX, e.offsetY);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [canvas, zoom]);
  const position = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const pan = (dx: number, dy: number) => {
    cancelZoom();
    setView((c) => {
      const { x, y, scale } = c ?? cam;
      return { x: x - dx / scale, y: y + dy / (scale * project(cam, box, tilt).k), scale };
    });
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const last = touches.current.get(e.pointerId);
    if (!last) return;
    const pt = position(e);
    if (start.current && distance(start.current, pt) < 5) return;
    start.current = null;
    const second = Array.from(touches.current.values()).find((p) => p !== last);
    if (second) {
      const factor = distance(pt, second) / Math.max(1, distance(last, second));
      setView((c) => zoomCamera(c ?? cam, box, tilt, factor, second.x, second.y, min));
    } else pan(pt.x - last.x, pt.y - last.y);
    touches.current.set(e.pointerId, pt);
  };
  const release = (e: PointerEvent<HTMLCanvasElement>) => {
    touches.current.delete(e.pointerId);
    if (!start.current) return;
    start.current = null;
    const pt = position(e);
    const pj = project(cam, box, tilt);
    const v = closestVehicle(visible.current, pj, pt.x, pt.y);
    const [x, y] = toWorld(pj, pt.x, pt.y);
    const street = nearestStreet(terrain.index, x, y, Math.min(80, Math.max(6, 8 / (pj.scale * pj.k))));
    setPick(v ? { id: v[0], run: snap?.run_id } : street ? { road: street } : null);
  };
  const meters = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter((d) => d * cam.scale <= 94).at(-1) ?? 5;
  return (
    <>
      <canvas ref={backdrop} className="tm-backdrop" aria-hidden="true" />
      {options.showFps && (
        <output ref={meter} className="tm-fps" aria-label="Traffic layer frame rate" aria-live="off">
          – FPS
        </output>
      )}
      <canvas
        className="tm-canvas"
        ref={canvas}
        tabIndex={0}
        aria-label="Simulated traffic in Taza. Drag or use arrow keys to pan. Use plus and minus to zoom, Home to recenter. Select a vehicle or road for details."
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          cancelZoom();
          e.currentTarget.setPointerCapture(e.pointerId);
          const pt = position(e);
          touches.current.set(e.pointerId, pt);
          start.current = touches.current.size === 1 ? pt : null;
        }}
        onPointerMove={move}
        onPointerUp={release}
        onLostPointerCapture={(e) => {
          touches.current.delete(e.pointerId);
          start.current = null;
        }}
        onDoubleClick={(e) => zoom(2, e.nativeEvent.offsetX, e.nativeEvent.offsetY)}
        onKeyDown={(e) => {
          switch (e.key) {
            case "ArrowLeft":
              pan(90, 0);
              break;
            case "ArrowRight":
              pan(-90, 0);
              break;
            case "ArrowUp":
              pan(0, 90);
              break;
            case "ArrowDown":
              pan(0, -90);
              break;
            case "=":
            case "+":
              zoom(1.55);
              break;
            case "-":
              zoom(1 / 1.55);
              break;
            case "Home":
              reset();
              break;
            case "Escape":
              setPick(null);
              break;
            default:
              return;
          }
          e.preventDefault();
        }}
      />
      {target?.name && view === target && !pick && (
        <div className="tm-marker" style={{ left: cx, top: cy }} role="status">
          {mapLabel(target.name)}
        </div>
      )}
      <div className="tm-zoom tm-float" role="group" aria-label="Map navigation">
        <button title="Zoom in" aria-label="Zoom in" disabled={cam.scale >= 15} onClick={() => zoom(1.55)}>
          <Plus />
        </button>
        <button title="Zoom out" aria-label="Zoom out" disabled={cam.scale <= min} onClick={() => zoom(1 / 1.55)}>
          <Minus />
        </button>
        <button title="Show whole city" aria-label="Show whole city" onClick={() => reset(true)}>
          <Scan />
        </button>
        <button title="Recenter on downtown" aria-label="Recenter on downtown" onClick={() => reset()}>
          <LocateFixed />
        </button>
      </div>
      <div className="tm-scale" style={{ width: meters * cam.scale }}>
        {meters >= 1000 ? meters / 1000 + " km" : meters + " m"}
      </div>
      {(car || road) && (
        <div className="tm-pick tm-float" role="region" aria-label="Selection">
          {car && (
            <>
              <CarFront />
              <div>
                <strong>{VEHICLE_KINDS[car[5]]?.label ?? car[5]}</strong>
                <span>{Math.round(car[3])} km/h · Simulated vehicle</span>
              </div>
              <button
                title="Locate vehicle"
                aria-label="Locate vehicle"
                onClick={() => {
                  cancelZoom();
                  const position = visible.current.find((v) => v[0] === car[0]) ?? car;
                  setView({ x: position[1], y: position[2], scale: Math.max(4, cam.scale) });
                }}
              >
                <ZoomIn />
              </button>
            </>
          )}
          {road && (
            <>
              <Route />
              <div>
                <strong>{mapLabel(road.n) || road.k.replaceAll("_", " ")}</strong>
                <span>
                  {totalLanes(road)} lane{totalLanes(road) !== 1 ? "s" : ""}
                  {road.l[1] === 0 ? " · One way" : ""} · {road.v} km/h {road.vs ? "limit" : "assumed"}
                </span>
                <span>
                  Est. capacity {road.cap.toLocaleString()} vehicles/h{road.ls ? "" : " · Assumed lanes"}
                </span>
              </div>
            </>
          )}
          <button aria-label="Clear selection" onClick={() => setPick(null)}>
            <X />
          </button>
        </div>
      )}
    </>
  );
}
