import { useMemo, useState } from "react";
import { Ambulance as AmbulanceIcon, ChevronDown, LocateFixed, MapPin, Navigation, Pause, Play } from "lucide-react";
import { VEHICLE_KINDS } from "../lib/cars";
import { cityApi, type CityFrame, type CityNetwork, type CityPoint, type CitySignal, type useCity } from "../lib/city";
import { messageOf, shortName, timeOf } from "../lib/mobility";
import { LANE_BUCKETS, totalLanes } from "../lib/roads";
import { SIGN_LABEL, type Sign } from "../lib/signs";
import "./trafficDetails.css";

interface Props {
  stream: ReturnType<typeof useCity>;
  net: CityNetwork;
  signCounts: Record<string, number>;
  flyTo: (id: string) => void;
  locate: (x: number, y: number, scale?: number, name?: string) => void;
}

type Frame = CityFrame | null;
type Locate = Props["locate"];
const sections = ["Traffic", "Signals", "Parking", "Sources"] as const;

function Trend({ history, metric }: { history: CityPoint[]; metric: "onNetwork" | "speed" }) {
  const start = history[0]!.t;
  const end = history[history.length - 1]!.t;
  const max = Math.max(...history.map((p) => p[metric]));
  const path = history
    .map(
      (point, i) =>
        (i ? "L" : "M") +
        ((144 * (point.t - start)) / (end - start)).toFixed(1) +
        " " +
        (46 - (42 * point[metric]) / Math.max(max, 1)).toFixed(1),
    )
    .join(" ");
  const label = metric === "speed" ? "Avg. speed" : "On the road";
  const unit = metric === "speed" ? " km/h" : "";
  return (
    <figure className="td-chart" data-metric={metric}>
      <figcaption>{label}</figcaption>
      <strong>
        {history[history.length - 1]![metric]}
        <small>{unit}</small>
      </strong>
      <svg role="img" viewBox="0 0 144 48" aria-label={label + " trend, peak " + max + unit}>
        <path d={path + "V48 H0 Z"} fill="currentColor" opacity={0.1} />
        <path d={path} stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
      </svg>
      <small>
        Peak {max}
        {unit}
      </small>
    </figure>
  );
}

function Traffic({ frame, history, locate }: { frame: CityFrame; history: CityPoint[]; locate: Locate }) {
  const stats = frame.stats;
  const first = history[0];
  const latest = history.at(-1);
  return (
    <>
      <section>
        <h3>Across Taza</h3>
        {first && latest && first.t < latest.t ? (
          <>
            <div className="td-charts">
              <Trend history={history} metric="onNetwork" />
              <Trend history={history} metric="speed" />
            </div>
            <small>
              Simulated time from {timeOf(first.t)} to {timeOf(latest.t)}
            </small>
          </>
        ) : (
          <p>
            {stats.on_network} vehicles · {stats.mean_speed_kmh} km/h average
          </p>
        )}
        <dl className="td-pairs">
          <dt>Stopped or queuing</dt>
          <dd>{stats.stopped}</dd>
          <dt>Completed trips</dt>
          <dd>{stats.arrived}</dd>
          <dt>Removed after 5 min stuck</dt>
          <dd>{stats.teleports}</dd>
          <dt>Assumed hourly demand</dt>
          <dd>{stats.demand_this_hour.toLocaleString()} veh/h</dd>
        </dl>
      </section>
      <section>
        <h3>Busiest streets</h3>
        <small>Ranked by number of stopped vehicles. Select a street to see it on the map.</small>
        {frame.hotspots.length === 0 && <p>No street counts yet.</p>}
        {frame.hotspots.slice(0, 5).map((h) => (
          <button key={h.street} className="td-location" onClick={() => locate(h.x, h.y, 3.8, h.street)}>
            <MapPin size={16} />
            <span>
              <b dir="auto">{shortName(h.street)}</b>
              <small>
                {h.stopped} stopped · {h.mean_speed_kmh} km/h
              </small>
            </span>
            <strong>
              {h.vehicles} {h.vehicles === 1 ? "vehicle" : "vehicles"}
            </strong>
            <Navigation size={14} />
          </button>
        ))}
      </section>
      <section>
        <h3>Vehicle mix</h3>
        {stats.by_type ? (
          <ul className="td-list">
            {Object.entries(VEHICLE_KINDS).map(([id, spec]) => {
              const count = stats.by_type?.[id] ?? 0;
              return (
                <li key={id}>
                  <span>{id === "a" ? "Ambulance" : spec.label}</span>
                  <span className="td-bar">
                    <i style={{ width: Math.min(100, (100 * count) / Math.max(1, stats.on_network)) + "%" }} />
                  </span>
                  <b>{count}</b>
                </li>
              );
            })}
          </ul>
        ) : (
          <p>Vehicle types are unavailable.</p>
        )}
        <small>The fleet mix and taxi colours are illustrative.</small>
      </section>
    </>
  );
}

function Parking({ net, frame, locate }: { net: CityNetwork; frame: Frame; locate: Locate }) {
  const parking = frame?.parking;
  return (
    <section>
      <h3>Parking areas</h3>
      {parking && (
        <p>
          {parking.parked} parked · {parking.heading} on the way
        </p>
      )}
      <small>Choose a lot to find it on the map. Incoming drivers reserve a space.</small>
      {!net.parking.length && <p>No parking areas mapped.</p>}
      {net.parking.map((lot) => {
        const row = parking?.areas.find((a) => a.id === lot.id);
        const known = row && [row.occupied, row.heading, row.capacity].every((n) => Number.isFinite(n) && n >= 0);
        const available = known ? Math.max(0, row.capacity - row.occupied - row.heading) : null;
        return (
          <button key={lot.id} className="td-location" onClick={() => locate(lot.x, lot.y)}>
            <span className="td-parking">P</span>
            <span>
              <b dir="auto">{lot.name || lot.id}</b>
              {known ? (
                <>
                  <small>
                    {row.occupied} of {row.capacity} occupied · {row.heading} incoming
                  </small>
                  <span className="td-bar" aria-hidden="true">
                    <i style={{ width: Math.min(100, (100 * row.occupied) / Math.max(1, row.capacity)) + "%" }} />
                    <i
                      className="td-heading"
                      style={{ width: (100 * row.heading) / Math.max(1, row.capacity) + "%" }}
                    />
                  </span>
                </>
              ) : (
                <small>Availability unknown</small>
              )}
              <small>
                {lot.capacity_source === "osm" ? "Mapped" : "Assumed"} capacity
                {!known && Number.isFinite(lot.capacity) ? " · " + lot.capacity : ""}
              </small>
            </span>
            {available !== null && (
              <strong className={available === 0 ? "td-full" : ""}>{available ? available + " free" : "Full"}</strong>
            )}
          </button>
        );
      })}
      {parking && (
        <dl className="td-pairs">
          <dt>Parking assignments</dt>
          <dd>{parking.assigned_total}</dd>
          <dt>Redirected from a full lot</dt>
          <dd>{parking.redirected_total}</dd>
          <dt>No space nearby</dt>
          <dd>{parking.no_space_total}</dd>
        </dl>
      )}
    </section>
  );
}

const aspects: Record<string, string> = { G: "green", Y: "yellow", R: "red", RF: "flashing red", F: "flashing red" };
function Aspect({ direction, code }: { direction: string; code: string }) {
  return (
    <span className="td-aspect" data-code={code}>
      {direction} {aspects[code] ?? "unknown"}
    </span>
  );
}

function SignalReadings({ signal }: { signal?: CitySignal }) {
  const c = signal?.controller;
  if (!c) return <p>{signal?.controlled_by === "sumo" ? "SUMO signal program" : "Waiting for controller data."}</p>;
  const d = c.last_decision;
  const monitor = c.monitor;
  const platform =
    c.platform === "qnx"
      ? "QNX target reported by gateway, unverified"
      : c.platform === "host"
        ? "Host build"
        : c.platform;
  return (
    <>
      <p>TAZYN · {platform}</p>
      {c.lost ? (
        <p className="td-warn" role="status">
          Controller link lost. All red displayed. {c.lost} {c.link?.can_reconnect && "Reconnecting…"}
        </p>
      ) : c.link?.resyncing ? (
        <p className="td-warn">Reconnected. Waiting for clearance with all red displayed.</p>
      ) : (
        <>
          <div className="td-aspects">
            <Aspect direction="N–S" code={c.ns} />
            <Aspect direction="E–W" code={c.ew} />
          </div>
          <p>
            {c.mode.toLowerCase().replaceAll("_", " ")} · {signal?.queue ?? "—"} stopped
          </p>
          {c.preempt && c.preempt !== "none" && (
            <p className="td-warn">
              Emergency priority for {c.preempt === "NS" ? "north–south" : "east–west"} traffic.
            </p>
          )}
          <p>
            Planned green · N–S {Math.round(c.plan_ns_ms / 1000)} s · E–W {Math.round(c.plan_ew_ms / 1000)} s
          </p>
        </>
      )}
      {c.advice === "paused" && (
        <p className="td-warn">Advice paused. The controller switches to fixed timing if advice stays unavailable.</p>
      )}
      {(c.link?.losses ?? 0) > 0 && (
        <p>
          Link losses {c.link?.losses} · Reconnections {c.link?.reconnects} · Cuts to red {monitor.failsafe_cuts ?? 0}
        </p>
      )}
      <small>
        Suggestions · {c.recommendations.accepted} accepted · {c.recommendations.rejected} rejected ·{" "}
        {c.recommendations.withheld} withheld
      </small>
      {d && (
        <small>
          Latest decision · {d.verdict.toLowerCase()} {d.verdict !== "ACCEPTED" && "(" + d.code + ")"}
        </small>
      )}
      <small>
        Checks · Controller {monitor.checks} · Display {monitor.display_checks}
      </small>
      <p className={monitor.violations ? "td-warn" : "td-check"}>{monitor.violations} monitor violations</p>
      {monitor.last_violation && (
        <p role="alert" className="td-warn">
          {monitor.last_violation.invariant} · {monitor.last_violation.detail}
        </p>
      )}
    </>
  );
}

function Signals({
  net,
  frame,
  flyTo,
  live,
}: {
  net: CityNetwork;
  frame: Frame;
  flyTo: Props["flyTo"];
  live: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const tazyn = frame?.signals.some((s) => s.controlled_by === "tazyn");
  const paused = frame?.signals.some((s) => s.controller?.advice === "paused") ?? false;
  const active = frame?.ambulances?.filter((a) => a.status === "driving" || a.status === "dispatched").length ?? 0;
  async function request(action: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      await action();
      setNote("Request queued. Check the next reading for confirmation.");
      after?.();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h3>Signal control</h3>
      {frame && !tazyn && frame.signals.length > 0 && (
        <small>SUMO controls the lights during this comparison run.</small>
      )}
      {tazyn && (
        <small>
          TAZYN controllers decide the lights. The optimizer recommends timings. An independent monitor checks each
          step.
        </small>
      )}
      {live && tazyn && (
        <div className="td-actions">
          <button aria-pressed={paused} disabled={busy} onClick={() => void request(() => cityApi.advice(paused))}>
            {paused ? <Play size={15} /> : <Pause size={15} />}
            {paused ? "Resume advice" : "Pause advice"}
          </button>
          {active > 0 && <span>{active} of 3 ambulances active</span>}
        </div>
      )}
      {error && (
        <p className="td-warn" role="alert">
          {error}
        </p>
      )}
      {note && <small role="status">{note}</small>}
      {net.smart_junctions.map((j) => {
        const sig = frame?.signals.find((s) => s.id === j.id);
        const lost = sig?.controller?.lost;
        const violations = sig?.controller?.monitor.violations ?? 0;
        return (
          <article key={j.id} className="td-junction">
            <button className="td-location" aria-label={"Zoom to " + j.name} onClick={() => flyTo(j.id)}>
              <LocateFixed size={16} />
              <b>{shortName(j.name)}</b>
              <Navigation size={14} />
            </button>
            {lost && (
              <p className="td-warn" role="alert">
                Controller link lost
              </p>
            )}
            {violations > 0 && (
              <p className="td-warn" role="alert">
                {violations} monitor violations
              </p>
            )}
            <details>
              <summary>
                <span className="sr-only">{j.name} </span>
                {sig ? (sig.queue ?? "—") + " stopped · Signal details" : "Signal details"}
                <ChevronDown size={16} />
              </summary>
              <SignalReadings signal={sig} />
              {frame?.ambulances
                ?.filter((a) => a.target === j.id)
                .map((a) => {
                  const req = a.requests.filter((r) => r.junction === j.id).at(-1);
                  return (
                    <small key={a.id}>
                      {a.id} · {a.status}
                      {req && " · " + req.group + " request " + req.verdict.toLowerCase() + " (" + req.state + ")"}
                      {req?.clear_verdict && " · clearance " + req.clear_verdict.toLowerCase()}
                    </small>
                  );
                })}
              {live && sig?.controlled_by === "tazyn" && (
                <div className="td-actions">
                  <button
                    disabled={busy || !!lost || active >= 3}
                    aria-label={"Send a simulated ambulance to " + j.name}
                    onClick={() =>
                      void request(
                        () => cityApi.ambulance(j.id),
                        () => flyTo(j.id),
                      )
                    }
                  >
                    <AmbulanceIcon size={16} /> Send simulated ambulance
                  </button>
                </div>
              )}
            </details>
          </article>
        );
      })}
    </section>
  );
}

function Sources({ net, frame, signCounts }: { net: CityNetwork; frame: Frame; signCounts: Props["signCounts"] }) {
  const rows = useMemo(() => {
    const buckets = LANE_BUCKETS.map((b) => ({ ...b, km: 0, mapped: 0 }));
    for (const road of net.streets) {
      const lanes = totalLanes(road);
      const group = buckets.find((b) => b.min <= lanes && b.max >= lanes);
      if (!group) continue;
      let metres = 0;
      for (let i = 2; i < road.p.length; i += 2)
        metres += Math.hypot(road.p[i]! - road.p[i - 2]!, road.p[i + 1]! - road.p[i - 1]!);
      group.km += metres / 1000;
      if (road.ls) group.mapped += metres / 1000;
    }
    return buckets;
  }, [net]);
  const length = rows.reduce((n, b) => n + b.km, 0);
  const mapped = rows.reduce((n, b) => n + b.mapped, 0);
  const signs = Object.entries(signCounts).filter(([k]) => !k.startsWith("signal"));
  return (
    <>
      <section>
        <h3>What the map shows</h3>
        <dl className="td-source">
          {Object.entries(
            frame?.provenance ?? {
              map: net.attribution,
              traffic: "Simulated journeys with assumed demand",
              equipment: "No physical equipment connected",
            },
          ).map(([k, value]) => (
            <div key={k}>
              <dt>{k.replaceAll("_", " ")}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section>
        <h3>Road network</h3>
        <p>
          {length.toFixed(0)} km of streets
          {length > 0 && " · " + Math.round((100 * mapped) / length) + "% with mapped lane counts"}
        </p>
        <ul className="td-list">
          {rows.map((b) => (
            <li key={b.label}>
              <span>{b.label.split(" (")[0]}</span>
              <b>{b.km.toFixed(1)} km</b>
              <small>{b.km ? Math.round((100 * b.mapped) / b.km) + "% mapped" : "—"}</small>
            </li>
          ))}
        </ul>
        <small>
          Missing lane counts use typical values for each street type. Estimated capacity assumes{" "}
          {net.lane_capacity_vph} vehicles per hour per lane.
        </small>
      </section>
      <section>
        <h3>Population</h3>
        <p>
          {net.population.total.toLocaleString()} residents · {net.population.source}
        </p>
        <small>The population layer distributes residents by the length of residential streets.</small>
      </section>
      <section>
        <h3>Road signs</h3>
        {!signs.length && <small>Sign counts unavailable.</small>}
        <ul className="td-list">
          {signs.map(([key, n]) => {
            const [kind, source] = key.split(":");
            return (
              <li key={key}>
                <span>{SIGN_LABEL[kind as Sign["k"]] ?? kind}</span>
                <b>{n}</b>
                <small>{source}</small>
              </li>
            );
          })}
        </ul>
        <small>
          Suggested signs are generated for engineering review. Turn on signs and zoom to street level to inspect them.
        </small>
      </section>
    </>
  );
}

export function TrafficDetails({ stream, net, signCounts, flyTo, locate }: Props) {
  const [section, setSection] = useState<(typeof sections)[number]>("Traffic");
  const { snap, link, history } = stream;
  const current = link === "open" && (snap?.status === "running" || snap?.status === "finished");
  const frame = current ? snap.frame : null;
  const status =
    link !== "open"
      ? "Reconnecting. Traffic readings are unavailable."
      : snap?.status === "error"
        ? "The simulation stopped after an error."
        : snap?.status === "preparing"
          ? "Preparing trips…"
          : snap?.status === "running"
            ? "Waiting for the first traffic readings…"
            : "Start the simulation to see traffic and signal readings.";
  return (
    <div className="traffic-details">
      <div className="td-sections" role="group" aria-label="Map details">
        {sections.map((name) => (
          <button key={name} aria-pressed={name === section} onClick={() => setSection(name)}>
            {name}
          </button>
        ))}
      </div>
      <p className="td-context">
        {frame
          ? (snap?.status === "finished" ? "Simulation complete" : "Simulated traffic") + " · " + frame.clock
          : status}
      </p>
      {section === "Traffic" && frame && <Traffic history={history} frame={frame} locate={locate} />}
      {section === "Traffic" && !frame && (
        <section>
          <h3>Explore Taza</h3>
          <p>Select a crossing under Signals or a parking area under Parking to find it on the map.</p>
        </section>
      )}
      {section === "Signals" && (
        <Signals
          key={snap?.run_id}
          net={net}
          frame={frame}
          flyTo={flyTo}
          live={!!frame && snap?.status === "running"}
        />
      )}
      {section === "Parking" && <Parking net={net} frame={frame} locate={locate} />}
      {section === "Sources" && <Sources net={net} frame={frame} signCounts={signCounts} />}
    </div>
  );
}
