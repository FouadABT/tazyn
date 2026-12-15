import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  FlaskConical,
  LoaderCircle,
  Route,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import {
  intelligence,
  type IntelligenceJob,
  type IntelligenceStatus,
  type Comparison,
  type Priority,
  type CityPolicy,
} from "../lib/intelligence";
import { messageOf, type Mobility, type Role } from "../lib/mobility";
import type { CityFrame, CitySignal } from "../lib/city";
import { trafficAdvice } from "../lib/roadStudy";
import { priorityJunction } from "../lib/trafficBrief";
import "./junctionAnalysis.css";

export const priorityNames: Record<Priority, string> = {
  wait: "Reduce total waiting",
  trips: "Complete more trips",
  side_streets: "Shorten side-street waits",
  arrival: "Shortest route time without traffic",
};
const priorities = Object.keys(priorityNames) as Priority[];
const show = (n: number | null | undefined, unit = "") =>
  n == null ? "Unavailable" : n.toLocaleString(undefined, { maximumFractionDigits: 2 }) + unit;
export function useInvestigation() {
  const [status, setStatus] = useState<IntelligenceStatus>();
  const [statusError, setStatusError] = useState("");
  const [comparison, setComparison] = useState<Comparison>();
  const [comparisonId, setComparisonId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () =>
    intelligence
      .status()
      .then((s) => {
        setStatus(s);
        setStatusError("");
        if (s.latest_comparison) setComparisonId((id) => id || s.latest_comparison!);
      })
      .catch((e) => setStatusError(messageOf(e)));
  useEffect(() => {
    void refresh();
    const t = window.setInterval(refresh, 30000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (!comparisonId) return;
    let timer: number | undefined,
      active = true;
    const poll = async () => {
      try {
        const c = await intelligence.comparison(comparisonId);
        if (!active) return;
        setComparison(c);
        setError("");
        if (c.status === "queued" || c.status === "running") timer = window.setTimeout(poll, 1500);
      } catch (e) {
        if (active) {
          setError(messageOf(e));
          setBusy(false);
        }
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    comparisonId,
    status?.policy.primary,
    status?.policy.limits.max_wait_veh_h,
    status?.policy.limits.max_side_wait_s,
    status?.policy.limits.min_trips,
  ]);
  async function start(kind: Comparison["kind"], duration_s: number, event_id?: string) {
    setBusy(true);
    setError("");
    try {
      const c = await intelligence.compare({ kind, duration_s, event_id, request_id: crypto.randomUUID() });
      setComparison(c);
      setComparisonId(c.id);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (!comparisonId) return;
    try {
      setComparison(await intelligence.cancel(comparisonId));
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return { comparison, comparisonId, setComparisonId, status, refresh, statusError, error, start, busy, cancel };
}
export type Investigation = ReturnType<typeof useInvestigation>;

export function ComparisonPanel({ ai, m, ask }: { ai: Investigation; m: Mobility; ask: (question: string) => void }) {
  const [kind, setKind] = useState<Comparison["kind"]>(m.replay ? "priority" : "timing");
  const [seconds, setSeconds] = useState(300);
  const c = ai.comparison?.id === ai.comparisonId ? ai.comparison : undefined;
  const pending = ai.busy || c?.status === "queued" || c?.status === "running";
  return (
    <div className="lab-grid">
      <section className="paper inset">
        <div className="eyebrow">
          <FlaskConical size={16} />
          Independent simulation
        </div>
        <h2>Compare two plans</h2>
        <p className="sub">Test the same Taza traffic twice on the host. The city simulation keeps running.</p>
        <div className="stack fields">
          <label>
            What to compare
            <select value={kind} onChange={(e) => setKind(e.target.value as Comparison["kind"])}>
              <option value="timing">Fixed vs adaptive timing</option>
              <option value="priority">Ambulance priority on vs off</option>
            </select>
          </label>
          <label>
            Simulated time from 07:00
            <select value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>
              {[120, 300, 900, 3600].map((s) => (
                <option key={s} value={s}>
                  {s / 60} minutes
                </option>
              ))}
            </select>
          </label>
          {kind === "priority" && (
            <p className="sub">
              Tests a modeled trip at RN29 × Rue Anoual. The recorded ambulance run alone cannot measure time saved.
            </p>
          )}
          <button className="action primary" onClick={() => void ai.start(kind, seconds, m.eventId)} disabled={pending}>
            {pending ? <LoaderCircle className="spin" /> : <FlaskConical />} {pending ? "Comparing…" : "Run comparison"}
          </button>
          {pending && c && !ai.busy && (
            <button className="link" onClick={() => void ai.cancel()}>
              Cancel experiment
            </button>
          )}
          {ai.error && <p role="alert">{ai.error}</p>}
        </div>
      </section>
      <section className="paper inset">
        <div className="row">
          <h2>Comparison results</h2>
          {c && <span className="tag">{c.status}</span>}
        </div>
        {c && (
          <p className="fine">
            {c.archived ? "Saved host experiment" : "Host experiment"} ·{" "}
            {c.kind === "priority" ? "Ambulance priority" : "Signal timing"} · {c.id}
          </p>
        )}
        {!c && (
          <p className="sub">Choose a comparison to see total wait, completed trips and effects on nearby streets.</p>
        )}
        {pending && (
          <p className="notice" role="status">
            You can leave this view. Results will appear here when both runs finish.
          </p>
        )}
        {c?.error && <p role="alert">{c.error}</p>}
        {c?.result && (
          <>
            <p className="sub">
              {c.result.scope} · {c.result.window} · Seed {c.result.seed}
            </p>
            {c.kind === "priority" && (
              <section className="crossings">
                <h3>Ambulance crossing time</h3>
                {Object.entries(c.result.runs).map(([name, r]) => (
                  <div key={name}>
                    <span>{name.replaceAll("-", " ")}</span>
                    <div>
                      <i
                        style={{
                          width:
                            (100 * (r.ambulance_crossing_s ?? 0)) /
                              Math.max(1, ...Object.values(c.result!.runs).map((x) => x.ambulance_crossing_s ?? 0)) +
                            "%",
                        }}
                      />
                    </div>
                    <strong>{show(r.ambulance_crossing_s, " s")}</strong>
                  </div>
                ))}
                <p className="fine">One pair of modeled trips. The recorded QNX event has no comparison of its own.</p>
              </section>
            )}
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Measure</th>
                    {Object.keys(c.result.runs).map((k) => (
                      <th key={k}>{k.replaceAll("-", " ")}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      "city_wait_veh_h",
                      "trips_completed",
                      "unfinished",
                      "max_side_wait_s",
                      "ambulance_crossing_s",
                      "teleports",
                      "monitor_violations",
                    ] as const
                  ).map((k, i) => {
                    if (k === "ambulance_crossing_s" && c.kind !== "priority") return null;
                    return (
                      <tr key={k}>
                        <td>
                          {
                            [
                              "Total wait (vehicle-hours)",
                              "Completed trips",
                              "Unfinished trips",
                              "Longest side-street wait",
                              "Ambulance crossing",
                              "Simulator relocations",
                              "Monitor violations",
                            ][i]
                          }
                        </td>
                        {Object.entries(c.result!.runs).map(([name, r]) => (
                          <td key={name}>{show(r[k], k.endsWith("_s") ? " s" : "")}</td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {c.ranking && (
              <div className="notice">
                <strong>
                  {c.ranking.recommended ? "Suggested plan · " + c.ranking.recommended : "No clear winner"}
                </strong>
                <p>{c.ranking.reason}</p>
                {[...c.ranking.tradeoffs, ...c.ranking.gaps, ...Object.values(c.ranking.blocked).flat()].map(
                  (line, i) => (
                    <p key={i}>{line}</p>
                  ),
                )}
                {c.ranking.next_test && <p>{c.ranking.next_test}</p>}
              </div>
            )}
            <p className="fine">
              Generated {new Date(c.result.generated_utc).toLocaleString()}
              {c.policy && " · " + priorityNames[c.policy.primary]}
            </p>
            <button
              className="action"
              onClick={() => ask("Explain this comparison and what evidence could change the recommendation.")}
            >
              <Sparkles />
              Explain results
            </button>
          </>
        )}
      </section>
    </div>
  );
}

export function Priorities({ ai }: { ai: Investigation }) {
  const [draft, setDraft] = useState<CityPolicy>();
  const [token, setToken] = useState(""),
    [note, setNote] = useState("");
  const p = draft ?? ai.status?.policy;
  if (!p) return <p role="status">{ai.statusError || "Loading city priorities…"}</p>;
  return (
    <div className="lab-grid">
      <section className="paper inset">
        <h2>City priorities</h2>
        <p className="sub">Choose how Taza evaluates new comparisons. Signal rules are independent.</p>
        <form
          className="stack fields"
          onSubmit={async (e) => {
            e.preventDefault();
            setNote("Saving…");
            try {
              await intelligence.policy(p, token);
              setToken("");
              setDraft(undefined);
              await ai.refresh();
              setNote("Priorities saved for new comparisons.");
            } catch (err) {
              setNote(messageOf(err));
            }
          }}
        >
          <label>
            Main goal
            <select
              value={p.primary}
              onChange={(e) => {
                const value = e.target.value as Priority;
                setDraft({ ...p, primary: value, secondary: priorities.filter((k) => k !== value) });
              }}
            >
              {priorities.map((k) => (
                <option key={k} value={k}>
                  {priorityNames[k]}
                </option>
              ))}
            </select>
          </label>
          <p className="fine">Other goals are shown as trade-offs. Leave a limit blank to make it optional.</p>
          {(["max_wait_veh_h", "min_trips", "max_side_wait_s"] as const).map((key, i) => (
            <label key={key}>
              {
                ["Maximum total wait (vehicle-hours)", "Minimum trips completed", "Maximum side-street wait (seconds)"][
                  i
                ]
              }
              <input
                type="number"
                min={0}
                step={key === "min_trips" ? 1 : "any"}
                placeholder="No limit"
                value={p.limits[key] ?? ""}
                onChange={(e) =>
                  setDraft({
                    ...p,
                    limits: { ...p.limits, [key]: e.target.value === "" ? null : Number(e.target.value) },
                  })
                }
              />
            </label>
          ))}
          <label>
            Official access token
            <input
              type="password"
              autoComplete="off"
              value={token}
              required
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <button className="action primary" type="submit">
            Save priorities
          </button>
          {note && <p role="status">{note}</p>}
        </form>
      </section>
      <section className="paper inset">
        <h2>How recommendations work</h2>
        <p className="sub">
          Only options that meet every mandatory limit qualify. An unknown value is never treated as zero.
        </p>
        <h3>Active goal</h3>
        <p className="notice">{ai.status && priorityNames[ai.status.policy.primary]}</p>
        <h3>When evidence is incomplete</h3>
        <p className="sub">
          If the main goal clearly favors one option, you’ll see why, which secondary measurements are missing and what
          might change the result. Without a clear result on the main goal, you’ll see the alternatives and the next
          test.
        </p>
        <p className="sub">A traffic operator must approve every simulated emergency detour.</p>
      </section>
    </div>
  );
}

interface Exchange {
  question: string;
  localPlan?: { id: string; name: string; clock: string; assessment: NonNullable<ReturnType<typeof trafficAdvice>> };
  job?: IntelligenceJob;
  error?: string;
  context: string;
}
export interface AssistantOpen {
  question: string;
  comparison?: boolean;
  junction?: string;
}

const direction: Record<string, string> = { N: "North", S: "South", E: "East", W: "West" };
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

function junctionAdvice(signal: CitySignal, change?: number) {
  const c = signal.controller;
  if (c?.lost || c?.mode === "FAULT" || c?.link?.resyncing)
    return "Check the controller connection and signal history before interpreting the queue.";
  if (c?.monitor.violations)
    return `This run has ${c.monitor.controller_violations} controller and ${c.monitor.display_violations} display violations here. Review their timing before comparing plans.`;
  if (c?.preempt && c.preempt !== "none")
    return "Emergency priority is active. Check the trip timeline for confirmation that priority clears after the crossing.";
  if (c?.mode === "FALLBACK" || c?.advice === "paused")
    return "Check whether advice was paused or the controller fell back to fixed timing before assessing delays.";
  if (!isCount(signal.queue)) return "The queue reading is missing. Check the simulated detectors first.";
  if (!signal.queue) return "No vehicles are waiting here. Check again as the next group arrives.";
  if (change === undefined)
    return "Watch the next signal cycle. One reading cannot tell us whether the queue is growing.";
  if (change > 0)
    return "The queue grew. Check whether it clears on the next green. If it keeps growing, compare fixed and adaptive timing in Simulations.";
  return change < 0
    ? "Fewer vehicles are waiting. Check the side streets before attributing the drop to signal timing."
    : "The queue count is unchanged. Check whether vehicles move through on the next green.";
}

function JunctionAnalysis({ frame, signal }: { frame: CityFrame; signal: CitySignal }) {
  const local = trafficAdvice(frame, signal.id);
  const before = frame.queue_samples
    ?.slice()
    .reverse()
    .find((p) => frame.t_s - p.t_s >= 30 && frame.t_s - p.t_s <= 36 && isCount(p.queues[signal.id]));
  const change = before && isCount(signal.queue) ? signal.queue - before.queues[signal.id]! : undefined;
  const approaches = Object.entries(signal.approaches ?? {});
  return (
    <section className="junction-analysis" aria-label="Local junction analysis">
      <div className="eyebrow">Local analysis · Rule-based</div>
      <h3>
        {isCount(signal.queue)
          ? `${signal.queue} ${signal.queue === 1 ? "vehicle" : "vehicles"} waiting`
          : "Queue unknown"}
      </h3>
      <p className="fine">
        Simulation · {frame.clock}
        {before &&
          change !== undefined &&
          ` · ${change > 0 ? "+" : ""}${change} over ${Math.round(frame.t_s - before.t_s)} s`}
      </p>
      {approaches.length > 0 && (
        <ul aria-label="Queues by approach">
          {approaches.map(([key, value]) => (
            <li key={key}>
              {direction[key] ?? key} <strong>{isCount(value?.queue) ? value.queue : "—"}</strong>
            </li>
          ))}
        </ul>
      )}
      <p>{junctionAdvice(signal, change)}</p>
      {local?.mean != null && <p>Average over the last minute · {local.mean.toFixed(1)} waiting.</p>}
      {local?.model && (
        <p>
          Local forecast · About {local.model.prediction} waiting 30 seconds after the latest detector reading. Based on
          similar recent queues.
        </p>
      )}
      {local?.history && !signal.controller?.lost && <p>{local.advice}</p>}
    </section>
  );
}

export function Assistant({
  open,
  close,
  m,
  ai,
  role,
  results,
  roads,
}: {
  open: AssistantOpen | null;
  roads?: (id: string) => void;
  close: () => void;
  m: Mobility;
  ai: Investigation;
  role: Role;
  results: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(""),
    [local, setLocal] = useState(false);
  const [history, setHistory] = useState<Exchange[]>([]);
  const [save, setSave] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const scope = !m.replay && !open?.comparison ? open?.junction : undefined;
  const junction = scope ? m.junctions.find((j) => j.id === scope) : undefined;
  const signal = junction && m.frame?.signals.find((s) => s.id === junction.id);
  const tick = m.frame && `${m.run}/${m.snap?.revision ?? m.frame.t_s}`;
  const [expired, setExpired] = useState<string>();
  useEffect(() => {
    if (!tick) return;
    const timer = window.setTimeout(() => setExpired(tick), 5000);
    return () => window.clearTimeout(timer);
  }, [tick]);
  const fresh = m.link === "open" && m.snap?.status === "running" && m.snap.run_id === m.run && tick !== expired;
  const suffix = junction ? `\nFocus on ${junction.name} (${junction.id}) in the supplied junction evidence.` : "";
  const limit = 1200 - suffix.length;
  const available = ai.status && (ai.status.local_ready || (!local && ai.status.cloud_configured));
  const localRoads =
    !!roads &&
    !open?.comparison &&
    !available &&
    /\b(?:new|suggest|propose|build|plan|add|create|design|connect|improve)\w*\b.{0,48}\b(?:roads?|streets?|bypasses|bypass|connectors?|links?)\b|\b(?:road|street) (?:ideas|suggestions|proposals)\b/i.test(
      query,
    );
  const trafficId =
    fresh && m.frame && !open?.comparison && !m.replay ? (scope ?? priorityJunction(m.frame, m.junction)) : undefined;
  const localTraffic =
    !available &&
    !localRoads &&
    !!trafficId &&
    /\b(?:improve|ease|reduce|fix|manage|optimi[sz]e|help|solve|relieve|cut)\w*\b.{0,40}\b(?:traffic|queues?|congestion|delay|waiting|jams?)\b|\btraffic (?:plan|flow|suggestions|advice)\b/i.test(
      query,
    );
  const canSend =
    !busy &&
    query.trim().length >= 3 &&
    query.trim().length <= limit &&
    (localRoads || localTraffic || !scope || (fresh && signal && available));
  const context = scope
    ? `${m.run} / junction / ${scope} / ${role}`
    : m.run + " / " + (m.trip?.id ?? m.junction) + (open?.comparison ? " / " + ai.comparisonId : "");
  const current = history.filter((x) => x.context === context);
  const latest = current.at(-1)?.job;
  const follow = useRef<{ context: string; id: string; event?: string } | undefined>(undefined);
  const end = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) {
      setQuery(open.question);
      ref.current?.showModal();
      void ai.refresh();
    } else ref.current?.close();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open && current.length) end.current?.scrollIntoView({ block: "nearest" });
  }, [history, open, current.length]);
  const advise = (question: string) => {
    if (busy || !trafficId || !m.frame) return;
    const name = m.junctions.find((j) => j.id === trafficId)?.name ?? "Selected junction";
    const assessment = trafficAdvice(m.frame, trafficId);
    const plan = assessment
      ? { localPlan: { id: trafficId, name, clock: m.frame.clock, assessment } }
      : { error: "A fresh junction count is needed. Check the detectors first." };
    setHistory((h) => [...h.slice(-29), { context, question, ...plan }]);
  };
  const ask = async () => {
    if (!canSend) return;
    if (localRoads) {
      roads?.(scope ?? "");
      return;
    }
    if (localTraffic) {
      advise(query.trim());
      setQuery("");
      return;
    }
    const question = query.trim();
    setBusy(true);
    setQuery("");
    const item = { question, context };
    setHistory((h) => [...h.slice(-29), item]);
    const update = (data: Partial<Exchange>) => setHistory((h) => [...h.slice(0, -1), { ...item, ...data }]);
    try {
      const previous = follow.current?.context === context ? follow.current : undefined;
      const event = previous
        ? previous.event
        : scope
          ? m.frame?.events?.filter((e) => e.run_id === m.run && e.junction === scope && e.kind === "signal").at(-1)?.id
          : m.eventId;
      const { id } = await intelligence.ask({
        question: question + suffix,
        role,
        mode: local ? "local" : "auto",
        event_id: event,
        previous_id: previous?.id,
        comparison_id: open?.comparison ? ai.comparisonId : undefined,
        compare: open?.comparison ? false : undefined,
      });
      for (;;) {
        if (!alive.current) return;
        const job = await intelligence.job(id);
        update({ job });
        if (job.comparison_id) ai.setComparisonId(job.comparison_id);
        if (job.status !== "running") {
          if (job.status === "done") follow.current = { context, id, event };
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    } catch (err) {
      update({ error: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog
      className="assistant"
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      aria-label="Ask TAZYN"
    >
      <div className="drawer">
        <div className="row">
          <h2>
            <Sparkles /> Ask TAZYN
          </h2>
          <button className="icon-btn" aria-label="Close assistant" onClick={close}>
            <X />
          </button>
        </div>
        <div className="row fine">
          <span>
            {scope
              ? (junction?.name ?? "Junction unavailable")
              : m.replay
                ? "E11c · Full recording"
                : (m.trip?.id ?? m.clock ?? "Taza")}
          </span>
          <label>
            <input type="checkbox" checked={local} onChange={(e) => setLocal(e.target.checked)} /> Local only
          </label>
        </div>
        <div className="drawer-log">
          {trafficId && (
            <button className="prompt" disabled={busy} onClick={() => advise("How can we improve traffic?")}>
              Improve traffic {scope ? "here" : "in Taza"} <ChevronRight size={16} />
            </button>
          )}
          {roads && !open?.comparison && (
            <button className="prompt ai-road" onClick={() => roads(scope ?? "")}>
              <Route size={18} />
              <span>
                Suggest new roads<small>{scope ? "This junction" : "Across Taza"} · Local 3D study</small>
              </span>
              <ChevronRight size={16} />
            </button>
          )}
          {scope &&
            (fresh && signal && m.frame ? (
              <JunctionAnalysis frame={m.frame} signal={signal} />
            ) : (
              <p role="status">Waiting for a fresh reading from this junction.</p>
            ))}
          {scope && current.length > 0 && (
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                follow.current = undefined;
                setHistory((h) => h.filter((item) => item.context !== context));
              }}
            >
              Start again with the latest event
            </button>
          )}
          {!scope && !current.length && (
            <>
              <h3>What would you like to explore?</h3>
              <p className="sub">Ask about the selected event or test an alternative in a separate simulation.</p>
              {[
                "What happened at this intersection?",
                "Did priority save the ambulance time?",
                "Compare fixed and adaptive timing in Taza.",
              ].map((q) => (
                <button className="prompt" key={q} onClick={() => setQuery(q)}>
                  {q}
                  <ChevronRight size={16} />
                </button>
              ))}
            </>
          )}
          {current.map(({ question, job, error, localPlan }, i) => (
            <div className="exchange" key={i}>
              <p className="bubble">{question}</p>
              {localPlan && (
                <section className="junction-analysis" aria-label="Traffic recommendation">
                  <div className="eyebrow">Local rules · Simulation snapshot · {localPlan.clock}</div>
                  <h3>{localPlan.name}</h3>
                  <p>
                    {localPlan.assessment.queue} waiting
                    {localPlan.assessment.focus &&
                      `, including ${localPlan.assessment.focus.count} from the ${localPlan.assessment.focus.side}`}
                    .
                    {localPlan.assessment.mean != null &&
                      ` Last minute averaged ${localPlan.assessment.mean.toFixed(1)} waiting.`}
                  </p>
                  {localPlan.assessment.model && (
                    <p>
                      Local forecast · About {localPlan.assessment.model.prediction} waiting 30 s after the last sample.
                    </p>
                  )}
                  <strong>{localPlan.assessment.advice}</strong>
                  {localPlan.assessment.history && (
                    <p>Signal history has alerts. Review those before drawing conclusions.</p>
                  )}
                  <p>
                    For a lasting change, look for a queue across several peaks and journeys that could avoid this
                    crossing.
                  </p>
                  <button className="link" onClick={results}>
                    Compare signal timing <ArrowRight size={16} />
                  </button>
                  {roads && (
                    <button className="link" onClick={() => roads(localPlan.id)}>
                      Study roads here <Route size={16} />
                    </button>
                  )}
                </section>
              )}
              {job?.provider && (
                <div className="eyebrow">
                  <Sparkles size={14} />
                  {job.provider === "cloud" ? "Cloud AI" : "Local AI"} · {job.model}
                </div>
              )}
              {job?.answer && <p className="answer">{job.answer}</p>}
              {(error || job?.error) && (
                <p role="alert">
                  <CircleAlert size={15} />
                  {error || job?.error}
                </p>
              )}
              {job?.status === "refused" && <p>The model declined this question.</p>}
              {job?.steps?.length ? (
                !job.answer && job.status === "running" ? (
                  <p className="fine">{job.steps.at(-1)}</p>
                ) : (
                  <details>
                    <summary>Investigation steps</summary>
                    {job.steps.map((s, n) => (
                      <p className="fine" key={n}>
                        {s}
                      </p>
                    ))}
                  </details>
                )
              ) : null}
              {job?.evidence?.length ? (
                <details>
                  <summary>Evidence · {job.evidence.length}</summary>
                  {job.evidence.map((e, n) => (
                    <div key={n} className="evidence">
                      <strong>
                        {e.specialist} · {e.source}
                      </strong>
                      <p>{e.detail}</p>
                    </div>
                  ))}
                </details>
              ) : null}
              {job?.comparison_id && (
                <button
                  className="link"
                  onClick={() => {
                    ai.setComparisonId(job.comparison_id!);
                    results();
                  }}
                >
                  View comparison <ArrowRight size={15} />
                </button>
              )}
              {job?.status === "done" && (
                <button
                  className="link"
                  disabled={!!save[job.id]}
                  onClick={async () => {
                    setSave((s) => ({ ...s, [job.id]: "Saving…" }));
                    try {
                      await intelligence.save(job.id);
                      setSave((s) => ({ ...s, [job.id]: "Saved to advisory board" }));
                    } catch (err) {
                      setSave((s) => ({ ...s, [job.id]: messageOf(err) }));
                    }
                  }}
                >
                  {save[job.id] ? <Check size={15} /> : <ClipboardCheck size={15} />}
                  {save[job.id] ?? "Save suggestion"}
                </button>
              )}
            </div>
          ))}
          {busy && (
            <p className="fine" role="status">
              <LoaderCircle className="spin" size={16} /> Checking the evidence…
            </p>
          )}
          <div ref={end} />
        </div>
        <form
          className="ask-form"
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          <textarea
            aria-label="Question for TAZYN"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask about Taza…"
            maxLength={limit}
            onKeyDown={(e) => {
              if (!scope && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void ask();
              }
            }}
          />
          <button
            className="action primary"
            disabled={!canSend}
            aria-label={
              localRoads ? "Open local road study" : localTraffic ? "Get local traffic advice" : "Send question"
            }
          >
            {localRoads ? <Route /> : <Send />}
          </button>
        </form>
        <p className="fine" aria-live="polite">
          {latest?.status === "done" ? "Answer available · " : ""}
          {localRoads
            ? "Open the local road study. Your question stays on this device."
            : localTraffic
              ? "Check simulated traffic locally. Your question stays on this device."
              : !ai.status
                ? ai.statusError || "Checking AI availability…"
                : scope && !available
                  ? (local ? "Local model unavailable." : "AI models unavailable.") +
                    " Local analysis uses rules and simulated readings."
                  : [
                      ai.status.local_ready ? "Local model ready" : "Local model unavailable",
                      ai.status.cloud_configured ? "Cloud configured" : "No cloud key detected",
                    ].join(" · ")}
        </p>
      </div>
    </dialog>
  );
}
