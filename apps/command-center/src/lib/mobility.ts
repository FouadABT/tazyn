import { useEffect, useMemo, useState } from "react";
import { cityApi, useCity, type Ambulance, type CityNetwork, type CitySnapshot } from "./city";
import { incidentApi, type CityEvent } from "./incidents";

export const RN29 = "junction:rn29-anoual";
export const roles = {
  operator: "Traffic operator",
  leader: "City official",
  planner: "Urban planner",
  engineer: "Engineer",
};
export type Role = keyof typeof roles;
export type Layer = "junctions" | "parking" | "emergency";
export type Page =
  | "home"
  | "incidents"
  | "compare"
  | "systems"
  | "policy"
  | "city"
  | "devices"
  | "overview"
  | "twin"
  | "optimization"
  | "safety"
  | "benchmarks";
export const timeOf = (t: number) => new Date(Math.floor(t) * 1000).toISOString().slice(11, 19);
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const shortName = (s: string) => s.replaceAll("Avenue ", "Av. ").replace(" (north crossroads)", " North");

interface RecordedSignal {
  platform: string;
  state: string;
  mode: string;
  ns: string;
  ew: string;
  lost: string | null;
  preempt: string;
  controller_violations: number;
  display_violations: number;
  fallbacks: number;
  advice: string;
  last_emergency: { cmd: string; id: string; verdict: string; code: string } | null;
}
export interface Sample {
  clock: string;
  t_s: number;
  ambulances: Ambulance[];
  signals: Record<string, RecordedSignal>;
}
export interface Recording {
  source: string;
  samples: Sample[];
}
export interface JunctionState {
  id: string;
  name: string;
  x: number;
  y: number;
  queue: number | null;
  mode?: string;
  platform?: string;
  state?: string;
  ns?: string;
  ew?: string;
  lost?: string | null;
  priority?: string;
  controllerViolations?: number;
  displayViolations?: number;
  fallbacks?: number;
  advice?: string;
}
export function readJunctions(net: CityNetwork | null, snap: CitySnapshot | null, sample?: Sample): JunctionState[] {
  return (net?.smart_junctions ?? []).map((j) => {
    const signal = sample ? undefined : snap?.frame?.signals.find((s) => s.id === j.id);
    const c = signal?.controller,
      r = sample?.signals[j.id];
    return {
      id: j.id,
      name: j.name,
      x: j.x,
      y: j.y,
      queue: signal?.queue ?? null,
      mode: r?.mode ?? c?.mode,
      platform: r?.platform ?? c?.platform ?? signal?.controlled_by,
      state: r?.state ?? c?.state,
      ns: r?.ns ?? c?.ns,
      ew: r?.ew ?? c?.ew,
      lost: r?.lost ?? c?.lost,
      priority: r?.preempt ?? c?.preempt,
      controllerViolations: r?.controller_violations ?? c?.monitor.controller_violations,
      displayViolations: r?.display_violations ?? c?.monitor.display_violations,
      fallbacks: r?.fallbacks ?? c?.fallbacks,
      advice: r?.advice ?? c?.advice,
    };
  });
}

export function recordedEvents(samples: Sample[], junction: string): CityEvent[] {
  const events: CityEvent[] = [];
  let lastState = "",
    lastRequest = "";
  for (const row of samples) {
    const signal = row.signals[junction];
    if (!signal) continue;
    const req = signal.last_emergency;
    const base = { run_id: "replay:e11c", t_s: row.t_s, junction, platform: signal.platform };
    if (req && lastRequest !== req.id + req.cmd + req.verdict) {
      lastRequest = req.id + req.cmd + req.verdict;
      events.push({
        ...base,
        id: "event:" + events.length,
        kind: req.cmd,
        request_id: req.id,
        verdict: req.verdict,
        detail:
          (req.cmd === "EMERG_CLEAR" ? "End of priority" : "Priority request") + " · " + req.verdict.toLowerCase(),
      });
    }
    if (signal.state !== lastState) {
      lastState = signal.state;
      events.push({ ...base, id: "event:" + events.length, kind: "state", detail: readableState(signal.state) });
    }
  }
  return events;
}
export function readableState(state?: string) {
  if (!state) return "No reading";
  if (state.includes("ALL_RED")) return "All directions red";
  return state
    .replace("NS_", "North–south ")
    .replace("EW_", "East–west ")
    .replaceAll("_", " ")
    .replace(/GREEN|YELLOW|RED/g, (s) => s.toLowerCase());
}

export function useMobility() {
  const stream = useCity(),
    { snap, link } = stream;
  const [network, setNetwork] = useState<CityNetwork | null>(null);
  const [recording, setRecording] = useState<Recording>();
  const [recordError, setRecordError] = useState("");
  const [netError, setNetError] = useState("");
  const [reload, setReload] = useState(0);
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState<{ run: string; id: string }>();
  const [junction, setJunction] = useState(() => new URLSearchParams(location.hash.split("?")[1]).get("focus") || RN29);
  const [historic, setHistoric] = useState<{ run: string; events: CityEvent[]; ambulances: Ambulance[] } | null>(null);
  const replay = !snap || snap.status === "idle";
  const sample = replay ? recording?.samples[cursor] : undefined;
  const run = replay ? "replay:e11c" : (snap?.run_id ?? "");
  useEffect(() => {
    let alive = true;
    setNetError("");
    setRecordError("");
    cityApi.network().then(
      (n) => {
        if (alive) setNetwork(n);
      },
      (e) => {
        if (alive) setNetError(messageOf(e));
      },
    );
    fetch("/api/city/replay")
      .then(async (r) => {
        if (!r.ok) throw new Error("Recording unavailable");
        return (await r.json()) as Recording;
      })
      .then((r) => {
        if (!alive) return;
        setRecording(r);
        const accepted = r.samples.findIndex((s) => s.signals[RN29]?.last_emergency?.cmd === "EMERG");
        setCursor(Math.max(0, Math.min(accepted + 8, r.samples.length - 1)));
      })
      .catch(() => {
        if (alive) setRecordError("Recording unavailable. Start a simulation to see city traffic.");
      });
    return () => {
      alive = false;
    };
  }, [reload]);
  useEffect(() => {
    if (!playing || !replay || !recording) return;
    if (cursor >= recording.samples.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setCursor((n) => n + 1), 500);
    return () => window.clearTimeout(timer);
  }, [playing, cursor, replay, recording]);
  useEffect(() => {
    if (!replay) setPlaying(false);
  }, [replay]);
  const frame = replay ? null : snap?.frame;
  const lastEvent = frame?.events?.at(-1)?.id;
  const selected = selection?.run === run ? selection.id : null;
  useEffect(() => {
    if (!run || replay || !selected) return;
    let active = true;
    incidentApi
      .history(run)
      .then((h) => {
        if (active && h.run_id === run) setHistoric({ run, events: h.events, ambulances: h.ambulances });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [selected, run, replay, lastEvent]);
  const junctions = useMemo(
    () => readJunctions(network, replay ? null : snap, sample),
    [network, replay, snap, sample],
  );
  const focus = junctions.find((j) => j.id === junction) ?? junctions[0];
  const trips = sample?.ambulances ?? frame?.ambulances ?? [];
  const trip = selected
    ? (trips.find((t) => t.id === selected) ??
      (historic?.run === run ? historic.ambulances.find((t) => t.id === selected) : undefined))
    : trips.find((t) => t.target === junction);
  const events = useMemo(() => {
    if (replay) return recordedEvents(recording?.samples.slice(0, cursor + 1) ?? [], junction);
    const past = historic?.run === run ? historic.events : [];
    const combined = new Map([...past, ...(frame?.events ?? [])].map((e) => [e.id, e]));
    return [...combined.values()].filter((e) =>
      e.ambulance_id
        ? e.ambulance_id === trip?.id
        : e.junction === junction || (!e.junction && !!trip?.incident_id && e.incident_id === trip.incident_id),
    );
  }, [replay, recording, cursor, junction, frame?.events, historic, run, trip?.id, trip?.incident_id]);
  const source = replay
    ? "QNX 8.0 · Recorded in QEMU"
    : Array.from(new Set(junctions.map((j) => j.platform).filter(Boolean)))
        .map((p) => (p === "qnx" ? "QNX 8.0" : p === "host" ? "Host controller" : p === "sumo" ? "SUMO" : p))
        .join(" + ") || "No controller reading";
  return {
    network,
    netError,
    recording,
    recordError,
    retry: () => setReload((n) => n + 1),
    sample,
    cursor,
    playing,
    setCursor,
    setPlaying,
    replay,
    run,
    stream,
    snap,
    link,
    frame,
    junctions,
    focus,
    junction,
    setJunction: (id: string) => {
      setSelection(undefined);
      setJunction(id);
    },
    trips,
    trip,
    events,
    source,
    clock: sample?.clock ?? frame?.clock,
    selectTrip: (t: Ambulance) => {
      setSelection({ run, id: t.id });
      setJunction(t.target);
    },
    eventId: replay
      ? "replay:e11c"
      : (events.filter((e) => e.ambulance_id === trip?.id).at(-1)?.id ?? events.at(-1)?.id),
  };
}
export type Mobility = ReturnType<typeof useMobility>;
