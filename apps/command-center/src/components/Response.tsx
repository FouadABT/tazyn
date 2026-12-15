import { useEffect, useState } from "react";
import {
  Ambulance as AmbulanceIcon,
  ArrowRight,
  Check,
  CircleAlert,
  ChevronRight,
  Clock3,
  FileClock,
  MapPin,
  ParkingCircle,
  Route,
  Sparkles,
  X,
} from "lucide-react";
import { incidentApi, type DetourReview, type Detour, type RoadClosure } from "../lib/incidents";
import { type Mobility, messageOf, readableState, shortName, timeOf, type Role } from "../lib/mobility";
import { priorityNames } from "./Investigation";
import { cityApi, type Ambulance } from "../lib/city";

function aspect(v?: string) {
  return v === "G" ? "green" : v === "Y" ? "yellow" : v === "R" ? "red" : v === "RF" ? "flashing red" : "—";
}

export function Timeline({ m }: { m: Mobility }) {
  const { events, focus, run } = m;
  const [all, setAll] = useState(false);
  const recent = all ? events : events.slice(-4);
  return (
    <div className="timeline">
      <div className="row">
        <h3>Event history</h3>
        {events.length > 4 && (
          <button className="link" onClick={() => setAll(!all)}>
            {all ? "Recent" : "View all (" + events.length + ")"}
          </button>
        )}
      </div>
      {!recent.length && <p className="sub">No changes recorded for this selection yet.</p>}
      <ol>
        {recent.map((e) => (
          <li key={e.id}>
            <time>{timeOf(e.t_s)}</time>
            <span>
              {e.detail}
              {e.actor && <small> · {e.actor}</small>}
              {all && (
                <small className="evidence-ref">
                  {[
                    e.id,
                    e.ambulance_id,
                    e.request_id,
                    e.verdict,
                    e.clear_verdict,
                    e.reason,
                    e.controller_ms != null ? e.controller_ms + " ms" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              )}
            </span>
          </li>
        ))}
      </ol>
      {all && (
        <p className="fine">
          {focus?.name} · {run}
        </p>
      )}
    </div>
  );
}
export function EventSummary({
  m,
  ask,
  inspect,
  systems,
}: {
  m: Mobility;
  ask: (text: string) => void;
  inspect: () => void;
  systems: () => void;
}) {
  const { focus, trip, replay } = m;
  const req = trip?.requests.filter((t) => t.junction === focus?.id).at(-1);
  const priority = focus?.priority === "EW" || focus?.priority === "NS";
  const active = trip && trip.target === focus?.id;
  const arrived = active && trip.status === "arrived";
  const unavailable = !!focus?.lost || focus?.state === "LOST" || (!m.replay && m.link !== "open");
  const description = () => {
    if (arrived) {
      const clearance =
        req?.clear_verdict === "ACCEPTED"
          ? "The controller confirmed the end of priority."
          : req
            ? "Check the history for confirmation that priority ended."
            : "No priority request is recorded at this crossing for this trip.";
      return (
        "The ambulance reached its destination" +
        (trip.arrived_s != null ? " at " + timeOf(trip.arrived_s) : "") +
        ". " +
        clearance
      );
    }
    if (active && trip.status.startsWith("failed"))
      return "The trip ended without a confirmed arrival. Check the incident history.";
    if (active && trip.routing === "No route found")
      return "No open route was found. Review the closures affecting this trip.";
    if (active && trip.blocked?.length)
      return "The route is blocked. Check incident details for alternatives that need review.";
    if (!focus?.state) return "No signal reading available at this crossing.";
    if (active && req?.state === "cleared")
      return "Priority for this trip has ended. Check the history for the clearance response.";
    if (priority) {
      const direction = focus.priority === "EW" ? "east–west" : "north–south";
      return "The controller is giving " + direction + " traffic priority at this crossing.";
    }
    if (active) return "The ambulance is on its way. Check the history for the controller’s decision.";
    const queue = replay
      ? "This recording has no queue measurements."
      : focus.queue == null
        ? "No queue measurement available."
        : focus.queue === 1
          ? "One vehicle is waiting."
          : focus.queue + " vehicles are waiting.";
    return "The signal shows " + readableState(focus.state).toLowerCase() + ". " + queue;
  };
  return (
    <aside className="paper summary">
      <div className="eyebrow">
        <span className="dot" />
        {active ? "Emergency response" : "Selected intersection"}
      </div>
      <div className="row title-row">
        <h2>{arrived ? "Ambulance arrived" : active ? "Ambulance priority" : shortName(focus?.name ?? "Taza")}</h2>
        <div className={active ? "accent-icon red" : "accent-icon"}>{active ? <AmbulanceIcon /> : <MapPin />}</div>
      </div>
      {active && (
        <div className="line sub">
          <MapPin size={15} />
          {shortName(focus?.name ?? "")}
        </div>
      )}
      {unavailable ? (
        <p className="warning">Connection lost. Last reading shown.</p>
      ) : (
        <p className="body-copy">{description()}</p>
      )}
      <div className="signal-line">
        <span className="lamp" data-aspect={!unavailable ? focus?.ns : ""}>
          N–S {aspect(unavailable ? undefined : focus?.ns)}
        </span>
        <span className="lamp" data-aspect={!unavailable ? focus?.ew : ""}>
          E–W {aspect(unavailable ? undefined : focus?.ew)}
        </span>
        <button className="link" onClick={systems}>
          Controller <ChevronRight size={14} />
        </button>
      </div>
      <Timeline m={m} />
      <div className="prompt-card">
        <strong className="line">
          <Sparkles size={17} /> Investigate with AI
        </strong>
        {active && replay && req?.verdict === "ACCEPTED" && (
          <p>East–west traffic already had green when the request arrived. Compare both runs to test the effect.</p>
        )}
        <button
          onClick={() =>
            ask(
              active
                ? "What happened during this ambulance trip? Is there enough evidence to say priority saved time?"
                : "What can we learn about " + focus?.name + " from this run?",
            )
          }
        >
          {active ? "Did priority save time?" : "What changed at this crossing?"}
          <ArrowRight size={16} />
        </button>
      </div>
      <button className="action full" onClick={inspect}>
        <FileClock />
        View incident details
      </button>
    </aside>
  );
}

export function Parking({
  m,
  selection,
  select,
  ask,
}: {
  m: Mobility;
  selection: string;
  select: (id: string) => void;
  ask: (q: string) => void;
}) {
  const lots = (m.network?.parking ?? []).map((a) => {
    const data = m.frame?.parking?.areas?.find((x) => x.id === a.id);
    const known = data && [data.capacity, data.occupied, data.heading].every((n) => Number.isFinite(n) && n >= 0);
    const available = known && m.link === "open" && m.snap?.status === "running";
    return { ...a, data, free: available ? Math.max(0, data.capacity - data.occupied - data.heading) : null };
  });
  const lot = lots.find((a) => a.id === selection) ?? lots[0];
  const alt =
    lot &&
    lots
      .filter((a) => a.free && a.id !== lot.id)
      .sort((a, b) => Math.hypot(a.x - lot.x, a.y - lot.y) - Math.hypot(b.x - lot.x, b.y - lot.y))[0];
  return (
    <aside className="paper summary">
      <div className="eyebrow">
        <ParkingCircle size={17} /> Parking guidance
      </div>
      <h2>{lot?.name || "Parking in Taza"}</h2>
      <select aria-label="Parking area" value={lot?.id ?? ""} onChange={(e) => select(e.target.value)}>
        {lots.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name || a.id}
          </option>
        ))}
      </select>
      {lot && (
        <p className="sub">
          {Number.isFinite(lot.capacity)
            ? lot.capacity + " spaces · " + (lot.capacity_source === "osm" ? "Mapped" : "Assumed") + " capacity"
            : "Capacity unknown"}
        </p>
      )}
      {lot?.data && lot.free !== null ? (
        <>
          <div className="stat-line">
            <strong>{lot.free}</strong>
            <span>available after incoming trips</span>
          </div>
          <p className="sub">
            {lot.data.occupied} occupied · {lot.data.heading} drivers on the way
          </p>
          {!lot.free &&
            (alt ? (
              <button className="action" onClick={() => select(alt.id)}>
                Nearby space · {alt.name || alt.id} · Check route <ChevronRight />
              </button>
            ) : (
              <p>No alternative with known space.</p>
            ))}
        </>
      ) : (
        <p className="notice">
          Occupancy is unavailable in this {m.replay ? "recording" : "frame"}.{" "}
          {m.replay && "Start a simulation to see incoming trips."}
        </p>
      )}
      <button
        className="action full"
        disabled={lot?.free == null}
        onClick={() => ask("Which parking areas in Taza have room after counting drivers already on their way?")}
      >
        <Sparkles />
        Analyze parking
      </button>
    </aside>
  );
}

function RouteOption({
  trip,
  p,
  canAct,
  pending,
  token,
  review,
  act,
}: {
  trip: Ambulance;
  p: Detour;
  canAct: boolean;
  pending: boolean;
  token: string;
  review?: DetourReview;
  act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="notice stack">
      <h3>
        <Route size={17} /> {p.id} · {p.status}
      </h3>
      <p>{p.reason}</p>
      {review?.recommended === p.id && <strong>Suggested under the current city goal</strong>}
      {review?.blocked[p.id]?.map((g) => (
        <p key={g}>{g}</p>
      ))}
      <p>
        Route {p.route_version} · {Math.round(p.distance_m)} m · {Math.round(p.free_flow_s)} s without delays. Actual
        waiting time is unknown.
      </p>
      {p.shared_junctions.length > 0 && <p>Shared crossings · {p.shared_junctions.join(", ")}</p>}
      <details>
        <summary>Review proposed route</summary>
        <p>{p.path.map((s) => trip.streets?.[s] || s).join(" → ")}</p>
      </details>
      {canAct && p.status === "pending" && (
        <>
          <p>Valid until {timeOf(p.expires_s)} or the turn is passed.</p>
          <label>
            Reason for decision
            <input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="line wrap">
            {(["approve", "decline"] as const).map((d) => (
              <button
                key={d}
                className={"action " + (d === "approve" ? "primary" : "")}
                disabled={
                  pending || !token || reason.trim().length < 3 || (d === "approve" && !!review?.blocked[p.id]?.length)
                }
                onClick={() => void act(() => incidentApi.decide(p, d, reason.trim(), token))}
              >
                {d === "approve" ? (
                  <>
                    <Check />
                    Approve detour
                  </>
                ) : (
                  <>
                    <X />
                    Decline
                  </>
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function Incidents({
  m,
  role,
  start,
  ask,
}: {
  m: Mobility;
  role: Role;
  start: () => void;
  ask: (q: string) => void;
}) {
  const [token, setToken] = useState("");
  const [analysis, setAnalysis] = useState<{ key: string; review: DetourReview }>();
  const [approach, setApproach] = useState<"N" | "S" | "E" | "W">("W");
  const [road, setRoad] = useState<{ trip: string; revision?: number; id: string }>();
  const [note, setNote] = useState(""),
    [pending, setPending] = useState(false);
  const { trip, trips, frame, run, replay } = m;
  const canAct =
    role === "operator" &&
    !replay &&
    m.snap?.status === "running" &&
    m.link === "open" &&
    m.snap.run.signals === "tazyn";
  const act = async (fn: () => Promise<unknown>) => {
    setPending(true);
    setNote("");
    try {
      await fn();
      setNote("Request queued. Check the event history for the outcome.");
    } catch (e) {
      setNote(messageOf(e));
    } finally {
      setPending(false);
    }
  };
  const options = trip?.remaining?.slice(1) ?? [];
  const chosen =
    road && road.trip === trip?.id && road.revision === trip.route_version && options.includes(road.id) ? road.id : "";
  const update = (id: string, status: RoadClosure["status"]) => {
    setRoad(undefined);
    void act(() => incidentApi.closure(run, id, status, token));
  };
  const ids = trip?.proposals?.filter((p) => p.status === "pending").map((p) => p.id) ?? [];
  const key = JSON.stringify([run, trip?.id, trip?.route_version, ids]);
  const review = analysis?.key === key ? analysis.review : undefined;
  const compare = async () => {
    if (!trip || trip.route_version === undefined) return;
    setPending(true);
    setNote("");
    setAnalysis(undefined);
    try {
      setAnalysis({ key, review: await incidentApi.review(run, trip.id, trip.route_version, token) });
    } catch (e) {
      setNote(messageOf(e));
    } finally {
      setPending(false);
    }
  };
  const active = trips.filter((t) => ["driving", "dispatched"].includes(t.status));
  return (
    <aside className="paper summary response">
      <div className="row">
        <div className="eyebrow">
          <AmbulanceIcon size={17} /> Response
        </div>
        <span className="tag">{replay ? "Recorded" : active.length + " active"}</span>
      </div>
      <h2>Emergency trips</h2>
      {replay ? (
        <div className="notice">
          <p>Review a recorded trip, or start a new simulation to dispatch ambulances and test closures.</p>
          <button className="link" onClick={start}>
            Start simulation <ArrowRight size={15} />
          </button>
        </div>
      ) : canAct ? (
        <div className="stack fields">
          <label>
            Send to
            <select value={m.junction} onChange={(e) => m.setJunction(e.target.value)}>
              {m.junctions.map((j) => (
                <option key={j.id} value={j.id}>
                  {shortName(j.name)}
                </option>
              ))}
            </select>
          </label>
          <div className="line">
            <select
              aria-label="Approach from"
              value={approach}
              onChange={(e) => setApproach(e.target.value as typeof approach)}
            >
              <option value="W">From west</option>
              <option value="E">From east</option>
              <option value="N">From north</option>
              <option value="S">From south</option>
            </select>
            <button
              className="action primary"
              disabled={pending || active.length >= 3}
              onClick={() => void act(() => incidentApi.dispatch(m.junction, approach))}
            >
              Dispatch
            </button>
          </div>
        </div>
      ) : (
        <p className="fine">Dispatch requires the traffic operator view and a running TAZYN simulation.</p>
      )}
      {trips.length > 0 && (
        <label>
          Selected trip
          <select
            value={trip?.id ?? ""}
            onChange={(e) => {
              const t = trips.find((t) => t.id === e.target.value);
              if (t) {
                m.selectTrip(t);
                setRoad(undefined);
                setAnalysis(undefined);
              }
            }}
          >
            {!trip && <option value="">Choose a trip</option>}
            {trips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id} · {t.status}
              </option>
            ))}
          </select>
        </label>
      )}
      {canAct && (
        <label>
          Operator access token
          <input
            type="password"
            value={token}
            autoComplete="off"
            placeholder="Required for closures and detours"
            onChange={(e) => {
              setToken(e.target.value);
              setAnalysis(undefined);
            }}
          />
        </label>
      )}
      {trip && (
        <>
          <div>
            <h3>{shortName(m.junctions.find((j) => j.id === trip.target)?.name ?? trip.target)}</h3>
            <p className="fine">
              {trip.incident_id ?? trip.id} · {trip.approach} approach · {trip.routing ?? trip.status}
            </p>
            {trip.requests.map((r) => (
              <p key={r.id} className="fine">
                {r.id} · {r.verdict}
                {r.clear_verdict ? " · Clear " + r.clear_verdict : ""}
              </p>
            ))}
            {trip.shared_junctions?.length ? (
              <p className="warning">Shared crossings · {trip.shared_junctions.join(", ")}</p>
            ) : null}
          </div>
          {canAct && (
            <div className="stack fields">
              {trip.route && (
                <details>
                  <summary>Current route · revision {trip.route_version}</summary>
                  <p>{trip.route.map((id) => trip.streets?.[id] || id).join(" → ")}</p>
                </details>
              )}
              {options.length > 0 && (
                <>
                  <label>
                    Road ahead
                    <select
                      value={chosen}
                      onChange={(e) => setRoad({ id: e.target.value, trip: trip.id, revision: trip.route_version })}
                    >
                      <option value="">Choose a road segment</option>
                      {options.map((id, i) => (
                        <option key={id + "-" + i} value={id}>
                          {i + 1}. {trip.streets?.[id] || "Unnamed road"} · {id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="line">
                    <button
                      className="action"
                      disabled={!chosen || !token || pending}
                      onClick={() => update(chosen, "reported")}
                    >
                      Report
                    </button>
                    <button
                      className="action danger"
                      disabled={!chosen || !token || pending}
                      onClick={() => update(chosen, "closed")}
                    >
                      Confirm closure
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {trip.blocked?.length ? (
            <p className="warning">
              <CircleAlert size={15} /> Route blocked · {trip.blocked.map((id) => trip.streets?.[id] || id).join(", ")}
            </p>
          ) : null}
          {canAct && ids.length > 0 && (
            <button className="action" disabled={pending || !token} onClick={() => void compare()}>
              Compare detours
            </button>
          )}
          {review && (
            <div className="notice">
              <strong>
                {review.recommended ? "Suggested · " + review.recommended : "No clear winner"} · {timeOf(review.t_s)}
              </strong>
              <p>{priorityNames[review.primary]}</p>
              <p>{review.reason}</p>
              {[...review.gaps, ...review.tradeoffs, review.next_test].map((g, i) => g && <p key={i}>{g}</p>)}
            </div>
          )}
          {trip.proposals?.map((p) => (
            <RouteOption
              key={trip.id + "-" + p.id + "-" + p.route_version}
              {...{ trip, p, canAct, pending, token, review, act }}
            />
          ))}
        </>
      )}
      {frame?.closures
        ?.filter((c) => c.status !== "open")
        .map((c) => (
          <div className="row" key={c.edge}>
            <span>
              {c.street || c.edge} · {c.status}
            </span>
            {canAct && (
              <button className="action" disabled={!token || pending} onClick={() => update(c.edge, "open")}>
                Reopen
              </button>
            )}
          </div>
        ))}
      {note && (
        <p className="fine" role="status">
          {note}
        </p>
      )}
      <button
        className="action"
        onClick={() => ask("Explain the emergency requests, any competing routes and what needs review.")}
      >
        <Sparkles />
        Investigate incident
      </button>
      <Timeline m={m} />
    </aside>
  );
}

export function Controllers({ m, select, role }: { m: Mobility; select: (id: string) => void; role: Role }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const paused = m.junctions.some((j) => j.advice === "paused");
  const canTest =
    !m.replay &&
    m.link === "open" &&
    m.snap?.status === "running" &&
    m.snap.run.signals === "tazyn" &&
    role === "engineer";
  return (
    <section className="paper controllers">
      <div className="row wrap">
        <div>
          <h2>Intersections</h2>
          <p className="fine">
            {m.source} · {m.clock ?? "Waiting for telemetry"}
          </p>
        </div>
        {canTest && (
          <button
            className="action"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setError("");
              try {
                await cityApi.advice(paused);
              } catch (e) {
                setError(messageOf(e));
              } finally {
                setPending(false);
              }
            }}
          >
            {paused ? "Resume" : "Pause"} optimizer advice
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Crossing</th>
              <th>Mode</th>
              <th>Signal</th>
              <th>Queue</th>
              <th>Rule / display violations</th>
              <th>Fallbacks</th>
            </tr>
          </thead>
          <tbody>
            {m.junctions.map((j, i) => (
              <tr key={j.id}>
                <td>
                  <button className="link" onClick={() => select(j.id)}>
                    <span className="number">{i + 1}</span>
                    {shortName(j.name)}
                  </button>
                </td>
                <td>{j.lost ? "Link lost" : (j.mode?.toLowerCase() ?? "—")}</td>
                <td>{j.lost ? "Unavailable" : readableState(j.state)}</td>
                <td>{j.queue ?? "—"}</td>
                <td>
                  {j.controllerViolations ?? "—"} / {j.displayViolations ?? "—"}
                </td>
                <td>{j.fallbacks ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="fine">Counts are snapshots. A dash means the run has no reading for this measure.</p>
    </section>
  );
}

export function AdvisoryBoard() {
  const [items, setItems] = useState<Awaited<ReturnType<typeof cityApi.advisories>>>([]);
  useEffect(() => {
    let active = true;
    const refresh = () =>
      void cityApi
        .advisories()
        .then((b) => {
          if (active) setItems(b);
        })
        .catch(() => undefined);
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  if (!items.length) return null;
  return (
    <section className="paper inset">
      <h2>Advisory board</h2>
      {items.map((a) => (
        <details key={a.id}>
          <summary>
            <Clock3 size={15} /> {a.title}
          </summary>
          <p>{a.detail}</p>
          <p className="fine">
            {a.author} · {a.clock}
          </p>
        </details>
      ))}
    </section>
  );
}
