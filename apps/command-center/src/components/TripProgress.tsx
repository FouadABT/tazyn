import { ArrowUpRight, Check, CircleAlert, Clock3, LocateFixed, Route, Timer } from "lucide-react";
import type { Ambulance } from "../lib/city";
import type { PriorityRequest } from "../lib/incidents";
import { shortName, timeOf, type Mobility } from "../lib/mobility";
import "./tripProgress.css";

type Step = { tone: "done" | "pending" | "warning"; title: string; detail: string };
const icons = { done: Check, pending: Clock3, warning: CircleAlert };

function Milestone({ tone, title, detail, at }: Step & { at?: number | null }) {
  const Icon = icons[tone];
  return (
    <li className={`tp-step tp-${tone}`}>
      <span className="tp-mark">
        <Icon size={14} strokeWidth={2.5} aria-hidden="true" />
      </span>
      <strong>{title}</strong>
      {at != null && Number.isFinite(at) && <time>{timeOf(at)}</time>}
      <span className="tp-detail">{detail}</span>
    </li>
  );
}

function priority(req?: PriorityRequest): Step {
  switch (req?.verdict) {
    case "ACCEPTED":
      return { tone: "done", title: "Priority accepted", detail: "Controller confirmed the request" };
    case "REJECTED":
      return { tone: "warning", title: "Priority rejected", detail: "Controller declined the request" };
    case "QUEUED":
      return { tone: "pending", title: "Priority queued", detail: "Awaiting a controller decision" };
    case "WAITING":
      return { tone: "pending", title: "Priority deferred", detail: "Another request took precedence" };
    case undefined:
      return { tone: "pending", title: "Signal priority", detail: "No request recorded at this junction" };
    default:
      return { tone: "warning", title: "Priority unconfirmed", detail: "No controller decision confirmed" };
  }
}

function release(req: PriorityRequest, active: boolean): Step {
  if (req.clear_verdict === "ACCEPTED")
    return { tone: "done", title: "Priority ended", detail: "Controller confirmed the release" };
  if (req.clear_verdict === "QUEUED")
    return { tone: "pending", title: "Release queued", detail: "Awaiting controller confirmation" };
  if (req.clear_verdict === "REJECTED")
    return { tone: "warning", title: "Release rejected", detail: "End of priority unconfirmed" };
  if (active && !req.clear_verdict && req.state === "requested")
    return { tone: "pending", title: "Priority release", detail: "No release recorded yet" };
  return { tone: "warning", title: "Release unconfirmed", detail: "No confirmed end of priority" };
}

function duration(start?: number | null, end?: number | null, complete = false) {
  // Live frames round the simulation clock down to whole seconds. Arrival times retain fractions.
  if (start == null || end == null || !Number.isFinite(end - start) || end < (complete ? start : Math.floor(start)))
    return "—";
  const seconds = complete ? Math.round((end - start) * 100) / 100 : Math.max(0, Math.floor(end - start));
  const pad = (value: number) => String(Math.floor(value)).padStart(2, "0");
  const hours = seconds >= 3600 ? pad(seconds / 3600) + ":" : "";
  const fraction = String(seconds).split(".")[1];
  return hours + pad((seconds / 60) % 60) + ":" + pad(seconds % 60) + (fraction ? "." + fraction : "");
}

interface TripProgressProps {
  trip: Ambulance;
  m: Mobility;
  follow: () => void;
  review: () => void;
  stale: boolean;
}

export function TripProgress({ trip, m, follow, review, stale }: TripProgressProps) {
  const failed = trip.status.startsWith("failed");
  const arrived = trip.status === "arrived";
  const driving = trip.status === "driving";
  const active = driving || trip.status === "dispatched";
  const live = !stale && !m.replay && m.snap?.status === "running";
  const canFollow =
    driving &&
    live &&
    m.frame?.vehicles?.some(([id, x, y]) => id === trip.id && Number.isFinite(x) && Number.isFinite(y));
  const needsReview =
    active &&
    (trip.blocked?.length ||
      trip.routing === "Review required" ||
      trip.routing === "Awaiting approval" ||
      trip.proposals?.some((p) => p.status === "pending"));
  const target = m.junctions.find((j) => j.id === trip.target);
  const req = trip.requests.filter((r) => r.junction === trip.target).at(-1);
  const decision = priority(req);
  if (req?.route_version != null && trip.route_version != null && req.route_version < trip.route_version)
    decision.detail += " · Earlier route";
  const events = [...m.events, ...(m.frame?.events ?? [])].filter(
    (e) =>
      e.run_id === m.run &&
      e.ambulance_id === trip.id &&
      (!e.incident_id || !trip.incident_id || e.incident_id === trip.incident_id),
  );
  const dispatch = events.find((e) => e.kind === "dispatch");
  const crossing = events.find((e) => e.kind === "crossing" && e.junction === trip.target);
  const requests = events.filter(
    (e) => req && e.kind === "request" && e.junction === trip.target && e.request_id === req.id,
  );
  const requestAt = requests.find((e) => !e.clear_verdict && e.verdict === req?.verdict)?.t_s;
  const releaseAt = requests.find((e) => e.clear_verdict && e.clear_verdict === req?.clear_verdict)?.t_s;
  const elapsed = duration(trip.departed_s, arrived ? trip.arrived_s : driving ? m.frame?.t_s : null, arrived);
  const showRelease =
    req &&
    (req.clear_verdict || req.verdict === "ACCEPTED" || ["cleared", "unconfirmed", "clearing"].includes(req.state));
  const ReviewIcon = needsReview ? Route : ArrowUpRight;
  return (
    <section className="trip-progress" aria-label="Ambulance trip progress">
      <div className="tp-duration">
        <Timer size={17} aria-hidden="true" />
        {arrived ? "Travel time" : active && !live ? "Last elapsed time" : "Time on road"}
        <strong aria-label={elapsed === "—" ? "Time unavailable" : undefined}>{elapsed}</strong>
      </div>
      <ol className="tp-timeline">
        {failed ? (
          <Milestone
            tone="warning"
            title="Dispatch failed"
            at={dispatch?.t_s}
            detail={trip.status.replace(/^failed:?\s*/, "") || "The ambulance could not depart"}
          />
        ) : (
          <>
            <Milestone
              tone="done"
              title="Ambulance dispatched"
              at={dispatch?.t_s}
              detail={target ? shortName(target.name) : "Trip recorded"}
            />
            <Milestone {...decision} at={requestAt} />
            {showRelease && <Milestone {...release(req, active)} at={releaseAt} />}
            {arrived ? (
              <Milestone tone="done" title="Arrived" detail="Destination reached" at={trip.arrived_s} />
            ) : !active ? (
              <Milestone tone="warning" title="Arrival unconfirmed" detail="Check the incident history" />
            ) : needsReview ? (
              <Milestone tone="warning" title="Route needs review" detail="Check the route in incident details" />
            ) : driving ? (
              <Milestone
                tone="pending"
                title={live ? "On the way" : "Last seen on route"}
                detail={crossing ? "Target junction passed" : "Arrival pending"}
                at={crossing?.t_s}
              />
            ) : (
              <Milestone tone="pending" title="Awaiting departure" detail="No departure recorded yet" />
            )}
          </>
        )}
      </ol>
      <div className="tp-actions">
        {canFollow && (
          <button type="button" className="tp-follow" onClick={follow}>
            <LocateFixed size={16} aria-hidden="true" /> Follow in 3D
          </button>
        )}
        <button type="button" onClick={review}>
          <ReviewIcon size={16} aria-hidden="true" /> {needsReview ? "Review route" : "Incident details"}
        </button>
      </div>
    </section>
  );
}
