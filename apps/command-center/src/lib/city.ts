import { useEffect, useRef, useState } from "react";
import type { Vehicle } from "./cars";
import type { Sign } from "./signs";
import type { IncidentFrame, PriorityRequest, TripDetail } from "./incidents";

/** One street (both directions merged); see packages/city-twin/src/tazyn_city/geometry.py. */
export interface Street {
  /** road class (OSM highway=*) */
  k: string;
  /** name ("" if unnamed) */
  n: string;
  /** centre-line, flat [x0, y0, x1, y1, ...] in SUMO metres */
  p: number[];
  /** lanes [drawing direction, opposite direction]; opposite = 0 means one-way */
  l: [number, number];
  /** 1 = lane count from an OpenStreetMap tag, 0 = default for the road class */
  ls: 0 | 1;
  /** speed limit used by the simulation, km/h */
  v: number;
  /** 1 = speed from an OSM maxspeed tag, 0 = class default */
  vs: 0 | 1;
  /** ESTIMATED capacity both directions, veh/h = total lanes x lane_capacity_vph (assumption) */
  cap: number;
}

/** One signal head per incoming road at a smart crossroad (drawing only). */
export interface SignalHead {
  edge: string;
  group: "NS" | "EW";
  /** where the traffic comes from: N, S, E or W */
  approach: string;
  /** SUMO link indexes this head governs (its lamp follows the displayed link states) */
  links: number[];
  /** head position, just right of the stop line */
  x: number;
  y: number;
  /** direction of travel at the stop line (unit vector) */
  dir: [number, number];
  /** stop line across the lanes: x0, y0, x1, y1 */
  stop: [number, number, number, number];
}

export interface SmartJunction {
  id: string;
  name: string;
  sumo_id: string;
  snap_m: number;
  incoming: number;
  x: number;
  y: number;
  heads?: SignalHead[];
}

export interface CityNetwork {
  city: string;
  name: string;
  attribution: string;
  /** ASSUMPTION from city.toml: planning capacity of one urban lane, veh/h */
  lane_capacity_vph: number;
  bounds: [number, number, number, number];
  streets: Street[];
  /** ESTIMATED residents per grid cell: [centre x, centre y, residents] */
  population: { total: number; source: string; method: string; cell_m: number; cells: [number, number, number][] };
  /** destinations from OpenStreetMap (markets, schools, hospital, ...) */
  pois: { kind: string; name: string; x: number; y: number }[];
  parking: ParkingArea[];
  /** junction area polygons, flat [x0, y0, x1, y1, ...] */
  junctions: number[][];
  smart_junctions: SmartJunction[];
}

export interface ParkingArea {
  id: string;
  name: string;
  kind: "lot" | "street";
  capacity: number;
  capacity_source: "osm" | "assumed";
  x: number;
  y: number;
  serves: string;
}

export interface Hotspot {
  street: string;
  vehicles: number;
  stopped: number;
  mean_speed_kmh: number;
  x: number;
  y: number;
}

export interface CityStats {
  by_type?: Record<string, number>;
  on_network: number;
  mean_speed_kmh: number;
  stopped: number;
  arrived: number;
  teleports: number;
  demand_this_hour: number;
}

export interface CityFrame extends Partial<IncidentFrame> {
  t_s: number;
  clock: string;
  vehicles: Vehicle[];
  /** Signed SUMO slope in travel direction. Counts include vehicles on grades of at least 3%. */
  terrain?: { model: "KraussPS"; uphill: number; downhill: number; slope_deg?: Record<string, number> };
  stats: CityStats;
  parking: {
    areas: { id: string; occupied: number; heading: number; capacity: number }[];
    parked: number;
    heading: number;
    assigned_total: number;
    redirected_total: number;
    no_space_total: number;
  };
  hotspots: Hotspot[];
  /** simulated ambulances and the preemption requests they made (E11) */
  ambulances?: Ambulance[];
  signals: CitySignal[];
  provenance: Record<string, string>;
}

/** A SIMULATED ambulance. The bridge only requests preemption; each crossroad's controller decides. */
export interface Ambulance extends Partial<TripDetail> {
  id: string;
  target: string;
  approach: string;
  /** dispatched | driving | arrived | failed: <why> */
  status: string;
  x: number | null;
  y: number | null;
  requests: PriorityRequest[];
}

export type SignalMode = "tazyn" | "sumo";
export type CityStrategy = "queue-weighted" | "fixed-time";

/** What the TAZYN controller of one smart crossroad reports (host build or QNX target). */
export interface ControllerReport {
  platform: string;
  clock: string;
  lost: string | null;
  state: string;
  mode: string;
  ns: string;
  ew: string;
  plan_ns_ms: number;
  plan_ew_ms: number;
  strategy: string;
  recommendations: { accepted: number; rejected: number; withheld: number; optimizer_errors: number };
  last_decision: {
    t_ms: number;
    id: string;
    verdict: string;
    code: string;
    green_ns_ms: number;
    green_ew_ms: number;
    reason: string;
  } | null;
  /** "paused" while the operator has stopped the optimizer's advice (the controller then falls back) */
  advice?: "on" | "paused";
  /** controller-reported: the group an emergency request currently holds, or "none" */
  preempt?: string;
  fallbacks?: number;
  link?: { losses: number; reconnects: number; resyncing: boolean; can_reconnect: boolean };
  monitor: {
    checks: number;
    violations: number;
    controller_violations: number;
    display_checks: number;
    display_violations: number;
    /** greens/yellows cut short by the fail-safe all-red display while the controller was lost (not hidden) */
    failsafe_cuts?: number;
    last_violation: { t_ms: number; invariant: string; detail: string } | null;
  };
}

/** Cumulative native STATS since each controller started, independent of the current city run. */
export interface QnxControllerTiming {
  period_us: number;
  budget_us: number;
  samples: number;
  misses: number;
  late_min_us: number;
  late_mean_us: number;
  late_max_us: number;
  hist: number[];
}

/** Freshness applies to the observer file only. Missing controllers are omitted. */
export interface QnxTiming {
  status: "fresh" | "stale" | "unavailable";
  observed_at: string | null;
  age_s: number | null;
  stale_after_s: number;
  controllers: Record<string, QnxControllerTiming>;
}

export interface CitySignal {
  id: string;
  /** SUMO link states as displayed (G/g green, y yellow, r red) */
  state: string;
  queue: number;
  controlled_by: SignalMode;
  controller: ControllerReport | null;
  /** virtual approach detectors (simulated), by compass letter */
  approaches: Record<string, { queue: number | null; rate_vph: number | null }> | null;
}

export type CityStatus = "idle" | "preparing" | "running" | "finished" | "error";

export interface CitySnapshot {
  run_id?: string | null;
  revision?: number;
  status: CityStatus;
  error: string | null;
  speed: number;
  run: {
    city?: string;
    start_hour?: number;
    hours?: number;
    signals?: SignalMode;
    strategy?: CityStrategy | null;
    /** true when realtime (QNX) controllers decide: the run is pinned to ×1 */
    realtime?: boolean;
  };
  frame: CityFrame | null;
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as {detail?: unknown};
    throw new Error(typeof data.detail === "string" ? data.detail : res.statusText);
  }
  return res.json() as Promise<T>;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return res.json() as Promise<T>;
}

export interface Advisory {
  id: number;
  clock: string | null;
  title: string;
  detail: string;
  category: string;
  place: string;
  author: string;
}

export interface AgentInfo {
  model: string;
  credentials: string;
  roles: Record<string, string>;
  servers: { name: string; description: string }[];
  servers_file: string;
  boundary: string;
}

export type AgentStep =
  | { type: "server"; name: string; tools: number }
  | { type: "tool"; name: string; input: Record<string, unknown> }
  | { type: "note"; text: string };

export interface AgentJob {
  id: number;
  status: "running" | "done" | "error" | "refused";
  role: string;
  question: string;
  steps: AgentStep[];
  answer: string | null;
  error: string | null;
  model?: string;
  seconds?: number;
  usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number };
}

export const cityApi = {
  qnxTiming: () => get<QnxTiming>("/api/city/qnx-timing"),
  network: async (city = "taza"): Promise<CityNetwork> => {
    const res = await fetch(`/api/city/network?city=${encodeURIComponent(city)}`);
    if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
    return res.json() as Promise<CityNetwork>;
  },
  start: (start_hour: number, hours: number, speed: number, signals: SignalMode, strategy: CityStrategy) =>
    post("/api/city/start", { city: "taza", start_hour, hours, speed, signals, strategy }),
  stop: () => post("/api/city/stop"),
  signs: () => get<{ signs: Sign[]; counts: Record<string, number>; note: string }>("/api/city/signs"),
  advisories: () => get<Advisory[]>("/api/city/advisories"),
  agents: () => get<AgentInfo>("/api/agents"),
  ask: (question: string, role: string) => post<{ id: number }>("/api/agents/ask", { question, role }),
  job: (id: number) => get<AgentJob>(`/api/agents/job/${id}`),
  speed: (speed: number) => post("/api/city/speed", { speed }),
  /** Pause or resume the optimizer's advice (requests only: each controller's watchdog decides). */
  advice: (enabled: boolean, junction?: string) => post("/api/city/advice", { enabled, junction: junction ?? null }),
  /** Dispatch a simulated ambulance towards a smart crossroad. */
  ambulance: (junction: string) => post("/api/city/ambulance", { junction }),
  devices: () => get<DevicesState>("/api/devices"),
  simulateDevice: (id: string, on: boolean, link_cut = false) =>
    post(`/api/devices/${encodeURIComponent(id)}/simulate`, { on, link_cut }),
};

/** A signal-display device slot of one smart crossroad (ESP32, Raspberry Pi, ... or simulated). */
export interface SignalDevice {
  id: string;
  junction_id: string;
  /** Controller platform comes from the current city frame. USB telemetry is self-reported. */
  controller_platform?: "qnx" | "host";
  barrier?: {
    run_id: string;
    state: "closed" | "clear" | "parked";
    edge: string;
    command: "up" | "down";
    reported: "up" | "down" | "";
    ack_seq: number | null;
  };
  name: string;
  mode: "none" | "simulated" | "external";
  hardware: string;
  transport: string;
  connected: boolean;
  age_s: number | null;
  /** what the device shows: NS then EW, each G, Y, R or F (flashing red); "" if unknown */
  shown: string;
  link: string;
  errors: number;
  commanded: string;
  reason: string;
  link_cut: boolean;
  /** the device itself reports green/yellow on both groups: shown as an alarm */
  conflict: boolean;
}

export interface CameraDevice {
  id: string;
  junction_id: string;
  name: string;
  mode: "none" | "simulated" | "external";
  hardware: string;
  transport: string;
  connected: boolean;
  age_s: number | null;
  observation: {
    counts: Record<string, number>;
    total: number;
    stopped: number;
    confidence: number;
    source: "simulated" | "reported";
  } | null;
  /** simulated cameras only: [dx, dy, heading, type code, km/h] relative to the crossroad */
  detections: [number, number, number, string, number][];
  radius_m: number;
  x: number;
  y: number;
}

export interface DevicesState {
  run: { status: string; speed: number; clock: string | null };
  signals: SignalDevice[];
  cameras: CameraDevice[];
  summary: {
    signals_connected: number;
    signals_external: number;
    signals_total: number;
    cameras_connected: number;
    cameras_external: number;
    cameras_total: number;
  };
  note: string;
}

export interface CityPoint {
  t: number;
  onNetwork: number;
  speed: number;
}

const HISTORY = 900;

/** Live city stream (/ws/city) with reconnect and a short history for the charts. */
export function useCity(): { snap: CitySnapshot | null; link: "connecting" | "open" | "closed"; history: CityPoint[] } {
  const [snap, setSnap] = useState<CitySnapshot | null>(null);
  const [link, setLink] = useState<"connecting" | "open" | "closed">("connecting");
  const [history, setHistory] = useState<CityPoint[]>([]);
  const retry = useRef<number | undefined>(undefined);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let lastRun: string | null | undefined;
    const connect = () => {
      setLink("connecting");
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws/city`);
      ws.onopen = () => { if (!closed) setLink("open"); };
      ws.onmessage = (ev) => {
        if (closed) return;
        const s = JSON.parse(ev.data as string) as CitySnapshot;
        if (s.run_id !== lastRun) setHistory([]);
        lastRun = s.run_id;
        setSnap(s);
        const f = s.frame;
        if (f) {
          setHistory((h) => {
            const reset = h.length > 0 && f.t_s < h[h.length - 1]!.t;
            const next = { t: f.t_s, onNetwork: f.stats.on_network, speed: f.stats.mean_speed_kmh };
            return [...(reset ? [] : h), next].slice(-HISTORY);
          });
        }
      };
      ws.onclose = () => {
        if (closed) return;
        setLink("closed");
        if (!closed) retry.current = window.setTimeout(connect, 1500);
      };
    };
    connect();
    return () => {
      closed = true;
      window.clearTimeout(retry.current);
      ws?.close();
    };
  }, []);
  return { snap, link, history };
}
