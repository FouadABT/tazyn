import { useSyncExternalStore } from "react";
import type { CitySnapshot, SignalHead } from "../city";
import { RN29 } from "../mobility";
import { headAspect, LAMP_COLOUR, LAMP_NAME, type Lamp } from "../signals";

export const DEMO_LIMIT = 160;
const WIDTH = 1280, HEIGHT = 720, FPS = 20;

type Recording = {
  state: "idle" | "recording" | "ready" | "error";
  seconds: number;
  url?: string;
  error?: string;
  format?: "mp4" | "webm";
};

let status: Recording = { state: "idle", seconds: 0 };
const listeners = new Set<() => void>();
function publish(next: Recording) {
  if (status.url && next.url !== status.url) URL.revokeObjectURL(status.url);
  status = next;
  for (const notify of listeners) notify();
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
export function useDemoRecording() {
  return useSyncExternalStore(subscribe, () => status);
}

/** Use the signal links SUMO actually displays, even when a controller's proposal was vetoed. */
export function demoReadings(snap: CitySnapshot | null, heads: SignalHead[], stale: boolean, following?: string) {
  const frame = snap?.status === "running" && !stale ? snap.frame : null;
  const signal = frame?.signals.find(s => s.id === RN29);
  const c = signal?.controlled_by === "tazyn" ? signal.controller : null;
  const source = signal?.controlled_by === "sumo" ? "SUMO" : c?.lost ? "Controller offline" :
    c?.link?.resyncing ? "Reconnecting" : c?.platform === "qnx" ? "QNX · gateway report" :
    c?.platform === "host" ? "Host controller" : "Source unavailable";
  const modes: Record<string, string> = { ADAPTIVE: "Adaptive", FIXED_TIME: "Fixed time", FALLBACK: "Fallback", FAULT: "Fault" };
  const mode = c && !c.lost && !c.link?.resyncing ? modes[c.mode] : undefined;
  const advice = mode && c?.strategy === "queue-weighted" && c.advice ? " · Advice " + c.advice : "";
  const light = (group: "NS" | "EW") => headAspect(signal?.state, heads.filter(h => h.group === group).flatMap(h => h.links));
  const trips = frame?.ambulances;
  const trip = trips?.find(a => a.id === following) ??
    trips?.filter(a => a.status === "driving" || a.status === "dispatched").at(-1) ?? trips?.at(-1);
  const request = trip?.requests.filter(r =>
    r.junction === RN29 && (r.route_version == null || r.route_version === trip.route_version)).at(-1);
  const priority = request?.state === "cleared" && request.clear_verdict === "ACCEPTED" ? "Priority cleared" :
    request?.state === "clearing" ? "Releasing priority" : request?.state === "waiting" ? "Priority waiting" :
    request?.state === "unconfirmed" ? "Unconfirmed" : request?.state === "retired" ? "Request retired" :
    request?.verdict === "ACCEPTED" ? request.group + " priority accepted" :
    request?.verdict === "REJECTED" ? "Priority rejected" : request?.verdict === "QUEUED" ? "Priority requested" : null;
  const closed = frame?.closures?.filter(r => r.status === "closed").length;
  const reports = frame?.closures?.filter(r => r.status === "reported").length;
  return {
    source,
    mode: mode ? mode + advice : signal?.controlled_by === "sumo" ? "SUMO program" : "No current plan",
    alert: c?.lost || c?.link?.resyncing || c?.mode === "FAULT" || c?.mode === "FALLBACK",
    ns: light("NS"), ew: light("EW"),
    clock: frame ? frame.clock + "  ·  " + snap!.speed + "×" :
      stale && snap?.status === "running" ? "Feed stale" : "No live feed",
    trip: trip ? "Ambulance · " + (trip.status.startsWith("failed") ? "failed" : trip.status) :
      trips ? "No ambulance" : "Trip unavailable",
    priority: priority ? "RN29 · " + priority :
      frame ? frame.stats.on_network + " vehicles in Taza" : "Awaiting telemetry",
    closures: closed == null ? "Closures unknown" :
      reports ? closed + " closed · " + reports + " reported" : closed + (closed === 1 ? " road closed" : " roads closed"),
    alerts: c?.monitor.violations,
  };
}

function composite(
  g: CanvasRenderingContext2D, city: HTMLCanvasElement, labels: HTMLCanvasElement, insetFraction: number,
  r: ReturnType<typeof demoReadings>, terrainCredit: string,
) {
  // Crop both surfaces identically. Keep the focus between the side panel and the map edge.
  const sw = Math.min(city.width, city.height * WIDTH / HEIGHT);
  const sh = sw * HEIGHT / WIDTH;
  const left = Math.min(city.width - sw, (city.width * (1 + insetFraction) - sw) / 2);
  for (const surface of [city, labels]) {
    g.drawImage(surface, left, (city.height - sh) / 2, sw, sh, 0, 0, WIDTH, HEIGHT);
  }
  const white = "#f8fffd", muted = "#cbdbdc", mint = "#72efcf", amber = "#ffd287";
  const card = (x: number, y: number, w: number, h: number) => {
    g.fillStyle = "rgba(9, 33, 42, 0.94)";
    g.beginPath();
    g.roundRect(x, y, w, h, 17);
    g.fill();
  };
  const text = (value: string, x: number, y: number, size: number, color: string, max: number, weight = 700) => {
    g.font = weight + " " + size + "px 'Manrope Variable', Arial, sans-serif";
    g.fillStyle = color;
    g.fillText(value, x, y, max);
  };
  const divider = (x: number, y: number, h: number) => {
    g.fillStyle = "#ffffff36";
    g.fillRect(x, y, 1, h);
  };
  g.textBaseline = "middle";
  g.textAlign = "left";
  card(24, 22, 394, 70);
  text("TAZYN", 46, 57, 27, white, 93, 850);
  text("Flow", 146, 57, 27, mint, 64, 750);
  divider(226, 38, 38);
  text("Taza, Morocco", 244, 45, 19, white, 156);
  text("Traffic simulation", 244, 69, 16, muted, 156, 550);
  card(1038, 22, 218, 70);
  text("SIMULATION TIME", 1060, 43, 13, mint, 174, 800);
  text(r.clock, 1060, 68, 23, white, 174);

  card(24, 557, 1232, 103);
  for (const x of [338, 652, 977]) divider(x, 579, 59);
  text("RN29 × Rue Anoual", 48, 587, 23, white, 268, 800);
  const lamp = (axis: string, value: Lamp, x: number) => {
    g.fillStyle = value === "?" ? muted : LAMP_COLOUR[value];
    g.beginPath();
    g.arc(x, 626, 7.5, 0, Math.PI * 2);
    g.fill();
    text(axis + " " + LAMP_NAME[value], x + 15, 626, 18, white, 105);
  };
  lamp("NS", r.ns, 56);
  lamp("EW", r.ew, 193);
  text(r.source, 362, 587, 22, white, 265);
  text(r.mode, 362, 626, 19, r.alert ? amber : mint, 265);
  text(r.trip, 676, 587, 21, white, 278);
  text(r.priority, 676, 626, 18, muted, 278);
  text(r.closures, 1001, 587, 21, white, 230);
  text("RN29 alerts to date · " + (r.alerts ?? "—"), 1001, 626, 18, r.alerts ? amber : muted, 230);

  g.fillStyle = "#0b222c";
  g.fillRect(0, 674, WIDTH, 46);
  g.textAlign = "center";
  text("Map © OpenStreetMap contributors · openstreetmap.org/copyright    /    Buildings from Overture Maps and Microsoft Global ML Building Footprints · ODbL",
    640, 686, 12, white, 1230, 550);
  text("Terrain " + terrainCredit, 640, 705, 12, muted, 1230, 500);
}

function encoder(stream: MediaStream) {
  for (const mimeType of ["video/mp4;codecs=avc1.42E01F", "video/mp4", "video/webm;codecs=vp8", "video/webm"]) {
    if (!MediaRecorder.isTypeSupported(mimeType)) continue;
    try {
      return new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_500_000 });
    } catch {
      // A browser may recognise the container but lack an encoder for this track.
    }
  }
  throw new Error("This browser cannot encode MP4 or WebM video.");
}

let owner: symbol | undefined;
type Session = {
  output: CanvasRenderingContext2D;
  recorder: MediaRecorder;
  last: number;
  stop: () => void;
  fail: (reason: unknown) => void;
};
let active: Session | undefined;
const problem = (reason: unknown) => publish({ state: "error", seconds: 0,
  error: reason instanceof Error ? reason.message : "Video capture failed." });

export function startDemo() {
  if (active) return;
  if (!owner || document.hidden) return problem(new Error("Open the 3D city and keep the map visible."));
  let stream: MediaStream | undefined;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const output = canvas.getContext("2d", { alpha: false });
    if (!output || !canvas.captureStream || typeof MediaRecorder === "undefined") {
      throw new Error("This browser does not support canvas video capture.");
    }
    stream = canvas.captureStream(FPS);
    const recorder = encoder(stream);
    const chunks: Blob[] = [];
    const started = performance.now();
    const seconds = () => Math.min(DEMO_LIMIT, Math.floor((performance.now() - started) / 1000));
    const hidden = () => { if (document.hidden) stopDemo(); };
    const release = () => {
      window.clearInterval(timer);
      window.clearTimeout(limit);
      document.removeEventListener("visibilitychange", hidden);
      for (const track of stream!.getTracks()) track.stop();
      active = undefined;
    };
    const session: Session = {
      output, recorder, last: -Infinity,
      fail: reason => {
        if (active !== session) return;
        release();
        problem(reason);
      },
      stop: () => {
        if (recorder.state !== "inactive") recorder.stop();
        else if (session.last === -Infinity) session.fail(new Error("No 3D frames were recorded."));
      },
    };
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onerror = () => session.fail(new Error("The browser stopped encoding video."));
    recorder.onstop = () => {
      if (active !== session) return;
      release();
      try {
        const blob = new Blob(chunks, { type: recorder.mimeType });
        if (!blob.size) throw new Error("The recorder returned an empty clip.");
        publish({ state: "ready", url: URL.createObjectURL(blob), seconds: seconds(),
          format: blob.type.startsWith("video/mp4") ? "mp4" : "webm" });
      } catch (e) {
        problem(e);
      }
    };
    active = session;
    const timer = window.setInterval(() => {
      if (session.last === -Infinity && seconds() >= 5) session.fail(new Error("No 3D frames arrived."));
      else if (seconds() !== status.seconds) publish({ ...status, seconds: seconds() });
    }, 1000);
    const limit = window.setTimeout(stopDemo, DEMO_LIMIT * 1000);
    document.addEventListener("visibilitychange", hidden);
    publish({ state: "recording", seconds: 0 });
  } catch (e) {
    for (const track of stream?.getTracks() ?? []) track.stop();
    problem(e);
  }
}

export function stopDemo() { active?.stop(); }

export function discardDemo() {
  if (!active) publish({ state: "idle", seconds: 0 });
}

export function downloadDemo() {
  if (!status.url || !status.format) return;
  const a = document.createElement("a");
  a.href = status.url;
  a.download = "TAZYN-Flow-Taza-" + Date.now() + "." + status.format;
  a.click();
}

/** Copy immediately after WebGL rendering, before the default drawing buffer is released. */
export function demoSource(city: HTMLCanvasElement, labels: HTMLCanvasElement, heads: SignalHead[], credit: string) {
  const token = Symbol();
  owner = token;
  let lastTime: number | undefined, lastRun: string | null | undefined, changed = 0;
  return {
    needsFrame: (now: number) => !!active && owner === token && now - active.last >= 250,
    draw(now: number, snap: CitySnapshot | null, insetFraction: number, following?: string) {
      if (lastTime !== snap?.frame?.t_s || lastRun !== snap?.run_id) {
        lastTime = snap?.frame?.t_s;
        lastRun = snap?.run_id;
        changed = now;
      }
      const session = active;
      if (!session || owner !== token || now - session.last < 1000 / FPS - 0.5) return;
      try {
        const readings = demoReadings(snap, heads, now - changed >= 5000, following);
        composite(session.output, city, labels, insetFraction, readings, credit);
        if (session.last === -Infinity) session.recorder.start(1000);
        session.last = now;
      } catch (e) {
        session.fail(e);
      }
    },
    dispose() {
      if (owner !== token) return;
      owner = undefined;
      stopDemo();
    },
  };
}
