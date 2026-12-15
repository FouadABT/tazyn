import { useEffect, useState } from "react";
import { MapPin, RotateCcw } from "lucide-react";
import type { CityNetwork } from "../lib/city";
import { loadRoadDemand, runRoadExperiment, type LinkOptions } from "../lib/roadExperiment";
import { loadRoads } from "../lib/roadStudy";
import "./DemoRoads.css";

// Use the exact corridor shown in the film. Both routes use SUMO metres, north up.
const corridor = "study:34dfb5f5821a2d7d";
const speeds = [20, 30, 40] as const;
const initial = { speedKmh: 30, gapSeconds: 2, share: 50 } as const;
type Settings = LinkOptions & { share: number };

async function loadStudy() {
  const response = await fetch(import.meta.env.BASE_URL + "data/network.json");
  if (!response.ok) throw new Error("Map unavailable");
  const net: CityNetwork = await response.json();
  const [roads, demand] = await Promise.all([loadRoads(net), loadRoadDemand()]);
  const idea = roads.ideas.find((row) => row.id === corridor);
  if (!idea) throw new Error("Missing corridor");
  // Check the complete route and demand match before exposing any controls.
  runRoadExperiment(demand, idea, initial.share, initial);
  const [x, y, u, v] = idea.link;
  const cx = (x + u) / 2;
  const cy = (y + v) / 2 + 10;
  const nearby = net.streets
    .filter(({ p }) => p.some((a, i) => i % 2 === 0 && Math.abs(a - cx) < 230 && Math.abs(p[i + 1]! - cy) < 150))
    .map(({ p }) => "M" + p.join(" "))
    .join(" ");
  return { idea, demand, nearby, cx, cy };
}

type Study = Awaited<ReturnType<typeof loadStudy>>;

function RouteMap({ study }: { study: Study }) {
  const { cx, cy, nearby, idea } = study;
  const [x, y, u, v] = idea.link;
  const [jx, jy] = idea.junction;
  return (
    <div className="dr-map">
      <svg viewBox={`${cx - 145} ${-cy - 66} 290 132`} role="img" aria-label="Routes from A to B. The proposed link bypasses the bend at the traffic light.">
        <g transform="scale(1 -1)" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={nearby} stroke="#d6e1dc" strokeWidth="5" />
          <path d={nearby} stroke="#fff" strokeWidth="3.6" />
          <path d={"M" + idea.existing.join(" ")} stroke="#3265bc" strokeWidth="4" />
          <path d={"M" + idea.link.join(" ")} stroke="white" strokeWidth="6" />
          <path className="dr-dashes" d={"M" + idea.link.join(" ")} stroke="#087668" strokeWidth="3.6" strokeDasharray="6 5" />
          <circle cx={jx} cy={jy} r="4" fill="white" stroke="#3265bc" strokeWidth="2" />
        </g>
        <g textAnchor="middle" fontWeight="800">
          <text x={jx} y={-jy - 10} fontSize="7" fill="#162f45" stroke="white" strokeWidth="3" paintOrder="stroke">
            Traffic light
          </text>
          {[[x, -y], [u, -v]].map(([a, b], index) => (
            <g key={index} transform={`translate(${a} ${b})`}>
              <circle r="10" fill="#092e32" stroke="white" strokeWidth="1.5" />
              <text y="3.3" fontSize="9" fill="white">{index ? "B" : "A"}</text>
            </g>
          ))}
        </g>
      </svg>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
    </div>
  );
}

function Comparison({ study }: { study: Study }) {
  const [settings, set] = useState<Settings>(initial);
  const { idea, demand } = study;
  const { speedKmh, share, gapSeconds } = settings;
  const compare = (speed: LinkOptions["speedKmh"]) => runRoadExperiment(demand, idea, share, { speedKmh: speed, gapSeconds });
  const { switched, vehicles, change, baseline, withLink } = compare(speedKmh);
  return (
    <div className="dr-inner">
      <div className="dr-heading">
        <div>
          <div className="dr-place"><MapPin size={16} />{idea.name.replace("Avenue ", "Av. ")} · Taza</div>
          <h1>Would a shorter road save time?</h1>
        </div>
        <button type="button" onClick={() => set(initial)} className="dr-reset"><RotateCcw size={15} /> Reset</button>
      </div>
      <div className="dr-grid">
        <section className="dr-card" aria-label="Proposed route">
          <RouteMap study={study} />
          <div className="dr-legend">
            <span>Existing road <strong>{Math.round(idea.distance)} m</strong></span>
            <span>Proposed link <strong>{Math.round(idea.direct)} m</strong></span>
          </div>
          <div className="dr-text">
            <h2>{Math.round(idea.distance - idea.direct)} m shorter</h2>
            <p>The shortcut skips the traffic light. Drivers still have to merge at B. Try different speeds to see when the trip gets faster.</p>
            <details>
              <summary>How the simulation works</summary>
              <p>We ran the same simulated morning twice, from 08:00 to 09:00. Only the trips that already travel from A to B can switch routes.</p>
              <p>The model uses a fixed traffic light and one merge queue. The sketch does not establish construction feasibility. Land access, crossings and safety still need review.</p>
            </details>
          </div>
        </section>
        <section className="dr-card dr-sim" aria-label="Experiment settings and results">
          <div className="dr-change" data-more={change > 0} aria-live="polite" aria-atomic="true">
            <span>Total travel time across {vehicles} simulated vehicles</span>
            <strong>{change ? Math.abs(change).toFixed(1) + " s " + (change > 0 ? "longer" : "saved") : "No change"}</strong>
            <span>{switched} of {idea.trips} eligible trips take the shortcut at {speedKmh} km/h.</span>
          </div>
          <fieldset>
            <legend>Speed on the proposed link</legend>
            <div className="dr-options">
              {speeds.map((speed) => {
                const delta = compare(speed).change;
                return (
                  <button type="button" key={speed} aria-pressed={speed === speedKmh} onClick={() => set({ ...settings, speedKmh: speed })}>
                    {speed} km/h
                    <small>{delta > 0 ? "+" : ""}{delta.toFixed(1)} s</small>
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="dr-switch">
            <label htmlFor="dr-share">Trips that switch routes <strong>{share}%</strong></label>
            <input id="dr-share" type="range" min={0} max={100} step={5} value={share}
              onChange={(e) => set({ ...settings, share: e.currentTarget.valueAsNumber })} />
          </div>
          <div className="dr-gap" role="group" aria-label="Minimum gap at the merge">
            <span>Minimum gap at B</span>
            {([2, 4] as const).map((gap) => (
              <button type="button" key={gap} aria-pressed={gap === gapSeconds} onClick={() => set({ ...settings, gapSeconds: gap })}>{gap} s</button>
            ))}
          </div>
          <table>
            <thead><tr><th scope="col">Travel time</th><th scope="col">Existing</th><th scope="col">With link</th></tr></thead>
            <tbody>
              <tr><th scope="row">Average A to B</th><td>{baseline.meanAB.toFixed(1)} s</td><td>{withLink.meanAB.toFixed(1)} s</td></tr>
              <tr><th scope="row">Total wait at B</th><td>{baseline.mergeWait.toFixed(1)} s</td><td>{withLink.mergeWait.toFixed(1)} s</td></tr>
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

export default function DemoRoads() {
  const [study, setStudy] = useState<Study>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (error) return;
    let active = true;
    loadStudy().then(
      (data) => { if (active) setStudy(data); },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [error]);
  return (
    <div className="dr">
      {study ? <Comparison study={study} /> : error ? (
        <div role="alert" className="dr-inner">Road study unavailable. <button type="button" onClick={() => setError(false)}>Try again</button></div>
      ) : <div className="dr-inner" role="status">Loading routes and morning traffic…</div>}
    </div>
  );
}
