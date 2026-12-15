import { useEffect, useRef, useState } from "react";
import { Ambulance as Icon, ArrowLeft, Crosshair, Download, OctagonPause, Play, Video } from "lucide-react";
import { cityApi, type Ambulance, type SignalDevice } from "../lib/city";
import {
  demoReadings,
  discardDemo,
  downloadDemo,
  startDemo,
  stopDemo,
  useDemoRecording,
  DEMO_LIMIT,
} from "../lib/geo/demoRecorder";
import { incidentApi } from "../lib/incidents";
import { messageOf, RN29, type Mobility } from "../lib/mobility";
import { LAMP_NAME, type Lamp } from "../lib/signals";
import { canAdjust, reporting } from "../lib/trafficCheck";
import type { OperatorTools } from "./OperatorBrief";
import { TripProgress } from "./TripProgress";
import "./junctionDemo.css";

const approachEdge = "104390873";
function useBoard(run: string, live: boolean) {
  const [device, setDevice] = useState<SignalDevice>();
  useEffect(() => {
    let active = true,
      next = 0;
    setDevice(undefined);
    if (!live) return;
    const poll = async () => {
      const started = performance.now();
      const timeout = window.setTimeout(() => {
        if (active) setDevice(undefined);
      }, 2200);
      try {
        const d = (await cityApi.devices()).signals.find((x) => x.junction_id === RN29);
        if (active)
          setDevice(
            performance.now() - started < 2200 &&
              d?.connected &&
              d.hardware === "esp32" &&
              d.mode === "external" &&
              d.transport === "usb-serial"
              ? d
              : undefined,
          );
      } catch {
        if (active) setDevice(undefined);
      } finally {
        window.clearTimeout(timeout);
        if (active) next = window.setTimeout(poll, 650);
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(next);
    };
  }, [run, live]);
  return live ? device : undefined;
}

function lamps(pair: string) {
  if (!/^(GR|RG|YR|RY|RR|FF)$/.test(pair)) return "Unknown";
  if (pair === "FF") return "Flashing red";
  return pair
    .split("")
    .map((v) => LAMP_NAME[v as Lamp])
    .join(" / ");
}

export function DemoClip({ enabled }: { enabled: boolean }) {
  const clip = useDemoRecording();
  const [clear, setClear] = useState(false);
  return (
    <div className="jd-record">
      {clip.state === "recording" ? (
        <button className="ob-secondary" onClick={stopDemo}>
          <OctagonPause /> Stop clip · {clip.seconds} s
        </button>
      ) : clip.state === "ready" ? (
        <>
          <button className="ob-secondary" onClick={downloadDemo}>
            <Download /> Save {clip.format?.toUpperCase()} · {clip.seconds} s
          </button>
          <button
            className="ob-back"
            onClick={() => {
              if (clear) {
                discardDemo();
                setClear(false);
              } else setClear(true);
            }}
          >
            {clear ? "Confirm discard" : "Discard clip"}
          </button>
        </>
      ) : (
        <button className="ob-secondary" disabled={!enabled} onClick={startDemo}>
          <Video /> Record 3D city
        </button>
      )}
      {clip.error && <p role="alert">{clip.error}</p>}
      <small>
        Map and telemetry only · {DEMO_LIMIT} s max. Keep this tab visible and save before refreshing. Film the kit
        separately.
      </small>
    </div>
  );
}

export function JunctionDemo({
  m,
  tools,
  goBack,
  locate,
  follow,
  threeD,
}: {
  m: Mobility;
  tools: OperatorTools;
  goBack: () => void;
  locate: () => void;
  follow: (a: Ambulance) => void;
  threeD: boolean;
}) {
  const { session, role } = tools;
  const { snap, frame, run } = m;
  const device = useBoard(run, session.live);
  const signal = frame?.signals.find((s) => s.id === RN29);
  const heads = m.network?.smart_junctions.find((j) => j.id === RN29)?.heads ?? [];
  const trip = frame?.ambulances?.filter((a) => a.target === RN29).at(-1);
  const active = trip && ["driving", "dispatched"].includes(trip.status);
  const status = demoReadings(snap ?? null, heads, !session.live, trip?.id);
  const ctl = signal?.controller;
  const live = session.live && snap?.speed === 1;
  const ready = live && ctl?.platform === "qnx" && reporting(ctl);
  const barrier = device?.barrier?.run_id === run ? device.barrier : undefined;
  const approachState = frame?.closures?.find((c) => c.edge === approachEdge)?.status;
  const closed = approachState === "closed";
  const canClose = active && trip.approach === "W" && trip.remaining?.slice(1).includes(approachEdge);
  const request = useRef(false);
  const [busy, setBusy] = useState(false),
    [token, setToken] = useState("");
  const [waiting, setWaiting] = useState<{ until: number; message: string; run: string }>();
  const [warning, setWarning] = useState("");
  useEffect(() => {
    setToken("");
    setWaiting(undefined);
    setWarning("");
  }, [run, role]);
  useEffect(() => {
    if (!waiting) return;
    if (
      waiting.run !== run ||
      (live &&
        ((waiting.message === "dispatch" && active) ||
          (waiting.message === "close" && approachState === "closed") ||
          (waiting.message === "reopen" && approachState === "open") ||
          (waiting.message === "pause" && ctl?.advice === "paused") ||
          (waiting.message === "resume" && ctl?.advice === "on")))
    ) {
      setWaiting(undefined);
      return;
    }
    const timer = window.setTimeout(
      () => {
        setWarning("No confirmation yet. Check the incident or signal history before retrying.");
        setWaiting(undefined);
      },
      Math.max(0, waiting.until - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [waiting, active, approachState, ctl?.advice, live, run]);
  const send = async (message: string, fn: () => Promise<unknown>) => {
    if (!live || role !== "operator" || request.current || waiting) return;
    request.current = true;
    setBusy(true);
    setWarning("");
    try {
      await fn();
      setWaiting({ message, run, until: Date.now() + 12000 });
    } catch (e) {
      setWarning(messageOf(e));
    } finally {
      request.current = false;
      setBusy(false);
    }
  };
  const pending = busy || !!waiting;
  const paused = ctl?.advice === "paused";
  return (
    <div className="ob jd">
      <div className="ob-line">
        <button className="ob-back" onClick={goBack}>
          <ArrowLeft /> Briefing
        </button>
        <button className="ob-back" onClick={locate}>
          <Crosshair /> Center in 3D
        </button>
      </div>
      <div className="jd-top">
        <div className="ob-eyebrow">Taza · Simulated intersection</div>
        <h2>RN29 × Rue Anoual</h2>
        <span>
          {status.source} · {status.clock}
        </span>
        <div className="jd-lamps">
          {(
            [
              ["North–south", status.ns],
              ["East–west", status.ew],
            ] as const
          ).map(([title, v]) => (
            <div key={title}>
              <small>{title}</small>
              <strong>
                <i className={"jd-" + v} />
                {LAMP_NAME[v]}
              </strong>
            </div>
          ))}
        </div>
        <span>{status.mode}</span>
      </div>
      <section className="jd-board">
        <div className="ob-line">
          <strong>ESP32 · USB</strong>
          <span>
            {!device
              ? "No recent report"
              : device.conflict
                ? "Conflict"
                : device.link === "ok"
                  ? "Reporting"
                  : "Link lost"}
          </span>
        </div>
        {device && (
          <>
            <p>
              LEDs · {device.conflict ? "Conflicting report" : lamps(device.shown)} · {device.errors} refused
            </p>
            <p>
              Barrier ·{" "}
              {barrier
                ? "requested " + barrier.command + " / reported " + (barrier.reported || "unknown")
                : "No current report"}
            </p>
            <small>
              {barrier?.ack_seq ? "Command acknowledged." : "No sequence acknowledgement."} Position is not measured.
            </small>
          </>
        )}
        {live && ctl && (
          <small>
            {ctl.monitor.controller_violations} controller · {ctl.monitor.display_violations} display findings at RN29
            this run
          </small>
        )}
      </section>
      <DemoClip enabled={!!(live && threeD)} />
      {!ready && <p role="status">Waiting for a live QNX report at 1×. Check Signals for details.</p>}
      {role === "operator" && (
        <>
          {!active && (
            <button
              className="ob-primary"
              disabled={pending || !ready || closed}
              onClick={() => void send("dispatch", () => incidentApi.dispatch(RN29, "W"))}
            >
              <Icon /> Send simulated ambulance
            </button>
          )}
          {(canClose || closed || !active) && (
            <details className="jd-closure" open={closed || undefined}>
              <summary>Model barrier · Rue Anoual</summary>
              <label className="ob-input">
                Operator access token
                <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
              </label>
              <p>
                Close this simulated approach while it is still ahead of the ambulance. A linked model barrier may move.
                Route approval stays in Incidents.
              </p>
              <button
                className="ob-secondary"
                disabled={pending || !token || !live || (!closed && (!ready || !canClose))}
                onClick={() =>
                  void send(closed ? "reopen" : "close", () =>
                    incidentApi.closure(run, approachEdge, closed ? "open" : "closed", token),
                  )
                }
              >
                {closed ? "Reopen Rue Anoual" : "Confirm simulated closure"}
              </button>
            </details>
          )}
          {canAdjust(signal) && (
            <button
              className="ob-secondary"
              disabled={
                !ready ||
                pending ||
                !!session.pending ||
                !!(session.check && !session.check.end) ||
                (!!active && !paused)
              }
              onClick={() => void send(paused ? "resume" : "pause", () => cityApi.advice(paused, RN29))}
            >
              {paused ? <Play /> : <OctagonPause />}
              {paused ? "Resume timing advice" : "Pause timing advice here"}
            </button>
          )}
          {pending && <p role="status">Waiting for the city to confirm…</p>}
          {warning && <p role="alert">{warning}</p>}
        </>
      )}
      {trip && (
        <TripProgress
          trip={trip}
          m={m}
          stale={!live}
          follow={() => follow(trip)}
          review={() => {
            m.selectTrip(trip);
            tools.incidents();
          }}
        />
      )}
      {ready && role === "operator" && (
        <small>QNX decides the lights. Pause advice to test watchdog fallback. Resume it here after the test.</small>
      )}
    </div>
  );
}
