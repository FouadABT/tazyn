import { useEffect, useState } from "react";
import { Activity, Ambulance, ChevronRight, Crosshair, Pause, Play, ShieldAlert } from "lucide-react";
import {
  cityApi,
  type CitySignal,
  type CitySnapshot,
  type ControllerReport,
  type QnxTiming,
  type SmartJunction,
} from "../lib/city";
import { messageOf, timeOf } from "../lib/mobility";
import { groupAspect, LAMP_NAME, type Lamp } from "../lib/signals";
import "./controllerPanel.css";

const names: Record<string, string> = {
  FIXED_TIME: "Fixed time",
  ADAPTIVE: "Adaptive",
  FALLBACK: "Fallback",
  FAULT: "Fault",
  LOST: "Link lost",
};

function shortName(name: string) {
  return name.replaceAll(/\b(Avenue|Rue) (du )?/g, "").replace(" (north crossroads)", " North");
}

function source(signal?: CitySignal) {
  if (signal?.controlled_by === "sumo") return "SUMO";
  const platform = signal?.controller?.platform;
  if (platform === "qnx") return "QNX";
  if (platform === "host") return "Host";
  return platform || "No report";
}

function health(c: ControllerReport) {
  if (c.lost) return "Link lost";
  if (c.link?.resyncing) return "Resyncing";
  const mode = names[c.mode] ?? "Unknown mode";
  return c.monitor.violations ? mode + " · History" : mode;
}

function LampReading({ axis, lamp }: { axis: string; lamp: Lamp }) {
  return (
    <span className="qc-lamp" aria-hidden="true" data-lamp={lamp} title={axis + " " + LAMP_NAME[lamp]}>
      {lamp === "?" ? "—" : LAMP_NAME[lamp]}
    </span>
  );
}

function duration(us: number) {
  if (us < 1000) return us + " µs";
  if (us < 1_000_000) return Number((us / 1000).toFixed(2)) + " ms";
  return Number((us / 1_000_000).toFixed(2)) + " s";
}

/** STATS is a separate observer. A recent sample alone cannot identify the city run's controller. */
function Timing({ id }: { id: string }) {
  const [reading, setReading] = useState<{ data: QnxTiming; received: number } | null>();
  const [now, setNow] = useState(0);
  useEffect(() => {
    let mounted = true;
    let busy = false;
    async function read() {
      if (busy) return;
      busy = true;
      try {
        const data = await cityApi.qnxTiming();
        if (mounted) setReading({ data, received: performance.now() });
      } catch {
        if (mounted) setReading(null);
      } finally {
        busy = false;
      }
    }
    void read();
    const poll = window.setInterval(read, 4000);
    const clock = window.setInterval(() => setNow(performance.now()), 1000);
    return () => {
      mounted = false;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, []);
  const data = reading?.data;
  const age = reading && data?.age_s != null ? data.age_s + Math.max(0, now - reading.received) / 1000 : null;
  const stale = data && (data.status === "stale" || (age !== null && age >= data.stale_after_s));
  const stats = data?.status === "fresh" && age !== null && !stale ? data.controllers[id] : undefined;
  const ageText = age === null ? "" : Math.floor(age) + "s ago";
  const note = reading === undefined ? "Checking…" : stale ? (ageText ? "Stale · " + ageText : "Stale") : "Unavailable";
  return (
    <section className={"qc-time" + (stats ? " is-fresh" : "")} aria-label="QNX controller timing">
      <header>
        <Activity aria-hidden="true" />
        <strong>QNX timing</strong>
        <span>{stats ? "Separate feed · " + ageText : note}</span>
      </header>
      {stats && (
        <>
          <dl>
            <div>
              <dt>Period</dt>
              <dd>{stats.period_us / 1000} ms</dd>
            </div>
            <div>
              <dt>Max late</dt>
              <dd title={stats.samples ? stats.late_max_us + " µs" : undefined}>
                {stats.samples ? duration(stats.late_max_us) : "—"}
              </dd>
            </div>
            <div>
              <dt>Misses</dt>
              <dd>{stats.misses.toLocaleString()}</dd>
            </div>
          </dl>
          <small>
            {stats.samples.toLocaleString()} cycles since launch · {duration(stats.budget_us)} budget
          </small>
        </>
      )}
    </section>
  );
}

function ModeHistory({ snap, id }: { snap: CitySnapshot; id: string }) {
  const events = (snap.frame?.events ?? [])
    .filter((e) => e.run_id === snap.run_id && e.kind === "signal" && e.junction === id && e.mode)
    .filter((e, i, list) => e.mode !== list[i - 1]?.mode)
    .slice(-3);
  if (events.length < 2) return null;
  return (
    <ol className="qc-history" aria-label="Recent controller modes in simulation time">
      {events.map((e, i) => (
        <li key={e.id} data-mode={e.mode}>
          {!!i && <ChevronRight aria-hidden="true" />}
          <span>
            {names[e.mode!] ?? e.mode}
            <small>{timeOf(e.t_s)}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** This instance is keyed by run, junction and reported advice. Only telemetry completes a request. */
function Advice({
  c,
  id,
  review,
  operator,
}: {
  c: ControllerReport;
  id: string;
  review?: Props["review"];
  operator: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const paused = c.advice === "paused";
  const manual = c.strategy === "queue-weighted" && !!c.advice;
  const disabled = pending || !!c.lost || c.link?.resyncing || c.mode === "FAULT";
  useEffect(() => {
    if (!pending) return;
    const timeout = window.setTimeout(() => {
      setPending(false);
      setError("No confirmation yet. Check the reported advice state.");
    }, 8000);
    return () => clearTimeout(timeout);
  }, [pending]);
  async function request() {
    setError("");
    setPending(true);
    try {
      await cityApi.advice(paused, id);
    } catch (e) {
      setPending(false);
      setError(messageOf(e));
    }
  }
  return (
    <>
      <div className="qc-advice">
        <span>
          <strong>{c.strategy === "fixed-time" ? "Fixed schedule" : "Advice " + (c.advice ?? "unknown")}</strong>
          <small>
            {c.recommendations.accepted} accepted · {c.recommendations.rejected} rejected
          </small>
        </span>
        {manual && operator && (
          <button disabled={disabled} onClick={() => (review ? review("review", id) : void request())}>
            {paused ? <Play /> : <Pause />}
            {pending ? "Waiting…" : review ? "Review advice" : paused ? "Resume advice" : "Pause advice"}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {manual && <p>Simulation only. The controller decides the lights.</p>}
    </>
  );
}

function Dispatch({
  id,
  disabled,
  active,
  review,
}: {
  id: string;
  disabled: boolean;
  active: number;
  review?: Props["review"];
}) {
  const [state, setState] = useState<"idle" | "sending" | "queued">("idle");
  const [error, setError] = useState("");
  useEffect(() => {
    if (state !== "queued") return;
    const timeout = window.setTimeout(() => setState("idle"), 6000);
    return () => clearTimeout(timeout);
  }, [state]);
  async function request() {
    setState("sending");
    setError("");
    try {
      await cityApi.ambulance(id);
      setState("queued");
    } catch (e) {
      setState("idle");
      setError(messageOf(e));
    }
  }
  return (
    <>
      <button
        className="qc-dispatch"
        disabled={disabled || active >= 3 || state !== "idle"}
        onClick={() => (review ? review("response", id) : void request())}
      >
        <Ambulance />
        {state === "sending"
          ? "Sending request…"
          : state === "queued"
            ? "Ambulance request queued"
            : active >= 3
              ? "3 simulated ambulances active"
              : review
                ? "Ambulance drill"
                : "Send simulated ambulance"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

type Props = {
  snap: CitySnapshot | null;
  stale: boolean;
  junctions: SmartJunction[];
  selected: string;
  select: (id: string) => void;
  locate: (id: string) => void;
  review?: (page: "response" | "review", id: string) => void;
  operator?: boolean;
};

export function ControllerPanel({ snap, stale, junctions, selected, select, locate, review, operator = true }: Props) {
  const current = junctions.find((j) => j.id === selected) ?? junctions[0];
  if (!current) return <p className="tm-empty">No mapped junctions.</p>;
  const live = !stale && snap?.status === "running" ? snap.frame : null;
  const readings = live?.signals ?? [];
  const signal = readings.find((s) => s.id === current.id);
  const report = signal?.controlled_by === "tazyn" ? signal.controller : null;
  const active = live?.ambulances?.filter((a) => a.status === "driving" || a.status === "dispatched").length ?? 0;
  const count = readings.filter(
    (s) => s.controlled_by === "tazyn" && s.controller && !s.controller.lost && !s.controller.link?.resyncing,
  ).length;
  return (
    <section className="qc-panel" aria-label="Junction controllers">
      <div className="qc-head" aria-hidden="true">
        <span>
          {live && snap?.run.signals === "tazyn" ? count + " of " + junctions.length + " reporting" : "Junctions"}
        </span>
        <span>N–S</span>
        <span>E–W</span>
      </div>
      {junctions.map((j) => {
        const s = readings.find((item) => item.id === j.id);
        const c = s?.controlled_by === "tazyn" ? s.controller : null;
        const state = c ? health(c) : null;
        const warning = c && (c.lost || c.link?.resyncing || c.monitor.violations > 0 || c.mode === "FAULT");
        const ns = groupAspect(s, j.heads ?? [], "NS");
        const ew = groupAspect(s, j.heads ?? [], "EW");
        const status = [source(s), state, c?.advice === "paused" && c.mode !== "FALLBACK" ? "Paused" : null]
          .filter(Boolean)
          .join(" · ");
        return (
          <div key={j.id} className="qc-row" data-active={current.id === j.id}>
            <button
              className="qc-select"
              aria-pressed={current.id === j.id}
              aria-label={[j.name, status, "North–south " + LAMP_NAME[ns], "East–west " + LAMP_NAME[ew]].join(", ")}
              title={j.name}
              onClick={() => select(j.id)}
            >
              <span className="qc-junction">
                <strong>{shortName(j.name)}</strong>
                <small data-status={warning ? "alert" : c?.mode}>{status}</small>
              </span>
              <LampReading axis="North–south" lamp={ns} />
              <LampReading axis="East–west" lamp={ew} />
            </button>
            <button
              className="qc-locate"
              title={"Locate " + j.name}
              aria-label={"Locate " + j.name}
              onClick={() => locate(j.id)}
            >
              <Crosshair />
            </button>
          </div>
        );
      })}
      <div className="qc-detail">
        <strong>{shortName(current.name)}</strong>
        {report && snap ? (
          <>
            <div className="qc-checks">
              <span>{(report.monitor.checks + report.monitor.display_checks).toLocaleString()} checks</span>
              <span data-error={report.monitor.violations > 0}>
                {report.monitor.violations} {report.monitor.violations === 1 ? "violation" : "violations"}
              </span>
              <span>
                {report.fallbacks ?? "—"} {report.fallbacks === 1 ? "fallback" : "fallbacks"}
              </span>
            </div>
            {report.monitor.violations > 0 && (
              <div className="qc-alert" role="status">
                <strong>History for this run</strong>
                <strong>
                  Controller violations {report.monitor.controller_violations} · Display violations{" "}
                  {report.monitor.display_violations}
                </strong>
                {report.monitor.last_violation && (
                  <p>
                    Last alert · {report.monitor.last_violation.invariant} ({report.monitor.last_violation.detail})
                  </p>
                )}
              </div>
            )}
            {(report.lost || report.link?.resyncing) && (
              <p className="qc-warning">
                <ShieldAlert />
                {report.lost ? "Controller link lost" : "Waiting for the controller’s next all-red clearance"}
              </p>
            )}
            <ModeHistory snap={snap} id={current.id} />
            <Advice
              key={JSON.stringify([snap.run_id, current.id, report.advice])}
              id={current.id}
              c={report}
              review={review}
              operator={operator}
            />
            {operator && (
              <Dispatch
                review={review}
                key={JSON.stringify([snap.run_id, current.id])}
                id={current.id}
                active={active}
                disabled={!!report.lost || !!report.link?.resyncing || report.mode === "FAULT"}
              />
            )}
          </>
        ) : (
          <p>
            {stale
              ? "Waiting for fresh simulation updates."
              : signal?.controlled_by === "sumo"
                ? "SUMO controls this junction. Start a TAZYN run to inspect a controller."
                : live
                  ? "Waiting for a controller report."
                  : "Start a TAZYN simulation to see live signals."}
          </p>
        )}
      </div>
      <Timing id={current.id} />
      {readings.some((s) => s.controller?.platform === "qnx") && <p>QNX source reported by gateway, unverified.</p>}
    </section>
  );
}
