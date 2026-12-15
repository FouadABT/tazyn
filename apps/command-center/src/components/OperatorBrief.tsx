import { useEffect, useId, useRef, useState } from "react";
import {
  Activity,
  Ambulance as AmbulanceIcon,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  CircleAlert,
  Clock3,
  Cpu,
  Crosshair,
  FlaskConical,
  MapPin,
  Mountain,
  Pause,
  Play,
  Route,
  Sparkles,
} from "lucide-react";
import type { Ambulance, CityFrame, CitySignal, ControllerReport } from "../lib/city";
import { incidentApi } from "../lib/incidents";
import { messageOf, shortName, timeOf, type Mobility, type Role } from "../lib/mobility";
import { LAMP_NAME, groupAspect } from "../lib/signals";
import { junctionBrief, priorityJunction, type JunctionBrief } from "../lib/trafficBrief";
import { canAdjust, reporting, type TrafficCheck, type TrafficSession } from "../lib/trafficCheck";
import { TripProgress } from "./TripProgress";
import { queueOutlook } from "../lib/queueOutlook";
import "./operatorBrief.css";

export type OperatorPage = "brief" | "review" | "response" | "check" | "signals" | "traffic";
export interface OperatorTools {
  session: TrafficSession;
  role: Role;
  ask: (id: string, question: string) => void;
  incidents: () => void;
  compare: () => void;
}
type Props = OperatorTools & {
  roads?: (id?: string) => void;
  m: Mobility;
  page: OperatorPage;
  open: (page: OperatorPage, id?: string) => void;
  locate: (id: string) => void;
  follow: (trip: Ambulance) => void;
};

const activeTrip = (a: Ambulance) => a.status === "driving" || a.status === "dispatched";
const crossings = (m: Mobility, id: string) => shortName(m.junctions.find((j) => j.id === id)?.name ?? "Junction");
const modes: Record<string, string> = {
  ADAPTIVE: "Adaptive",
  FIXED_TIME: "Fixed timing",
  FALLBACK: "Fallback",
  LOST: "Link lost",
  FAULT: "Fault",
};

function label(c?: ControllerReport | null) {
  if (!c) return "No controller report";
  if (c.lost) return "Link lost";
  if (c.link?.resyncing) return "Waiting for clearance";
  return modes[c.mode] ?? "Unknown state";
}

function Trace({ series }: Pick<JunctionBrief, "series">) {
  const gradient = useId();
  const first = series[0],
    last = series.at(-1);
  if (!first || !last || first.t === last.t) return <small>Collecting samples</small>;
  const peak = Math.max(2, ...series.map((p) => p.value));
  const x = (t: number) => 5 + ((t - first.t) * 143) / (last.t - first.t);
  const y = (n: number) => 39 - (32 * n) / peak;
  const line = series.map((p) => x(p.t) + "," + y(p.value)).join(" ");
  return (
    <svg
      className="ob-trace"
      viewBox="0 0 154 45"
      preserveAspectRatio="none"
      role="img"
      aria-label={
        "Queue over " +
        Math.round(last.t - first.t) +
        " seconds, peak vehicle count " +
        Math.max(...series.map((p) => p.value))
      }
    >
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#10af91" stopOpacity=".28" />
          <stop offset="1" stopColor="#10af91" stopOpacity=".02" />
        </linearGradient>
      </defs>
      <path d="M5 7H148 M5 23H148 M5 39H148" stroke="#bfdad4" strokeDasharray="3 4" />
      <polygon points={"5,43 " + line + " 148,43"} fill={"url(#" + gradient + ")"} />
      <polyline points={line} fill="none" stroke="#087668" strokeWidth="2.3" strokeLinejoin="round" />
      <circle cx="148" cy={y(last.value)} fill="#087668" r="4" stroke="white" strokeWidth="1.5" />
    </svg>
  );
}

function Queue({ info }: { info: JunctionBrief }) {
  return (
    <div className="ob-queue">
      <div>
        <strong>{info.queue ?? "—"}</strong>
        <span>waiting now</span>
      </div>
      <div>
        <Trace series={info.series} />
        {info.seconds > 0 && <small>Last {Math.round(info.seconds)} s</small>}
      </div>
    </div>
  );
}

function Explain({ info, signal }: { info: JunctionBrief; signal?: CitySignal }) {
  const c = signal?.controller;
  if (signal?.controlled_by === "tazyn" && !reporting(c))
    return <p>Signal updates need attention. Check the controller before changing advice.</p>;
  if (c?.advice === "paused") return <p>Advice is paused. Review whether to restore queue-based timing.</p>;
  if (c?.preempt === "NS" || c?.preempt === "EW")
    return <p>Emergency priority is active. Check the response timeline before comparing traffic.</p>;
  if (info.queue == null) return <p>No queue reading yet. Wait for the next detector sample.</p>;
  if (!info.queue) return <p>The crossing is clear. Watch a full minute to see whether a queue returns.</p>;
  return (
    <p>
      {info.direction && info.waiting ? info.waiting + " waiting from the " + info.direction.toLowerCase() + ". " : ""}
      {info.trend != null && info.trend > 0
        ? "The sampled queue grew by " + info.trend + ". Check if it clears on green."
        : "Watch the next green before changing timing."}
    </p>
  );
}

function SignalLine({ m, signal }: { m: Mobility; signal: CitySignal }) {
  const j = m.network?.smart_junctions.find((x) => x.id === signal.id);
  const c = signal.controller;
  return (
    <div className="ob-signals">
      <strong>{signal.controlled_by === "sumo" ? "SUMO" : label(c)}</strong>
      {(["NS", "EW"] as const).map((group) => {
        const lamp = groupAspect(signal, j?.heads ?? [], group);
        return (
          <span key={group} data-lamp={lamp}>
            {group === "NS" ? "N–S" : "E–W"} {LAMP_NAME[lamp]}
          </span>
        );
      })}
    </div>
  );
}

function Reading({ m, id, locate }: { m: Mobility; id: string; locate: (id: string) => void }) {
  const name = crossings(m, id);
  return (
    <button className="ob-place" title={"Show " + name + " on map"} onClick={() => locate(id)}>
      <span>{name}</span>
      <Crosshair aria-hidden />
    </button>
  );
}

function CityHealth({ frame, open, m }: { frame: CityFrame; open: Props["open"]; m: Mobility }) {
  const signals = frame.signals.filter((s) => s.controlled_by === "tazyn");
  if (!signals.length) return <p>SUMO is running the signals for this simulation.</p>;
  const problem = signals.find((s) => !reporting(s.controller));
  const paused = signals.find((s) => s.controller?.advice === "paused");
  const affected = signals.find((s) => s.controller?.monitor.violations);
  const total = signals.reduce((sum, s) => sum + (s.controller?.monitor.violations ?? 0), 0);
  const count = signals.filter((s) => reporting(s.controller)).length;
  return (
    <div className="ob-health">
      <button onClick={() => open("signals", (problem ?? affected)?.id ?? m.junction)}>
        <Cpu />
        <span>
          {m.source} · {count}/{signals.length} reporting
        </span>
        <ChevronRight />
      </button>
      {problem && (
        <button className="ob-warning" onClick={() => open("signals", problem.id)}>
          <CircleAlert />
          <span>
            {label(problem.controller)} · {crossings(m, problem.id)}
          </span>
          <ChevronRight />
        </button>
      )}
      {paused && (
        <button onClick={() => open("review", paused.id)}>
          <Pause />
          <span>Advice paused · {crossings(m, paused.id)}</span>
          <ChevronRight />
        </button>
      )}
      {affected && (
        <button className="ob-warning" onClick={() => open("signals", affected.id)}>
          <CircleAlert />
          <span>
            {total} {total === 1 ? "violation" : "violations"} this run · Review
          </span>
          <ChevronRight />
        </button>
      )}
    </div>
  );
}

function SummaryStats({ frame }: { frame: CityFrame }) {
  return (
    <dl className="ob-stats">
      <div>
        <dt>On the road</dt>
        <dd>{frame.stats.on_network.toLocaleString()}</dd>
      </div>
      <div>
        <dt>Stopped</dt>
        <dd>{frame.stats.stopped}</dd>
      </div>
      <div>
        <dt>Avg. speed</dt>
        <dd>
          {Math.round(frame.stats.mean_speed_kmh)} <small>km/h</small>
        </dd>
      </div>
    </dl>
  );
}

function Outlook({ frame, id, info }: { frame: CityFrame; id: string; info: JunctionBrief }) {
  const model = queueOutlook(frame, id);
  const origin = info.series.at(-1)?.t;
  if (!model || origin == null)
    return (
      <p>
        {info.forecast != null
          ? "If the recent trend holds, about " + info.forecast + " could be waiting in 60 s."
          : "No reliable forecast yet. Use the observed queue."}
      </p>
    );
  return (
    <details className="ob-model">
      <summary>
        <span>
          <Sparkles />
          Local forecast
        </span>
        About {model.prediction} waiting at {timeOf(origin + model.seconds)}
      </summary>
      <p>The model looks for three similar queue patterns and averages what followed 30 seconds later.</p>
      <p>
        Average error over {model.trials} recent checks was {model.mae.toFixed(1)} vehicles. Assuming no change gave{" "}
        {model.steadyMae.toFixed(1)}. These checks overlap.
      </p>
      <p>Start an observation to keep the current prediction and see the actual count.</p>
    </details>
  );
}

function Result({
  check,
  frame,
  session,
  open,
  compare,
  role,
  m,
}: {
  check: TrafficCheck;
  m: Mobility;
  frame: CityFrame;
  session: TrafficSession;
  open: Props["open"];
  compare: () => void;
  role: Role;
}) {
  const { start, end, id, kind } = check;
  const elapsed = (end?.t ?? frame.t_s) - start.t;
  const signal = frame.signals.find((s) => s.id === id);
  const c = signal?.controller;
  const before = start.mean,
    after = end?.mean;
  const change = before != null && after != null ? +(after - before).toFixed(1) : null;
  const violations = start.violations != null && end?.violations != null ? end.violations - start.violations : null;
  const accepted = start.accepted != null && end?.accepted != null ? end.accepted - start.accepted : null;
  const paused = c?.advice === "paused";
  const done = () => {
    session.dismiss();
    open("brief");
  };
  return (
    <>
      <div className="ob-section">
        <div className="ob-line">
          <strong>
            {kind === "watch"
              ? "Observation only"
              : kind === "pause"
                ? "Advice paused at start"
                : "Advice resumed at start"}
          </strong>
          <small>{timeOf(start.t)}</small>
        </div>
        <h2>{end ? "Minute complete" : Math.max(0, 60 - elapsed) + " s remaining"}</h2>
        <progress max={60} value={Math.max(0, elapsed)} aria-label="Simulated seconds observed" />
        {signal && session.live && !end && <SignalLine m={m} signal={signal} />}
      </div>
      {check.interrupted && (
        <p role="status" className="ob-warn">
          Observation interrupted. A link, advice state or sampling interval changed. Treat the readings as incomplete.
        </p>
      )}
      {check.prediction && (
        <div className="ob-model">
          <strong>Forecast for {timeOf(check.prediction.target)}</strong>
          <p>
            Predicted {check.prediction.count} waiting ·{" "}
            {check.prediction.observed != null
              ? "Observed " + check.prediction.observed
              : end
                ? "No matching sample"
                : "Awaiting sample"}
          </p>
        </div>
      )}
      {(check.interrupted || (violations != null && violations > 0)) && (
        <button className="ob-back" onClick={() => open("signals", id)}>
          <CircleAlert />
          Review signal history
          <ChevronRight />
        </button>
      )}
      <div className="ob-result">
        <h3>Average vehicles waiting</h3>
        <div className="ob-values">
          <div>
            <small>Previous minute</small>
            <strong>{before?.toFixed(1) ?? "—"}</strong>
          </div>
          <ArrowRight />
          <div>
            <small>{end ? "Check window" : "Collecting"}</small>
            <strong>{after?.toFixed(1) ?? "—"}</strong>
          </div>
        </div>
        {!end && <p>Measuring every five simulated seconds. You can leave this view.</p>}
        {end &&
          (change == null ? (
            <p>A minute needs 12 queue readings. Missing values stay blank.</p>
          ) : (
            !check.interrupted && (
              <p>
                {change === 0
                  ? "No measured change."
                  : Math.abs(change) + (change > 0 ? " more" : " fewer") + " waiting on average."}{" "}
                These samples alone cannot show why.
              </p>
            )
          ))}
      </div>
      {end && (
        <>
          <p>
            {[start.mode, end.mode].map((mode) => modes[mode ?? ""] ?? "Unknown").join(" → ")} · {timeOf(end.t)}
          </p>
          <p>
            {accepted != null && accepted >= 0 ? accepted + " suggestions accepted" : "No advice count"} ·{" "}
            {violations != null && violations >= 0 ? violations + " new violations" : "No monitor count"}
          </p>
        </>
      )}
      {paused && <p className="ob-warn">Advice remains paused until an operator resumes it.</p>}
      {paused && session.live && role === "operator" && (
        <button
          className="ob-primary"
          onClick={() => {
            session.dismiss();
            open("review", id);
          }}
        >
          Review resuming advice
          <ArrowRight />
        </button>
      )}
      {end && (
        <button className="ob-secondary" onClick={compare}>
          <FlaskConical />
          Compare plans in the lab
        </button>
      )}
      <button className="ob-quiet" onClick={done}>
        {end ? "Finish review" : "End observation"}
      </button>
    </>
  );
}
function Response({
  m,
  id,
  session,
  role,
  review,
  follow,
  open,
}: {
  m: Mobility;
  id: string;
  session: TrafficSession;
  role: Role;
  review: () => void;
  follow: Props["follow"];
  open: Props["open"];
}) {
  const [request, setRequest] = useState<{ existing: Set<string>; approach: string; queued: boolean }>();
  const sending = useRef<Set<string> | null>(null);
  const [pinned, setPinned] = useState<string>();
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(!m.trips.some((a) => a.target === id && activeTrip(a)));
  const [approach, setApproach] = useState<"N" | "E" | "S" | "W">("W");
  const trips = m.trips.filter((a) => a.target === id);
  const signal = m.frame?.signals.find((s) => s.id === id);
  const active = m.trips.filter(activeTrip);
  const existing = m.trip?.target === id ? m.trip : undefined;
  const latest = request
    ? undefined
    : pinned
      ? (trips.find((a) => a.id === pinned) ?? (existing?.id === pinned ? existing : undefined))
      : existing && activeTrip(existing)
        ? existing
        : (trips.find(activeTrip) ?? (preview ? undefined : trips.at(-1)));
  const ready =
    session.live && role === "operator" && signal?.controlled_by === "tazyn" && reporting(signal.controller);
  useEffect(() => {
    if (request) {
      const timer = window.setTimeout(() => {
        sending.current = null;
        setPreview(true);
        setError("Trip unconfirmed. Check Incidents before dispatching again.");
        setRequest(undefined);
      }, 12000);
      return () => window.clearTimeout(timer);
    }
  }, [request]);
  useEffect(() => {
    if (!request?.queued || sending.current !== request.existing) return;
    const matches = m.trips.filter(
      (a) => a.target === id && !request.existing.has(a.id) && a.approach === request.approach,
    );
    if (!matches.length) return;
    // Queuing is not a trip ID. Never infer a match from the last trip at that crossing.
    sending.current = null;
    setRequest(undefined);
    if (matches.length !== 1) {
      setError("Several trips match. Choose the right one in Incidents.");
      return;
    }
    const matched = matches[0]!;
    setPinned(matched.id);
    setPreview(false);
    m.selectTrip(matched);
  }, [request, id, m]);
  const dispatch = async () => {
    if (sending.current || !ready || active.length >= 3) return;
    const ids = new Set(m.trips.map((a) => a.id));
    sending.current = ids;
    setPinned(undefined);
    setPreview(true);
    setError("");
    setRequest({ existing: ids, approach, queued: false });
    try {
      await incidentApi.dispatch(id, approach);
      if (sending.current === ids) setRequest({ existing: ids, approach, queued: true });
    } catch (e) {
      if (sending.current !== ids) return;
      sending.current = null;
      setError(messageOf(e));
      setRequest(undefined);
    }
  };
  return (
    <>
      {latest && !preview && (
        <TripProgress
          trip={latest}
          m={m}
          stale={!session.live}
          follow={() => follow(latest)}
          review={() => {
            m.selectTrip(latest);
            review();
          }}
        />
      )}
      {latest && !preview && !activeTrip(latest) && role === "operator" && (
        <button
          className="ob-secondary"
          onClick={() => {
            setPinned(undefined);
            setPreview(true);
          }}
        >
          New ambulance drill
        </button>
      )}
      {(!latest || preview) && (
        <>
          <div className="ob-section">
            <div className="ob-eyebrow">
              <AmbulanceIcon /> Ambulance drill
            </div>
            <p>
              Send a simulated ambulance through the selected junction. The controller can grant or reject priority.
              Other traffic may wait longer.
            </p>
            <p>Any route change still needs operator approval in Incidents.</p>
          </div>
          <label className="ob-input">
            Junction
            <select disabled={!!request} value={id} onChange={(e) => open("response", e.target.value)}>
              {m.junctions.map((j) => (
                <option key={j.id} value={j.id}>
                  {shortName(j.name)}
                </option>
              ))}
            </select>
          </label>
          <label className="ob-input">
            Approach from
            <select
              disabled={!!request}
              value={approach}
              onChange={(e) => setApproach(e.target.value as typeof approach)}
            >
              <option value="W">West</option>
              <option value="E">East</option>
              <option value="N">North</option>
              <option value="S">South</option>
            </select>
          </label>
          <button
            className="ob-primary"
            disabled={!!request || !ready || active.length >= 3}
            onClick={() => void dispatch()}
          >
            <AmbulanceIcon />
            {request ? "Waiting for a new trip…" : "Send simulated ambulance"}
          </button>
          {!ready && <p>Dispatch needs a traffic operator and a connected TAZYN controller.</p>}
          {active.length >= 3 && <p>Three simulated ambulances are already active.</p>}
          {error && <p role="alert">{error}</p>}
          {!request && trips.length > 0 && (
            <button
              className="ob-quiet"
              onClick={() => {
                const trip = trips.at(-1)!;
                setPinned(trip.id);
                setPreview(false);
                setError("");
                m.selectTrip(trip);
              }}
            >
              View latest trip
              <ChevronRight />
            </button>
          )}
          <button className="ob-quiet" onClick={review}>
            Open incidents
            <ChevronRight />
          </button>
        </>
      )}
    </>
  );
}

export function OperatorBrief(props: Props) {
  const { m, session, role, ask, open, locate, page, compare } = props;
  const { frame, network } = m;
  const { live, check, pending } = session;
  const preferred = m.focus?.id ?? m.junction;
  const roadButton = props.roads && (
    <button className="ob-drill rp-entry" onClick={() => props.roads?.(page === "review" ? preferred : undefined)}>
      <Route />
      <span>
        Suggest new roads<small>Check demand, slopes and buildings</small>
      </span>
      <ChevronRight />
    </button>
  );
  // A changing queue should not move a decision to another crossing while someone is reading.
  const [suggestion, setSuggestion] = useState<{ id: string; time: number; selected: string }>();
  useEffect(() => {
    if (!live || !frame || page !== "brief") return;
    if (!suggestion || suggestion.selected !== preferred || frame.t_s - suggestion.time >= 30) {
      setSuggestion({ id: priorityJunction(frame, preferred), time: frame.t_s, selected: preferred });
    }
  }, [live, frame, page, preferred, suggestion]);
  if (!frame || !network || !live) {
    return (
      <div className="ob">
        <div className="ob-section" role="status">
          <div className="ob-eyebrow">
            <Activity />
            Simulation
          </div>
          <h2>
            {m.snap?.status === "preparing"
              ? "Preparing Taza"
              : m.snap?.status === "running"
                ? "Waiting for live updates"
                : "Explore traffic in Taza"}
          </h2>
          <p>
            {m.snap?.error ||
              (m.snap?.status === "running"
                ? "Controls are paused until fresh readings arrive."
                : m.snap?.status === "preparing"
                  ? "The first traffic readings will appear here."
                  : "Start a TAZYN simulation below to see queues, review timing advice and follow an ambulance.")}
          </p>
        </div>
        {frame && check?.end && <Result {...props} check={check} frame={frame} />}
        {roadButton}
        <button className="ob-secondary" onClick={() => open("traffic")}>
          Explore the city
          <ArrowRight />
        </button>
      </div>
    );
  }

  const ranked = suggestion?.id ?? preferred;
  const biggest = frame.signals.find((s) => s.id === ranked);
  const paused = frame.signals.find((s) => s.controller?.advice === "paused");
  const attention = paused?.id ?? ranked;
  const trip = m.trips.find(activeTrip);
  const id = page === "brief" ? attention : page === "check" ? (check?.id ?? pending?.id ?? preferred) : preferred;
  const signal = frame.signals.find((s) => s.id === id);
  const c = signal?.controller;
  const info = junctionBrief(frame, id, network);
  const canChange = role === "operator" && canAdjust(signal);
  const resume = c?.advice === "paused";
  const busy = !!pending || (!!check && !check.end);
  const heading = paused ? "Advice paused" : biggest?.queue ? "Queue to watch" : "Junction in focus";
  const explain = () =>
    ask(id, "What do the readings here suggest? Explain the main trade-off and what to check next.");
  const reviewButton = (
    <button
      className="ob-ai"
      title="Analyze this junction with TAZYN"
      aria-label="Analyze this junction with AI"
      onClick={explain}
    >
      <Sparkles />
      Ask AI
    </button>
  );
  const checkButton = (check || pending) && (
    <button className="ob-track" onClick={() => open("check", pending?.id ?? check?.id)}>
      <Clock3 />
      <span>
        {pending ? "Waiting for advice confirmation" : check?.end ? "View minute results" : "Observation in progress"}
        <small>{crossings(m, pending?.id ?? check!.id)}</small>
      </span>
      <ChevronRight />
    </button>
  );

  if (page === "brief")
    return (
      <div className="ob">
        <SummaryStats frame={frame} />
        {checkButton}
        {trip && (
          <button
            className="ob-track"
            onClick={() => {
              open("response", trip.target);
              m.selectTrip(trip);
            }}
          >
            <AmbulanceIcon />
            <span>
              {trip.proposals?.some((p) => p.status === "pending") ? "Route review needed" : "Ambulance en route"}
              <small>{crossings(m, trip.target)}</small>
            </span>
            <ChevronRight />
          </button>
        )}
        <div className="ob-main">
          <div className="ob-line">
            <div className="ob-eyebrow">
              <Activity />
              {heading}
            </div>
            {reviewButton}
          </div>
          <Reading m={m} id={id} locate={locate} />
          <Queue info={info} />
          <Explain info={info} signal={signal} />
          <button className="ob-primary" onClick={() => open("review", id)}>
            Review options
            <ArrowRight />
          </button>
        </div>
        {roadButton}
        <button className="ob-drill" onClick={() => open("response", preferred)}>
          <AmbulanceIcon />
          <span>
            Ambulance drill<small>Choose a junction and follow in 3D</small>
          </span>
          <ChevronRight />
        </button>
        <CityHealth m={m} frame={frame} open={open} />
      </div>
    );

  return (
    <div className="ob">
      <div className="ob-line">
        <button className="ob-back" onClick={() => open("brief")}>
          <ArrowLeft />
          Briefing
        </button>
        {page !== "response" && reviewButton}
      </div>
      <Reading m={m} id={id} locate={locate} />
      {page === "check" && check && <Result {...props} check={check} frame={frame} />}
      {page === "response" && <Response key={id} {...props} id={id} review={props.incidents} />}
      {page === "review" && (
        <>
          <label className="ob-input">
            Review another junction
            <select value={id} disabled={!!pending} onChange={(e) => open("review", e.target.value)}>
              {m.junctions.map((j) => (
                <option value={j.id} key={j.id}>
                  {shortName(j.name)}
                </option>
              ))}
            </select>
          </label>
          <div className="ob-section">
            <Queue info={info} />
            <Explain info={info} signal={signal} />
            {(signal?.controlled_by === "sumo" || reporting(c)) && <Outlook frame={frame} id={id} info={info} />}
            {signal && <SignalLine m={m} signal={signal} />}
            {info.nearby && info.nearby.sample > 0 && (
              <small className="ob-context">
                <Mountain />
                {info.nearby.uphill} uphill · {info.nearby.downhill} downhill within 150 m
              </small>
            )}
            {info.place && (
              <small className="ob-context">
                <MapPin />
                {info.place}
              </small>
            )}
            <button className="ob-back" onClick={() => open("signals", id)}>
              <Cpu />
              {m.source} · Signal history
              <ChevronRight />
            </button>
          </div>
          <h3>Choose a response</h3>
          {roadButton}
          {busy ? (
            checkButton
          ) : (
            <>
              <button
                className="ob-choice"
                onClick={() => {
                  session.start(id, "watch");
                  open("check");
                }}
                disabled={!signal || info.queue == null}
              >
                <Clock3 />
                <span>
                  Observe for 60 seconds<small>Keep the current plan. Compare average queues before and after.</small>
                </span>
                <ChevronRight />
              </button>
              {canChange && (
                <button
                  className="ob-choice"
                  onClick={() => {
                    session.start(id, resume ? "resume" : "pause");
                    open("check");
                  }}
                >
                  {resume ? <Play /> : <Pause />}
                  <span>
                    {resume ? "Approve resuming advice" : "Approve pausing advice"}
                    <small>
                      {resume
                        ? "Resume queue-based suggestions here. Side streets may wait longer."
                        : "Test fallback here. The controller can return to fixed timing. Advice stays off until resumed."}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              )}
              <small>Simulation only. The controller decides the lights.</small>
              <button className="ob-quiet" onClick={compare}>
                <FlaskConical />
                Test both plans separately
              </button>
            </>
          )}
        </>
      )}
      {page === "check" && !check && (
        <div className="ob-section" role="status">
          <h2>{pending ? "Request sent" : "No active observation"}</h2>
          <p>
            {pending
              ? "Waiting for the reported advice state before starting the minute."
              : session.error || "Choose a junction to start a check."}
          </p>
          {!pending && (
            <button className="ob-secondary" onClick={() => open("review", id)}>
              Review options
            </button>
          )}
        </div>
      )}
    </div>
  );
}
