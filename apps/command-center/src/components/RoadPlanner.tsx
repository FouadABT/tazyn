import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, ChevronDown, Crosshair, FlaskConical, MapPinned, Route, TriangleAlert } from "lucide-react";
import type { CityFrame, CityNetwork } from "../lib/city";
import { shortName } from "../lib/mobility";
import { mapLabel } from "../lib/mapCamera";
import {
  compass,
  gradeFlag,
  loadRoads,
  potential,
  rank,
  reason,
  trafficAdvice,
  type Idea,
  type RoadSet,
} from "../lib/roadStudy";
import "./roadPlanner.css";
import { RoadExperiment } from "./RoadExperiment";

type Props = {
  net: CityNetwork;
  frame?: CityFrame;
  initial: string;
  preview: (value?: Idea) => void;
  locate: (value: Idea) => void;
  review: (id: string) => void;
  compare: () => void;
};

function TrafficPlan({ frame, idea, compare, review }: Pick<Props, "frame" | "compare" | "review"> & { idea: Idea }) {
  const stats = frame && trafficAdvice(frame, idea.junctionId);
  return (
    <div className="rp-live">
      <div className="ob-eyebrow">Improve traffic now</div>
      {stats && frame ? (
        <>
          <strong>
            {stats.queue} waiting · {frame.clock}
          </strong>
          {stats.focus && (
            <p>
              {stats.focus.count} approaching from the {stats.focus.side}.
            </p>
          )}
          {stats.mean !== null && <p>Last minute averaged {stats.mean.toFixed(1)} waiting.</p>}
          {stats.model && <p>Local model estimates {stats.model.prediction} waiting 30 s after the last sample.</p>}
          <p>{stats.advice}</p>
          {stats.history && <small>Review the signal alerts for this run before drawing conclusions.</small>}
          <button className="ob-back" onClick={() => review(idea.junctionId)}>
            Review this junction <ArrowRight />
          </button>
        </>
      ) : (
        <p>Live queues unavailable. The road study uses a separate simulated morning.</p>
      )}
      <button className="ob-secondary" onClick={compare}>
        <FlaskConical /> Compare signal timing
      </button>
    </div>
  );
}

const meters = (n: number) => Math.round(n).toLocaleString() + " m";

function Study({ idea, total, locate }: { idea: Idea; total: number; locate: Props["locate"] }) {
  const [share, setShare] = useState(50);
  const example = potential(idea, share);
  const flagged = idea.buildings || idea.spans || idea.peakGrade >= gradeFlag || !idea.trips;
  return (
    <>
      <section className="rp-main" aria-label="Road suggestion">
        <div className="ob-line">
          <span className={"rp-status" + (flagged ? " flagged" : "")}>
            {flagged ? <TriangleAlert /> : <Check />}
            {reason(idea)}
          </span>
          <button className="rp-find" onClick={() => locate(idea)}>
            <Crosshair /> See in 3D
          </button>
        </div>
        <h3>{shortName(idea.name)}</h3>
        <p>Bypass for traffic arriving from the {compass[idea.approach]}.</p>
        <div className="rp-ends">
          <span>
            <b>A</b>
            {mapLabel(idea.from) || "Unnamed street"}
          </span>
          <span>
            <b>B</b>
            {mapLabel(idea.to) || "Unnamed street"}
          </span>
        </div>
        <div className="rp-path">
          <i />
          Existing route<strong>{meters(idea.distance)}</strong>
        </div>
        <div className="rp-path new">
          <i />
          Proposed link<strong>{meters(idea.direct)}</strong>
        </div>
        <p>
          <strong>{meters(idea.distance - idea.direct)} shorter</strong> if built in a straight line.
        </p>
        <div className="rp-impact">
          <strong>
            {idea.trips} matching {idea.trips === 1 ? "trip" : "trips"}
          </strong>
          <small>
            Of {total.toLocaleString()} simulated departures, 08:00–09:00. Each match took the full blue route from A to
            B.
          </small>
        </div>
        <div className="rp-survey">
          <span>
            Peak ground slope <strong>{idea.peakGrade.toFixed(1)}%</strong>
          </span>
          <span>
            Elevation change{" "}
            <strong>
              {idea.elevationChange > 0 ? "+" : ""}
              {idea.elevationChange.toFixed(1)} m
            </strong>
          </span>
          <span>
            Buildings within 4 m <strong>{idea.buildings}</strong>
          </span>
          {!!idea.spans && (
            <span>
              Nearby bridge or tunnel spans <strong>{idea.spans}</strong>
            </span>
          )}
        </div>
        <p className={flagged ? "rp-warning" : ""}>
          {!idea.trips
            ? "No matching demand in this sample. Collect more journeys before pursuing it."
            : idea.buildings || idea.spans
              ? "The line may conflict with mapped structures. Look for another alignment before testing it."
              : idea.peakGrade >= gradeFlag
                ? "Steep terrain. Check the elevation profile and a gentler alignment."
                : "Check land access and crossings, then test the link in a separate traffic simulation."}
        </p>
      </section>
      {!!idea.trips && (
        <section className="rp-what">
          <label>
            What if {share}% switch?
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={share}
              onChange={(e) => setShare(e.currentTarget.valueAsNumber)}
              aria-label="Share of matching trips using the proposed link"
            />
          </label>
          <p aria-live="polite">
            <strong>
              {example.trips} of {idea.trips} trips
            </strong>{" "}
            would take the link, traveling <strong>{example.km.toFixed(2)} km less</strong> in total.
          </p>
          <small>Distance alone does not predict delay. Compare the modeled queues below.</small>
        </section>
      )}
      <RoadExperiment idea={idea} share={share} />
    </>
  );
}

export function RoadPlanner({ net, frame, initial, preview, locate, review, compare }: Props) {
  const [scope, setScope] = useState(initial);
  const [mode, setMode] = useState<"reach" | "distance">("reach");
  const [selected, choose] = useState(0);
  const [source, setSource] = useState<RoadSet>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    setSource(undefined);
    loadRoads(net)
      .then((data) => {
        if (active) setSource(data);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [net, attempt]);
  const rows = useMemo(() => source?.ideas.filter((x) => !scope || x.junctionId === scope) ?? [], [source, scope]);
  const list = useMemo(() => rank(rows, mode), [rows, mode]);
  const idea = list[selected] ?? list[0];
  useEffect(() => {
    preview(idea);
    return () => preview(undefined);
  }, [idea, preview]);
  return (
    <div className="ob rp">
      <div>
        <div className="ob-eyebrow">
          <Route /> Road ideas · Local analysis
        </div>
        <h2>Where could a link help?</h2>
        <p>Study only. The simulated streets stay unchanged.</p>
      </div>
      <label className="ob-input">
        Location
        <select
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            choose(0);
          }}
        >
          <option value="">All monitored junctions</option>
          {net.smart_junctions.map((j) => (
            <option key={j.id} value={j.id}>
              {shortName(j.name)}
            </option>
          ))}
        </select>
      </label>
      {error ? (
        <div role="alert">
          <p>Missing or mismatched road and terrain data. No proposals to show.</p>
          <button className="ob-secondary" onClick={() => retry((v) => v + 1)}>
            Retry study
          </button>
        </div>
      ) : !source ? (
        <p role="status">Checking nearby buildings and slopes…</p>
      ) : !idea ? (
        <p>No qualifying shorter links found in this area.</p>
      ) : (
        <>
          <div className="rp-modes" role="group" aria-label="Rank road ideas">
            <button
              aria-pressed={mode === "reach"}
              onClick={() => {
                setMode("reach");
                choose(0);
              }}
            >
              Most trips
            </button>
            <button
              aria-pressed={mode === "distance"}
              onClick={() => {
                setMode("distance");
                choose(0);
              }}
            >
              Most km saved
            </button>
          </div>
          <div className="rp-picks" role="group" aria-label="Proposed connections">
            {list.map((v, i) => (
              <button key={v.id} aria-pressed={v === idea} onClick={() => choose(i)}>
                <MapPinned /> Idea {i + 1}
              </button>
            ))}
          </div>
          <Study key={idea.id} idea={idea} total={source.tripCount} locate={locate} />
          <TrafficPlan idea={idea} frame={frame} compare={compare} review={review} />
          <details className="rp-details">
            <summary>
              <ChevronDown /> How we screened {rows.length} links
            </summary>
            <p>
              Local route search compares directed streets around each junction with a possible straight connection. The
              morning trips come from one seeded Taza simulation.
            </p>
            <p>
              First we look for matching trips and avoid mapped structures within 4 m. We flag ground slopes of{" "}
              {gradeFlag}% or more for extra review. Among similar options we rank by{" "}
              {mode === "reach" ? "matching trips" : "total distance difference if every match switches"}. We show one
              idea per approach, up to three.
            </p>
            <p>
              Terrain is estimated from a 30 m grid. The map may omit buildings, crossings and property boundaries.
              Project cost, land access and construction feasibility are unknown.
            </p>
          </details>
        </>
      )}
    </div>
  );
}
