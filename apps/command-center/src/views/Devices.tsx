import { useEffect, useMemo, useRef, useState } from "react";
import { Panel, Pill } from "../components/ui";
import { type Proj, VEHICLE_KINDS, drawVehicle, sx, sy } from "../lib/cars";
import { type CameraDevice, type CityNetwork, type DevicesState, type SignalDevice, cityApi } from "../lib/city";
import { detectMotion, newMotionState, toGray } from "../lib/motion";
import { totalLanes } from "../lib/roads";

const HARDWARE: Record<string, string> = {
  esp32: "ESP32",
  "raspberry-pi": "Raspberry Pi",
  arduino: "Arduino",
  pc: "PC node",
  other: "Other board",
  simulated: "Simulated device",
};
const TRANSPORT: Record<string, string> = {
  "usb-serial": "USB cable",
  "http-pull": "network (HTTP)",
  "http-push": "network (HTTP)",
  "in-process": "inside the dashboard server",
};
const ASPECT: Record<string, string> = { G: "green", Y: "yellow", R: "red", F: "flashing red" };

function useDevices(): { state: DevicesState | null; error: string | null; refresh: () => void } {
  const [state, setState] = useState<DevicesState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      cityApi.devices().then(
        (s) => alive && (setState(s), setError(null)),
        (e: unknown) => alive && setError(String(e)),
      );
    void load();
    const t = setInterval(load, 500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [n]);
  return { state, error, refresh: () => setN((v) => v + 1) };
}

/** Connection status with a text label (never colour alone). */
function Link({ d }: { d: SignalDevice | CameraDevice }) {
  if (d.mode === "none") return <Pill tone="muted">not connected</Pill>;
  if (d.connected) return <Pill tone={d.mode === "simulated" ? "info" : "ok"}>{d.mode === "simulated" ? "connected · simulated" : "connected · external (self-reported)"}</Pill>;
  return <Pill tone="bad">{d.mode === "simulated" ? "cable cut (demo)" : `lost · last heard ${d.age_s ?? "?"} s ago`}</Pill>;
}

function Head({ group, aspect }: { group: string; aspect: string | undefined }) {
  const lamp = (c: "R" | "Y" | "G", on: string) => {
    const lit = aspect === c || (aspect === "F" && c === "R");
    return (
      <span
        className={`h-4 w-4 rounded-full border border-black/40 ${lit ? on : "bg-slate-700/40"} ${aspect === "F" && c === "R" ? "animate-pulse" : ""}`}
      />
    );
  };
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-col gap-1 rounded-md border border-white/10 bg-black/60 p-1.5" aria-hidden="true">
        {lamp("R", "bg-red-500 shadow-[0_0_10px_2px_rgba(239,68,68,0.7)]")}
        {lamp("Y", "bg-amber-400 shadow-[0_0_10px_2px_rgba(251,191,36,0.7)]")}
        {lamp("G", "bg-green-500 shadow-[0_0_10px_2px_rgba(34,197,94,0.7)]")}
      </div>
      <div className="text-xs">
        <div className="font-semibold text-slate-200">{group}</div>
        <div className="text-slate-400">{aspect ? ASPECT[aspect] : "dark"}</div>
      </div>
    </div>
  );
}

export function SignalCard({ d, onChange }: { d: SignalDevice; onChange: () => void }) {
  const act = (on: boolean, cut = false) => void cityApi.simulateDevice(d.id, on, cut).then(onChange, onChange);
  const shown = d.mode === "none" || (d.mode === "external" && !d.connected) ? "" : d.shown;
  const barrier = d.connected && d.transport === "usb-serial" ? d.barrier : undefined;
  const acknowledged = barrier?.ack_seq != null && barrier.command === barrier.reported && d.link === "ok";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="hud-label">Signal device</span>
        <Link d={d} />
      </div>
      <p className="text-xs text-slate-400">
        {d.mode === "none"
          ? "No microsystem linked to this crossroad."
          : `${HARDWARE[d.hardware] ?? d.hardware} · ${TRANSPORT[d.transport] ?? d.transport}`}
        {d.controller_platform && (
          <span className="ml-2 font-semibold text-sky-300">
            {d.controller_platform === "qnx" ? "QNX controller" : "Host controller"}
          </span>
        )}
      </p>
      {d.conflict && d.connected ? (
        <p role="alert" className="rounded-md border border-red-500/50 bg-red-500/15 px-2 py-1.5 text-xs text-red-200">
          ALARM: the device reports conflicting aspects ({d.shown}). Not shown as lamps.
        </p>
      ) : (
        <div className="flex gap-5">
          <Head group="NS" aspect={shown[0]} />
          <Head group="EW" aspect={shown[1]} />
        </div>
      )}
      {barrier && (
        <section aria-label="Model barrier" className="rounded-lg border border-slate-700 bg-slate-950/50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-slate-100">Model barrier</strong>
            <Pill tone={barrier.state === "closed" ? "warn" : "muted"}>
              {barrier.state === "closed" ? "Confirmed closure" :
                barrier.state === "parked" ? "Parked · feed unavailable" : "No matching closure"}
            </Pill>
          </div>
          {barrier.edge && <p className="mt-1 break-all text-slate-400">Road segment {barrier.edge}</p>}
          <dl className="my-2 grid grid-cols-2 gap-2 text-slate-400">
            <div><dt>Requested</dt><dd className="text-base font-semibold capitalize text-slate-100">{barrier.command}</dd></div>
            <div><dt>Board reports</dt><dd className="text-base font-semibold capitalize text-slate-100">{barrier.reported || "Unknown"}</dd></div>
          </dl>
          <p className={acknowledged ? "text-emerald-300" : "text-amber-300"}>
            {acknowledged ? "Firmware acknowledged this command" : "Command acknowledgement unavailable"}
          </p>
          <p className="mt-1 text-slate-400">The servo has no position sensor.</p>
        </section>
      )}
      <p className="min-h-8 text-[11px] leading-4 text-slate-500">
        {d.mode === "simulated" && d.link_cut && "Cable cut: the device hears nothing, so it flashes red by itself (its own watchdog)."}
        {d.mode === "simulated" && !d.link_cut && d.reason}
        {d.mode === "external" && d.connected && `Device reports link ${d.link || "?"}, ${d.errors} refused commands.`}
        {d.mode === "external" && !d.connected && "The device stopped answering. A real device then flashes red by itself."}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {d.mode === "simulated" ? (
          <>
            <button className="btn !text-xs" onClick={() => act(true, !d.link_cut)}>
              {d.link_cut ? "Restore cable" : "Cut cable (demo)"}
            </button>
            <button className="btn !text-xs" onClick={() => act(false)}>Remove simulated device</button>
          </>
        ) : (
          <button className="btn-primary !text-xs" disabled={d.mode === "external" && d.connected} onClick={() => act(true)}>
            Connect simulated device
          </button>
        )}
      </div>
    </div>
  );
}

function CameraView({ cam, streets }: { cam: CameraDevice; streets: { p: number[]; w: number }[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const W = 300;
  const H = 190;
  useEffect(() => {
    const c = ref.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = W * dpr;
    c.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#070b12";
    g.fillRect(0, 0, W, H);
    const scale = W / (2 * cam.radius_m);
    const p: Proj = { scale, ox: W / 2 - cam.x * scale, oy: H / 2 + cam.y * scale, k: 1, lift: 0 };
    const live = cam.connected && cam.mode === "simulated";
    if (cam.connected) {
      g.lineCap = "round";
      g.lineJoin = "round";
      g.strokeStyle = live ? "#2a3446" : "#1a2230";
      for (const s of streets) {
        g.lineWidth = Math.max(2, s.w * scale);
        g.beginPath();
        g.moveTo(sx(p, s.p[0]!), sy(p, s.p[1]!));
        for (let i = 2; i < s.p.length; i += 2) g.lineTo(sx(p, s.p[i]!), sy(p, s.p[i + 1]!));
        g.stroke();
      }
    }
    if (live) {
      g.font = "9px ui-monospace, monospace";
      cam.detections.forEach(([dx, dy, deg, kind, kmh], i) => {
        const x = cam.x + dx;
        const y = cam.y + dy;
        drawVehicle(g, p, x, y, deg, kind, `cam${i}`, kmh < 5);
        const len = (VEHICLE_KINDS[kind]?.dims[0] ?? 4.5) * Math.max(1, 8 / (4.5 * scale)) * scale;
        const r = len / 2 + 3;
        g.strokeStyle = kmh < 5 ? "#f87171" : "#4ade80";
        g.lineWidth = 1;
        g.strokeRect(sx(p, x) - r, sy(p, y) - r, 2 * r, 2 * r);
        g.fillStyle = g.strokeStyle;
        g.fillText(VEHICLE_KINDS[kind]?.label.toLowerCase() ?? "vehicle", sx(p, x) - r, sy(p, y) - r - 2);
      });
    }
    // overlay text
    g.font = "bold 10px ui-monospace, monospace";
    if (!cam.connected) {
      g.fillStyle = "#64748b";
      g.textAlign = "center";
      g.fillText(cam.mode === "none" ? "NO CAMERA CONNECTED" : "CAMERA LOST", W / 2, H / 2);
      g.textAlign = "start";
    } else if (live) {
      g.fillStyle = "rgba(2,6,23,0.75)";
      g.fillRect(0, 0, W, 16);
      g.fillStyle = "#f87171";
      g.beginPath();
      g.arc(9, 8, 3.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#e2e8f0";
      g.fillText("LIVE · SIMULATED CAMERA · no real video", 18, 11.5);
    } else {
      g.fillStyle = "#94a3b8";
      g.textAlign = "center";
      g.fillText("EXTERNAL CAMERA NODE · reported counts", W / 2, H / 2 - 6);
      g.font = "10px ui-monospace, monospace";
      g.fillText("no images are sent, by design", W / 2, H / 2 + 10);
      g.textAlign = "start";
    }
  }, [cam, streets]);
  return (
    <canvas
      ref={ref}
      style={{ width: W, height: H }}
      className="max-w-full rounded-md border border-white/10"
      role="img"
      aria-label={
        cam.connected
          ? `Camera at ${cam.name}: ${cam.observation?.total ?? 0} vehicles detected (${cam.observation?.source ?? ""})`
          : `Camera at ${cam.name}: not connected`
      }
    />
  );
}

function CameraCard({ cam, streets, onChange }: { cam: CameraDevice; streets: { p: number[]; w: number }[]; onChange: () => void }) {
  const act = (on: boolean) => void cityApi.simulateDevice(cam.id, on).then(onChange, onChange);
  const o = cam.connected ? cam.observation : null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="hud-label">Camera</span>
        <Link d={cam} />
      </div>
      <CameraView cam={cam} streets={streets} />
      <ul className="grid grid-cols-3 gap-x-3 gap-y-0.5 text-xs" aria-label="Vehicle counts">
        {Object.values(VEHICLE_KINDS).map((k) => (
          <li key={k.label} className="flex justify-between">
            <span className="text-slate-400">{k.label}</span>
            <span className="font-mono text-slate-200">{o ? (o.counts[k.label.toLowerCase()] ?? 0) : "–"}</span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-slate-500">
        {o ? `${o.total} vehicles in view · ${o.stopped} stopped · source: ${o.source}` : "No data."}
      </p>
      <div>
        {cam.mode === "simulated" ? (
          <button className="btn !text-xs" onClick={() => act(false)}>Remove simulated camera</button>
        ) : (
          <button className="btn-primary !text-xs" disabled={cam.mode === "external" && cam.connected} onClick={() => act(true)}>
            Connect simulated camera
          </button>
        )}
      </div>
    </div>
  );
}

const FOOTAGE = "/demo/roundabout.webm";
const AW = 427; // analysis resolution (a car is a few pixels wide here)
const AH = 240;

/** Real footage with motion detection running in the browser. Display only: nothing is sent anywhere. */
function FootageDemo() {
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [count, setCount] = useState<number | null>(null);
  const [missing, setMissing] = useState(false);
  const [playing, setPlaying] = useState(true);
  useEffect(() => {
    const v = video.current;
    const o = overlay.current;
    if (!v || !o) return;
    const work = document.createElement("canvas");
    work.width = AW;
    work.height = AH;
    const wg = work.getContext("2d", { willReadFrequently: true });
    const og = o.getContext("2d");
    if (!wg || !og) return;
    let st = newMotionState(AW, AH);
    const gray = new Uint8Array(AW * AH);
    let lastT = -1;
    const recent: number[] = [];
    const tick = setInterval(() => {
      if (v.paused || v.readyState < 2) return;
      if (v.currentTime < lastT) st = newMotionState(AW, AH); // the clip looped: learn the background again
      lastT = v.currentTime;
      wg.drawImage(v, 0, 0, AW, AH);
      const { boxes } = detectMotion(st, toGray(wg.getImageData(0, 0, AW, AH).data, gray));
      og.clearRect(0, 0, o.width, o.height);
      og.strokeStyle = "#4ade80";
      og.lineWidth = 2;
      for (const b of boxes) {
        og.strokeRect(b.x0 * o.width - 2, b.y0 * o.height - 2, (b.x1 - b.x0) * o.width + 4, (b.y1 - b.y0) * o.height + 4);
      }
      recent.push(boxes.length);
      if (recent.length > 8) recent.shift();
      setCount(Math.round(recent.reduce((a, b) => a + b, 0) / recent.length));
    }, 125);
    return () => clearInterval(tick);
  }, []);
  return (
    <Panel
      title="Detection on real footage (demo)"
      aside={<Pill tone="warn">stock clip · not Taza · not a connected camera</Pill>}
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,640px)_1fr]">
        <div className="relative overflow-hidden rounded-md border border-white/10 bg-black">
          <video
            ref={video}
            src={FOOTAGE}
            muted
            loop
            autoPlay
            playsInline
            className="block w-full"
            onError={() => setMissing(true)}
            aria-label="Aerial video of a roundabout with moving vehicles"
          />
          <canvas ref={overlay} width={854} height={480} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />
          <div className="absolute left-0 top-0 flex items-center gap-2 bg-slate-950/75 px-2 py-1 font-mono text-[11px] text-slate-100">
            <span className="h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" />
            RECORDED DEMO FOOTAGE · motion detection in your browser
          </div>
          {missing && <p className="absolute inset-0 grid place-items-center bg-black/80 text-sm text-slate-300">Demo video not found.</p>}
        </div>
        <div className="flex flex-col gap-3 text-xs text-slate-300">
          <div>
            <div className="hud-label">Moving vehicles detected now</div>
            <div className="font-mono text-3xl tabular-nums text-slate-100" aria-live="off">{count ?? "–"}</div>
          </div>
          <button
            className="btn w-fit !text-xs"
            onClick={() => {
              const v = video.current;
              if (!v) return;
              if (v.paused) void v.play();
              else v.pause();
              setPlaying(v.paused === false);
            }}
          >
            {playing ? "Pause" : "Play"}
          </button>
          <ul className="list-disc space-y-1 pl-4 text-slate-400">
            <li>
              <span className="text-slate-200">What it is:</span> a real video of a roundabout in La Crosse, Wisconsin (USA), by Wikideas1,
              released as CC0 on Wikimedia Commons. It stands in for a camera; it is not in Taza.
            </li>
            <li>
              <span className="text-slate-200">What the boxes are:</span> regions that move, found in this browser from the video pixels
              (background subtraction, no trained model). It does not tell cars from trucks, and it misses vehicles that stand still.
            </li>
            <li>
              <span className="text-slate-200">Privacy by design:</span> a real camera node would do this next to the camera and send only
              counts. Here nothing leaves the browser, and this demo is not linked to any crossroad or signal.
            </li>
          </ul>
        </div>
      </div>
    </Panel>
  );
}

function Kpi({ label, value, of, hint }: { label: string; value: number; of: number; hint: string }) {
  return (
    <div className="panel flex-1 px-4 py-3">
      <div className="hud-label">{label}</div>
      <div className="mt-1 font-mono text-2xl tabular-nums text-slate-100">
        {value}
        <span className="text-base text-slate-500"> / {of}</span>
      </div>
      <div className="text-[11px] text-slate-500">{hint}</div>
    </div>
  );
}

export function Devices() {
  const { state, error, refresh } = useDevices();
  const [net, setNet] = useState<CityNetwork | null>(null);
  useEffect(() => {
    cityApi.network().then(setNet, () => undefined);
  }, []);
  // Streets around each camera, found once (the camera picture only needs the nearby ones).
  const nearby = useMemo(() => {
    const out = new Map<string, { p: number[]; w: number }[]>();
    if (!net || !state) return out;
    for (const cam of state.cameras) {
      const r = cam.radius_m + 30;
      out.set(
        cam.id,
        net.streets
          .filter((s) => {
            for (let i = 0; i < s.p.length; i += 2) if (Math.abs(s.p[i]! - cam.x) < r && Math.abs(s.p[i + 1]! - cam.y) < r) return true;
            return false;
          })
          .map((s) => ({ p: s.p, w: totalLanes(s) * 3.2 })),
      );
    }
    return out;
    // the camera list (ids and positions) does not change while the page is open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [net, state?.cameras.length]);

  if (error) return <p role="alert" className="text-sm text-red-300">Device readings unavailable. Retrying…</p>;
  if (!state) return <p className="text-sm text-slate-400">Loading devices…</p>;
  const all = (kind: "signals" | "cameras", on: boolean) =>
    void Promise.all(
      state[kind].filter((d) => (on ? d.mode === "none" : d.mode === "simulated")).map((d) => cityApi.simulateDevice(d.id, on)),
    ).then(refresh, refresh);
  const s = state.summary;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-3">
        <Kpi label="Signal devices connected" value={s.signals_connected} of={s.signals_total} hint={`${s.signals_external} external (self-reported) · ${s.signals_connected - s.signals_external} simulated`} />
        <Kpi label="Cameras connected" value={s.cameras_connected} of={s.cameras_total} hint={`${s.cameras_external} external (self-reported) · ${s.cameras_connected - s.cameras_external} simulated · counts only`} />
        <div className="panel flex flex-[2] flex-col justify-between gap-2 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="hud-label">City run</span>
            <Pill tone={state.run.status === "running" ? "ok" : "muted"}>{state.run.status}</Pill>
            <span className="font-mono text-sky-300">{state.run.clock ?? "--:--:--"}</span>
            <span>speed ×{state.run.speed}</span>
            {state.run.status === "running" && state.run.speed !== 1 && (
              <Pill tone="warn">signal devices follow at ×1 only: they flash red now</Pill>
            )}
            {state.run.status !== "running" && <Pill tone="warn">no run: signal devices flash red</Pill>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button className="btn !text-xs" onClick={() => all("signals", true)}>Connect all simulated signal devices</button>
            <button className="btn !text-xs" onClick={() => all("cameras", true)}>Connect all simulated cameras</button>
            <button className="btn !text-xs" onClick={() => (all("signals", false), all("cameras", false))}>Remove all simulated</button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 2xl:grid-cols-2">
        {state.signals
          .map((d, i) => ({ d, cam: state.cameras[i]! }))
          .sort((a, b) => Number(b.d.mode === "external") - Number(a.d.mode === "external"))
          .map(({ d, cam }) => (
            <Panel key={d.id} title={d.name}>
              <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto]">
                <SignalCard d={d} onChange={refresh} />
                <CameraCard cam={cam} streets={nearby.get(cam.id) ?? []} onChange={refresh} />
              </div>
            </Panel>
          ))}
      </div>

      <FootageDemo />

      <Panel title="Connect a real device">
        <div className="grid gap-4 text-xs text-slate-300 lg:grid-cols-3">
          <div>
            <p className="mb-1 font-semibold text-slate-100">ESP32 by USB cable <Pill tone="ok">USB mirror tested on a real board (9 Dec)</Pill></p>
            <pre className="overflow-x-auto rounded-md bg-black/50 p-2 font-mono text-[11px] text-slate-300">uv run python -m tazyn_tabletop --port COM4 --verify-node --junction junction:rn29-anoual</pre>
            <p>Add <code>--barrier</code> for a wired model servo. Confirm a road closure in Incidents to lower it for an affected ambulance.</p>
          </div>
          <div>
            <p className="mb-1 font-semibold text-slate-100">Raspberry Pi or any board with Python <Pill tone="warn">GPIO not yet run on hardware</Pill></p>
            <pre className="overflow-x-auto rounded-md bg-black/50 p-2 font-mono text-[11px] text-slate-300">python -m tazyn_tabletop.http_node \{"\n"}  --device signal:rn29-anoual --driver gpiozero \{"\n"}  --hardware raspberry-pi</pre>
          </div>
          <div>
            <p className="mb-1 font-semibold text-slate-100">Camera node (counts only) <Pill tone="warn">no real camera tested</Pill></p>
            <pre className="overflow-x-auto rounded-md bg-black/50 p-2 font-mono text-[11px] text-slate-300">POST /api/devices/camera:rn29-anoual/observation{"\n"}{'{"counts": {"car": 4, "bus": 1}, "stopped": 2}'}</pre>
          </div>
        </div>
        <p className="mt-3 text-[11px] text-slate-500">
          {state.note} Devices are models (LEDs), never real traffic equipment. "External" status is what the device itself reports, not verified. The API has no authentication: use it on this PC or an isolated lab network only.
          Camera counts are displayed here; they do not steer the signals yet.
        </p>
      </Panel>
    </div>
  );
}
