import { useEffect, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { loadRoadDemand, runRoadExperiment, type LinkOptions, type RoadDemand } from "../lib/roadExperiment";
import type { Idea } from "../lib/roadStudy";
import "./RoadExperiment.css";

const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
function duration(seconds: number) {
  const value = Math.abs(seconds);
  if (value > 0 && value < 0.05) return "<0.1 s";
  return value < 600 ? format.format(value) + " s" : format.format(value / 60) + " min";
}

export function RoadExperiment({ idea, share }: { idea: Idea; share: number }) {
  const [demand, setDemand] = useState<RoadDemand>();
  const [error, setError] = useState(false);
  const [speedKmh, speed] = useState<LinkOptions["speedKmh"]>(30);
  const [gapSeconds, gap] = useState<LinkOptions["gapSeconds"]>(2);
  const hasTrips = idea.trips > 0;
  useEffect(() => {
    if (!hasTrips || error) return;
    let active = true;
    loadRoadDemand().then(
      (data) => { if (active) setDemand(data); },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [hasTrips, error]);

  const pair = useMemo(() => {
    if (!demand || !hasTrips) return;
    try {
      return runRoadExperiment(demand, idea, share, { speedKmh, gapSeconds });
    } catch {
      return null;
    }
  }, [demand, hasTrips, idea, share, speedKmh, gapSeconds]);
  if (!hasTrips) return null;
  if (error || pair === null) return (
    <div className="rx-test">
      <p>Cannot match the morning departures to this road. No time estimate available.</p>
      {error && <button className="ob-secondary" onClick={() => setError(false)}>Retry traffic test</button>}
    </div>
  );
  if (!pair) return <p role="status">Matching scheduled trips…</p>;
  const { baseline, withLink, change, vehicles, switched } = pair;
  const other = withLink.otherWait - baseline.otherWait;
  return (
    <section className="rx-test" aria-label="Paired road simulation">
      <div className="ob-eyebrow">Morning traffic test</div>
      <div className="rx-delta" data-result={change > 0 ? "up" : change < 0 ? "down" : "same"}>
        <strong aria-live="polite">
          {change === 0 ? "No net change" : `${duration(change)} ${change < 0 ? "less" : "more"} travel time`}
        </strong>
        <p>Across the same {format.format(vehicles)} simulated vehicles. {switched} switched to the link.</p>
      </div>
      <table>
        <thead>
          <tr><th scope="col">Corridor</th><th scope="col">Existing</th><th scope="col">With link</th></tr>
        </thead>
        <tbody>
          <tr><th scope="row">A–B average</th><td>{duration(baseline.meanAB)}</td><td>{duration(withLink.meanAB)}</td></tr>
          <tr><th scope="row">Wait at light</th><td>{duration(baseline.lightWait)}</td><td>{duration(withLink.lightWait)}</td></tr>
          <tr><th scope="row">Wait at B</th><td>{duration(baseline.mergeWait)}</td><td>{duration(withLink.mergeWait)}</td></tr>
          <tr><th scope="row">Peak queue at B</th><td>{baseline.peakMerge}</td><td>{withLink.peakMerge}</td></tr>
        </tbody>
      </table>
      <small>
        A–B average covers all {idea.trips} matching {idea.trips === 1 ? "trip" : "trips"}. Waits are totals.
        {vehicles > idea.trips && (other === 0 ? " Other traffic saw no net change." :
          ` Other traffic waited ${duration(other)} ${other > 0 ? "longer" : "less"} overall.`)}
      </small>
      <div className="rx-control" role="group" aria-label="Assumed link speed">
        <span>Link speed</span>
        {([20, 30, 40] as const).map((v) => (
          <button key={v} aria-pressed={speedKmh === v} onClick={() => speed(v)}>{v} km/h</button>
        ))}
      </div>
      <div className="rx-control" role="group" aria-label="Gap between vehicles at B">
        <span>Merge gap at B</span>
        {([2, 4] as const).map((v) => (
          <button key={v} aria-pressed={gapSeconds === v} onClick={() => gap(v)}>{v} s</button>
        ))}
      </div>
      <details className="rp-details">
        <summary><ChevronDown /> How the two runs work</summary>
        <p>Both runs use the same 08:00–09:00 simulated departures. Route lengths and speeds estimate arrivals.</p>
        <p>Matching trips can bypass a fixed light with 20 s green every 51 s. Both routes share a queue at B. A longer gap allows fewer vehicles through.</p>
        <p>One approach, one merge, one modeled morning. This excludes other junction delays, spillback, construction and driver choice. Small samples are especially uncertain.</p>
      </details>
    </section>
  );
}
