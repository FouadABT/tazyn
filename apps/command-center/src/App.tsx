import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  BarChart3,
  Bike,
  Building2,
  ChevronDown,
  CircleStop,
  Cpu,
  FlaskConical,
  Gauge,
  History,
  Layers3,
  LayoutDashboard,
  MapPin,
  Map,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  Siren,
  Sparkles,
  TrafficCone,
  UserRound,
  Wrench,
} from "lucide-react";
import { cityApi } from "./lib/city";
import { intelligence, type IntelligenceMonitor } from "./lib/intelligence";
import {
  useMobility,
  roles,
  messageOf,
  shortName,
  type Mobility,
  type Layer,
  type Page,
  type Role,
} from "./lib/mobility";
import { NetworkMap } from "./components/NetworkMap";
import { Incidents, EventSummary, Parking, Controllers, AdvisoryBoard, Timeline } from "./components/Response";
import {
  Assistant,
  type AssistantOpen,
  ComparisonPanel,
  Priorities,
  priorityNames,
  useInvestigation,
  type Investigation,
} from "./components/Investigation";
import { Technical } from "./views/Technical";
import { City } from "./views/City";
import { useTrafficCheck } from "./lib/trafficCheck";

const tabs = [
  ["city", "Live map", Map],
  ["home", "Overview", LayoutDashboard],
  ["incidents", "Incidents", Siren],
  ["compare", "Simulations", FlaskConical],
  ["systems", "Systems", Cpu],
] as const;
const pageNames: Record<Page, string> = {
  home: "City overview",
  incidents: "Incident response",
  compare: "Simulation lab",
  systems: "System health",
  policy: "City priorities",
  city: "Live map",
  devices: "Devices and cameras",
  overview: "Junction overview",
  twin: "Junction model",
  optimization: "Timing suggestions",
  safety: "Safety diagnostics",
  benchmarks: "Scenario benchmarks",
};
const rolePages: Record<Role, Page> = { operator: "city", leader: "home", planner: "compare", engineer: "systems" };
const tools = [
  ["city", "Street view", Layers3],
  ["devices", "Devices", Cpu],
  ["overview", "Junction", TrafficCone],
  ["twin", "Model", Bike],
  ["optimization", "Timing", Gauge],
  ["safety", "Diagnostics", Wrench],
  ["benchmarks", "Benchmarks", BarChart3],
] as const;
function readRole(): Role {
  const value = localStorage.getItem("tazyn.role");
  return value && Object.hasOwn(roles, value) ? (value as Role) : "operator";
}
function readPage(): Page {
  const value = location.hash.slice(1).split("?")[0] ?? "";
  return Object.hasOwn(pageNames, value) ? (value as Page) : rolePages[readRole()];
}

function Playback({ m }: { m: Mobility }) {
  const len = m.recording?.samples.length ?? 0;
  if (!m.replay)
    return (
      <div className="playback live">
        <span className="tag">{m.link === "open" ? m.snap?.status : "Reconnecting"}</span>
        <strong>{m.clock ?? "—"}</strong>
        <span>{m.frame ? m.frame.stats.on_network + " vehicles" : "Waiting for data"}</span>
        <label>
          Speed
          <select
            aria-label="City simulation speed"
            disabled={m.snap?.run.realtime || m.snap?.status !== "running"}
            value={m.snap?.speed ?? 1}
            onChange={(e) => void cityApi.speed(Number(e.target.value)).catch(() => undefined)}
          >
            {[1, 5, 10, 30, 60].map((s) => (
              <option value={s} key={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  return (
    <div className="playback">
      <button
        className="play"
        aria-label={m.playing ? "Pause replay" : "Play replay"}
        disabled={!len}
        onClick={() => {
          if (m.cursor === len - 1) m.setCursor(0);
          m.setPlaying(!m.playing);
        }}
      >
        {m.playing ? <Pause /> : <Play />}
      </button>
      <button
        className="icon-btn"
        aria-label="Restart replay"
        onClick={() => {
          m.setCursor(0);
          m.setPlaying(false);
        }}
      >
        <RotateCcw />
      </button>
      <strong>{m.clock ?? "—"}</strong>
      <input
        type="range"
        min={0}
        max={Math.max(0, len - 1)}
        value={m.cursor}
        disabled={!len}
        aria-label="Recording time"
        aria-valuetext={m.clock}
        onChange={(e) => {
          m.setPlaying(false);
          m.setCursor(Number(e.target.value));
        }}
        style={{
          background: "linear-gradient(to right, #0a796c " + (100 * m.cursor) / Math.max(1, len - 1) + "%, #dde6e3 0)",
        }}
      />
      <span>{m.recording?.samples.at(-1)?.clock ?? "—"}</span>
      <span className="replay-label">
        <History size={14} />
        Replay
      </span>
    </div>
  );
}

function Briefing({ m, ask, policy, ai }: { m: Mobility; ask: () => void; policy: () => void; ai: Investigation }) {
  const [monitor, setMonitor] = useState<IntelligenceMonitor>();
  useEffect(() => {
    if (m.replay) return;
    let alive = true;
    const update = () =>
      intelligence
        .monitor()
        .then((data) => {
          if (alive) setMonitor(data);
        })
        .catch(() => {
          if (alive) setMonitor(undefined);
        });
    void update();
    const timer = window.setInterval(update, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [m.replay, m.run]);
  const connected = !m.replay && m.link === "open" && m.snap?.status === "running";
  const forecast = connected && monitor?.forecast;
  const score = connected ? monitor?.backtest?.scores.all : undefined;
  return (
    <section className="paper summary">
      <div className="eyebrow">
        <Building2 size={16} /> City briefing
      </div>
      <h2>
        {m.replay
          ? "One ambulance in Taza"
          : m.frame
            ? m.frame.stats.stopped + " vehicles stopped"
            : "Waiting for the city"}
      </h2>
      <p className="body-copy">
        {m.replay
          ? "At RN29 and Rue Anoual, the ambulance asked for priority after the light turned green. A single trip cannot show how much time it saved."
          : (connected && monitor?.findings[0]) ||
            "Open the city map to see roads, parking and the latest controller decisions."}
      </p>
      {ai.status && (
        <div className="notice">
          <h3>{priorityNames[ai.status.policy.primary]}</h3>
          <p>
            Review the effect on nearby streets and unfinished trips before choosing a plan. A missing limit measurement
            rules out that option.
          </p>
        </div>
      )}
      {forecast && (
        <div className="notice">
          In 60 seconds the queue at {m.junctions.find((j) => j.id === forecast.junction)?.name ?? forecast.junction}{" "}
          may change from {forecast.queue_now} to {forecast.queue_in_60s} vehicles. Estimate based on{" "}
          {forecast.window_s} seconds of observations.
        </div>
      )}
      {connected && !forecast && monitor?.forecast_reason && <p className="fine">{monitor.forecast_reason}</p>}
      {score && score.samples > 0 && (
        <details>
          <summary>How accurate were the past forecasts?</summary>
          <p className="fine">
            Over {score.samples} checks at{" "}
            {m.junctions.find((j) => j.id === monitor?.backtest?.junction)?.name ?? monitor?.backtest?.junction}, the
            average error was {score.trend.mae_vehicles?.toFixed(2) ?? "unknown"} vehicles. Assuming no change gave{" "}
            {score.unchanged.mae_vehicles?.toFixed(2) ?? "unknown"}. There were {score.trend.false_alerts} false alerts
            and {score.trend.missed_growth} missed increases.
          </p>
        </details>
      )}
      <Timeline m={m} />
      <button className="action primary" onClick={ask}>
        <Sparkles />
        Ask for a briefing
      </button>
      <button className="link" onClick={policy}>
        Review city priorities <ArrowRight size={16} />
      </button>
    </section>
  );
}

export default function App() {
  const m = useMobility(),
    ai = useInvestigation();
  const session = useTrafficCheck(m);
  const [role, setRole] = useState(readRole),
    [page, setPage] = useState(readPage);
  const [assistant, setAssistant] = useState<AssistantOpen | null>(null);
  const [roadRequest, setRoadRequest] = useState<{ id: string }>();
  const [studyJunction, setStudyJunction] = useState<string>();
  const [layer, setLayer] = useState<Layer>("junctions"),
    [parking, setParking] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const previousRun = useRef(m.run);
  const running = m.snap?.status === "running" || m.snap?.status === "preparing";
  const technical = page !== "city" && tools.some((t) => t[0] === page);
  useEffect(() => {
    const sync = () => setPage(readPage());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    if (previousRun.current !== m.run) {
      setAssistant(null);
      previousRun.current = m.run;
    }
  }, [m.run]);
  const go = (next: Page) => {
    if (next !== "city") setRoadRequest(undefined);
    if (next !== page) window.history.pushState(null, "", "#" + next);
    setPage(next);
    setError("");
    window.scrollTo({ top: 0 });
  };
  const ask = (question = "") => setAssistant({ question });
  const start = async () => {
    setBusy(true);
    setError("");
    try {
      if (running || m.snap?.status === "finished" || m.snap?.status === "error") await cityApi.stop();
      else await cityApi.start(7, 2, 1, "tazyn", "queue-weighted");
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const selected = (id: string) => {
    m.setJunction(id);
    setLayer("junctions");
    go("home");
  };
  const onMap = page === "home" || page === "incidents";
  const home = page === "home" && role === "leader";
  return (
    <div className={page === "city" ? "command city-mode" : "command"}>
      <header className="topbar">
        <div className="shell head-inner">
          <button className="brand" aria-label="TAZYN home" onClick={() => go(rolePages[role])}>
            <svg viewBox="0 0 40 40" aria-hidden="true">
              <rect width="40" height="40" rx="12" fill="#087668" />
              <g fill="none" stroke="white" strokeWidth="4" strokeLinecap="round">
                <path d="M9 12h22M20 17v13M10 19h2q2 0 2 3v6M30 19h-2q-2 0-2 3v6" />
              </g>
            </svg>
            TAZYN
          </button>
          <nav aria-label="Workspace">
            {tabs.map(([key, label, Icon]) => (
              <button
                key={key}
                aria-current={page === key || (key === "systems" && technical) ? "page" : undefined}
                onClick={() => go(key)}
              >
                <Icon />
                {label}
              </button>
            ))}
          </nav>
          <div className="head-actions">
            <button
              className="ask-trigger"
              onClick={() =>
                page === "city" && session.live && m.focus
                  ? setAssistant({ junction: studyJunction ?? m.focus.id, question: "" })
                  : ask()
              }
            >
              <Sparkles />
              Ask AI
            </button>
            <label className="role-select">
              <span>
                <UserRound />
              </span>
              <b>{roles[role]}</b>
              <ChevronDown />
              <select
                aria-label="Preview staff role"
                value={role}
                onChange={(e) => {
                  const r = e.target.value as Role;
                  setRole(r);
                  localStorage.setItem("tazyn.role", r);
                  go(rolePages[r]);
                  setLayer("junctions");
                }}
              >
                {Object.entries(roles).map(([r, name]) => (
                  <option key={r} value={r}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </header>
      {page === "city" ? (
        <City
          m={m}
          roadRequest={roadRequest}
          studyFocus={setStudyJunction}
          tools={{
            role,
            session,
            ask: (junction, question) => setAssistant({ junction, question }),
            incidents: () => go("incidents"),
            compare: () => go("compare"),
          }}
        />
      ) : (
        <main className="shell main">
          <div className="headline">
            <div>
              <div className="kicker">
                <MapPin size={14} /> Taza, Morocco <span />{" "}
                {m.replay
                  ? "Recorded simulation"
                  : m.link !== "open"
                    ? "Reconnecting"
                    : m.snap?.status === "running"
                      ? "Running simulation"
                      : "Simulation · " + m.snap?.status}
              </div>
              <h1>{home ? "City briefing" : pageNames[page]}</h1>
            </div>
            <div className="line actions">
              <button className="action" onClick={() => go("policy")}>
                <Settings2 />
                Priorities
              </button>
              <button
                className={"action " + (running ? "danger" : "primary")}
                disabled={busy || m.link !== "open"}
                onClick={() => void start()}
              >
                {m.replay ? <Play /> : <CircleStop />}
                {m.replay ? "Start simulation" : running ? "Stop simulation" : "Return to replay"}
              </button>
            </div>
          </div>
          {m.link === "closed" && (
            <p className="warning" role="status">
              City stream disconnected. Readings may be out of date. Reconnecting…
            </p>
          )}
          {m.replay && m.recordError && (
            <p className="warning" role="status">
              {m.recordError}
            </p>
          )}
          {(error || m.snap?.error) && <p role="alert">{error || m.snap?.error}</p>}
          {onMap && (
            <>
              <div className={"map-layout" + (home ? " lead" : "")}>
                <section className="paper map-paper">
                  <NetworkMap
                    m={m}
                    layer={page === "incidents" ? "emergency" : layer === "emergency" ? "junctions" : layer}
                    onLayer={(l) => {
                      setLayer(l);
                      if (l === "emergency") go("incidents");
                      else if (page === "incidents") go("home");
                    }}
                    selectedParking={parking}
                    onParking={setParking}
                    onJunction={m.setJunction}
                  />
                  <Playback m={m} />
                </section>
                {page === "incidents" ? (
                  <Incidents key={m.run + role} m={m} role={role} start={() => void start()} ask={ask} />
                ) : layer === "parking" ? (
                  <Parking m={m} select={setParking} selection={parking} ask={ask} />
                ) : home ? (
                  <Briefing
                    m={m}
                    ai={ai}
                    ask={() => ask("Summarize mobility in Taza. What should city officials review first?")}
                    policy={() => go("policy")}
                  />
                ) : (
                  <EventSummary m={m} ask={ask} inspect={() => go("incidents")} systems={() => go("systems")} />
                )}
              </div>
              <div className="row wrap origin">
                <p>
                  <Activity size={15} />
                  {m.source} {m.replay ? "· E11c · 12 Dec 2026" : "· " + (m.snap?.speed ?? 1) + "×"} · Simulated traffic
                </p>
                <button className="link" onClick={() => go("city")}>
                  Live map <ArrowRight size={15} />
                </button>
              </div>
            </>
          )}
          {page === "compare" && (
            <ComparisonPanel ai={ai} m={m} ask={(q) => setAssistant({ question: q, comparison: true })} />
          )}
          {page === "policy" && <Priorities ai={ai} />}
          {(onMap || page === "systems") && <Controllers m={m} select={selected} role={role} />}
          {(technical || page === "systems") && (
            <>
              <nav className="tools paper" aria-label="Engineering tools">
                {tools.map(([key, name, Icon]) => (
                  <button key={key} aria-current={page === key ? "page" : undefined} onClick={() => go(key)}>
                    <Icon size={16} />
                    {name}
                  </button>
                ))}
              </nav>
              {technical ? (
                <Technical page={page} />
              ) : (
                <div className="paper inset">
                  <h2>{shortName(m.focus?.name ?? "Intersection")}</h2>
                  <p className="sub">
                    {m.source} · Last observation {m.clock ?? "unavailable"}
                  </p>
                  <Timeline m={m} />
                </div>
              )}
            </>
          )}
          <AdvisoryBoard />
          <footer className="row wrap">
            <span>TAZYN Command · Mobility</span>
            <span>Simulation only · No field equipment connected</span>
          </footer>
        </main>
      )}
      <Assistant
        open={assistant}
        roads={(id) => {
          setAssistant(null);
          setRoadRequest({ id });
          go("city");
        }}
        close={() => setAssistant(null)}
        m={m}
        ai={ai}
        role={role}
        results={() => {
          setAssistant(null);
          go("compare");
        }}
      />
    </div>
  );
}
