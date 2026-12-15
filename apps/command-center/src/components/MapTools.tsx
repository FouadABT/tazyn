import { useEffect, useRef, useState } from "react";
import { Box, Clock3, Layers3, Map, Maximize2, Minimize2, Mountain, Play, Settings2, Square, X } from "lucide-react";
import { cityApi, type CityStrategy, type SignalMode } from "../lib/city";
import { type Mobility, messageOf } from "../lib/mobility";
import { SLOPE_BUCKETS } from "../lib/geo/grade";
import { LANE_BUCKETS, MODE_LABEL, type MapMode, SPEED_BUCKETS } from "../lib/roads";
import { type Layers, type CarStyle } from "../lib/trafficPaint";
import type { MotionMode, useVehicleMotion } from "../lib/vehicleMotion";

export type Display = {
  threeD: boolean;
  tilt: boolean;
  expanded: boolean;
  layers: Layers;
  mode: MapMode;
  carStyle: CarStyle;
  showFps: boolean;
};
export const defaults: Display = {
  threeD: true,
  tilt: true,
  expanded: false,
  layers: { signals: true, places: true, scenery: true, signs: false, parking: false, population: false },
  mode: "class",
  carStyle: "paint",
  showFps: false,
};
const layerNames: Record<keyof Layers, string> = {
  signals: "Traffic lights",
  places: "Landmarks",
  scenery: "Buildings & trees",
  parking: "Parking & routes",
  signs: "Road signs · street level",
  population: "Estimated population",
};
const speeds = [1, 5, 10, 30, 60];

export function MapTools({
  display,
  motion,
  update,
  signError,
}: {
  display: Display;
  motion: ReturnType<typeof useVehicleMotion>;
  update: (value: Partial<Display>) => void;
  signError: string;
}) {
  const { tilt, expanded, layers, carStyle } = display;
  const canvasMode = display.mode === "slope" ? "class" : display.mode;
  const mode = display.threeD ? display.mode : canvasMode;
  const [open, setOpen] = useState(false);
  const tools = useRef<HTMLDivElement>(null);
  useDismiss(tools, open, setOpen);
  return (
    <>
      <div className="tm-tools" ref={tools}>
        <div role="group" aria-label="Perspective" className="tm-float tm-segment">
          <button aria-pressed={display.threeD} onClick={() => update({ threeD: true })}>
            <Mountain /> 3D
          </button>
          {[true, false].map((v) => (
            <button
              key={String(v)}
              aria-pressed={!display.threeD && tilt === v}
              onClick={() => update({ tilt: v, threeD: false, mode: canvasMode })}
            >
              {v ? <Box /> : <Map />}
              {v ? "2.5D" : "Flat"}
            </button>
          ))}
        </div>
        <button className="tm-float" aria-label="Map layers" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Layers3 />
          <span>Layers</span>
        </button>
        <button
          className="tm-float"
          title={expanded ? "Exit full screen" : "Full screen"}
          aria-label={expanded ? "Exit full screen" : "Full screen"}
          onClick={() => update({ expanded: !expanded })}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </button>
        {open && (
          <section className="tm-float tm-pop tm-layers">
            <div className="tm-between">
              <h2>Map layers</h2>
              <button aria-label="Close layers" onClick={() => setOpen(false)}>
                <X />
              </button>
            </div>
            <label>
              Vehicle motion
              <select value={motion.mode} onChange={(e) => motion.choose(e.target.value as MotionMode)}>
                <option value="system">System · {motion.systemReduced ? "reduced" : "smooth"}</option>
                <option value="smooth">Smooth</option>
                <option value="stepped">Step by step</option>
              </select>
            </label>
            <label>
              Show frame rate
              <input
                type="checkbox"
                role="switch"
                checked={display.showFps}
                onChange={() => update({ showFps: !display.showFps })}
              />
            </label>
            <label>
              Road colors
              <select value={mode} onChange={(e) => update({ mode: e.target.value as MapMode })}>
                {(Object.keys(MODE_LABEL) as MapMode[])
                  .filter((v) => display.threeD || v !== "slope")
                  .map((v) => (
                    <option key={v} value={v}>
                      {v === "class" ? "Standard" : MODE_LABEL[v]}
                    </option>
                  ))}
              </select>
            </label>
            {mode === "slope" && <p>Estimated from the terrain. A 10% slope rises or falls 10 m over 100 m.</p>}
            <label>
              Vehicles
              <select value={carStyle} onChange={(e) => update({ carStyle: e.target.value as CarStyle })}>
                <option value="paint">Natural colors</option>
                <option value="speed">By speed</option>
              </select>
            </label>
            {(Object.keys(layerNames) as (keyof Layers)[]).map((key) => (
              <label key={key}>
                {layerNames[key]}
                <input
                  type="checkbox"
                  role="switch"
                  checked={layers[key]}
                  onChange={() => update({ layers: { ...layers, [key]: !layers[key] } })}
                />
              </label>
            ))}
            {layers.signs && signError && <p role="alert">{signError}</p>}
            {layers.population && <p>Darker purple marks higher estimated density.</p>}
            <button
              className="tm-link"
              onClick={() => update({ layers: defaults.layers, mode: defaults.mode, carStyle: defaults.carStyle })}
            >
              Reset layers
            </button>
          </section>
        )}
      </div>
      {(carStyle === "speed" || mode !== "class") && (
        <div className="tm-key tm-float">
          {carStyle === "speed" && (
            <div>
              <strong>Vehicles · km/h</strong>
              {[
                ["#ef4444", "<5"],
                ["#f59e0b", "5–24"],
                ["#22c55e", "25+"],
              ].map(([color, label]) => (
                <span key={label}>
                  <i style={{ background: color }} />
                  {label}
                </span>
              ))}
            </div>
          )}
          {mode === "slope" && (
            <section className="tm-slope-key" aria-label="Estimated road slope">
              <strong>Road slope</strong>
              <small>Terrain estimate</small>
              {SLOPE_BUCKETS.map(({ label, colour }) => (
                <span key={label}>
                  <i style={{ background: colour }} />
                  {label}
                </span>
              ))}
            </section>
          )}
          {(mode === "lanes" || mode === "speed") && (
            <div>
              <strong>{mode === "lanes" ? "Lanes" : "Limit · km/h"}</strong>
              {(mode === "lanes" ? LANE_BUCKETS : SPEED_BUCKETS).map((b) => (
                <span key={b.label}>
                  <i style={{ background: b.colour }} />
                  {b.label.split(" ")[0] === "≤" ? "≤30" : b.label.replace(" km/h", "").split(" lane")[0]}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function useDismiss(ref: React.RefObject<HTMLElement | null>, open: boolean, setOpen: (v: boolean) => void) {
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [ref, open, setOpen]);
}
const hourName = (h: number) => String(h).padStart(2, "0") + ":00";
export function SimulationBar({ m }: { m: Mobility }) {
  const { snap, link } = m;
  const active = snap?.status === "running" || snap?.status === "preparing";
  const realtime = active && !!snap?.run.realtime;
  const [start, setStart] = useState(8);
  const [duration, setDuration] = useState(3);
  const [signals, setSignals] = useState<SignalMode>("tazyn");
  const [strategy, setStrategy] = useState<CityStrategy>("queue-weighted");
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const stop = useRef<HTMLDialogElement>(null);
  useDismiss(ref, open, setOpen);
  const disabled = busy || !snap || link !== "open";
  const act = async (action: () => Promise<unknown>) => {
    setError("");
    setBusy(true);
    try {
      await action();
      setOpen(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const clock = snap?.frame?.clock ?? hourName(active ? (snap.run.start_hour ?? start) : start) + ":00";
  return (
    <div className="tm-player tm-float" ref={ref}>
      {(error || snap?.error || link !== "open") && (
        <div className="tm-warning tm-float" role="alert">
          {link !== "open"
            ? snap?.frame
              ? "Reconnecting · Showing last known traffic"
              : "Connecting to the city simulation…"
            : error || snap?.error}
          {error && (
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              <X />
            </button>
          )}
        </div>
      )}
      <div className="tm-clock">
        <Clock3 />
        <div>
          <span>{active ? "Simulation time" : snap?.frame ? "Last frame" : "Start time"}</span>
          <strong>{clock}</strong>
        </div>
      </div>
      <div role="group" aria-label="Simulation speed" className="tm-speeds tm-segment">
        {speeds.map((v) => (
          <button
            key={v}
            aria-pressed={(active ? snap.speed : speed) === v}
            title={realtime ? "Real-time controller runs at 1×" : v + "× simulation speed"}
            disabled={disabled || snap.status === "preparing" || realtime}
            onClick={() => (active ? void act(() => cityApi.speed(v)) : setSpeed(v))}
          >
            {v}×
          </button>
        ))}
      </div>
      <button
        className="tm-gear"
        aria-label="Simulation settings"
        title="Simulation settings"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Settings2 />
      </button>
      <button
        className={active ? "tm-stop" : "tm-start"}
        disabled={disabled || !m.network}
        aria-label={active ? "Stop simulation" : "Start simulation"}
        onClick={() =>
          active ? stop.current?.showModal() : void act(() => cityApi.start(start, duration, speed, signals, strategy))
        }
      >
        {active ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
        {active ? "Stop" : "Start"}
      </button>
      <dialog className="tm-stop-dialog tm-float" ref={stop} aria-label="Stop simulation">
        <h2>Stop the simulation?</h2>
        <p>This ends the current run for everyone watching it.</p>
        <div>
          <button onClick={() => stop.current?.close()}>Keep running</button>
          <button
            className="tm-stop"
            disabled={disabled || !active}
            onClick={() => {
              stop.current?.close();
              void act(cityApi.stop);
            }}
          >
            Stop simulation
          </button>
        </div>
      </dialog>
      {open && (
        <section className="tm-pop tm-settings tm-float">
          <div className="tm-between">
            <h2>Simulation settings</h2>
            <button aria-label="Close settings" onClick={() => setOpen(false)}>
              <X />
            </button>
          </div>
          {active ? (
            <>
              <p>
                {m.source} ·{" "}
                {snap.run.signals === "sumo"
                  ? "SUMO"
                  : snap.run.strategy === "fixed-time"
                    ? "Fixed timing"
                    : "Adaptive timing"}
              </p>
              <p>
                {hourName(snap.run.start_hour ?? 0)} start · {snap.run.hours} h duration
              </p>
              <p>
                {realtime ? "Real-time control requires 1× speed. " : ""}Start time, duration and signals can be changed
                between runs.
              </p>
            </>
          ) : (
            <>
              <label>
                Start time
                <select
                  value={start}
                  onChange={(e) => {
                    const h = Number(e.target.value);
                    setStart(h);
                    if (duration + h > 24) setDuration(1);
                  }}
                >
                  {Array.from({ length: 24 }, (_, i) => (
                    <option key={i} value={i}>
                      {hourName(i)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Duration
                <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
                  {[1, 2, 3, 4, 6, 12, 24]
                    .filter((n) => n + start <= 24)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n} h
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Signals
                <select value={signals} onChange={(e) => setSignals(e.target.value as SignalMode)}>
                  <option value="tazyn">TAZYN</option>
                  <option value="sumo">SUMO</option>
                </select>
              </label>
              {signals === "tazyn" && (
                <label>
                  Timing
                  <select value={strategy} onChange={(e) => setStrategy(e.target.value as CityStrategy)}>
                    <option value="queue-weighted">Adaptive</option>
                    <option value="fixed-time">Fixed</option>
                  </select>
                </label>
              )}
              <button className="tm-link" onClick={() => setOpen(false)}>
                Done
              </button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
