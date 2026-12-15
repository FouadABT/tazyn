import { useEffect, useState } from "react";
import { Ambulance as AmbulanceIcon, Video } from "lucide-react";
import type { Ambulance, CityFrame, SmartJunction } from "../lib/city";
import type { PriorityRequest } from "../lib/incidents";
import { groupAspect, LAMP_NAME } from "../lib/signals";

type Feed = Pick<CityFrame, "t_s" | "ambulances" | "signals" | "vehicles">;
type Props = {
  frame: Feed;
  junctions: SmartJunction[];
  following?: string;
  follow: (id: string) => void;
};

function priorityMessage(request: PriorityRequest, source: string) {
  if (request.state === "unconfirmed") return "Release unconfirmed";
  if (request.state === "cleared" && request.clear_verdict === "ACCEPTED") return "Priority cleared";
  if (request.state === "clearing") return "Releasing priority";
  if (request.state === "waiting") return "Waiting for priority";
  if (request.verdict === "ACCEPTED") return source + " accepted";
  if (request.verdict === "REJECTED") return source + " rejected";
  if (request.verdict === "QUEUED") return "Priority requested";
  return "Priority unconfirmed";
}

/** A request verdict is distinct from the displayed signal, even during preemption. */
function requestState(trip: Ambulance, frame: Feed, junctions: SmartJunction[]) {
  const requests = trip.requests.filter((r) => r.route_version == null || r.route_version === trip.route_version);
  const request = requests.reverse().find((r) => r.state !== "cleared") ?? requests[0];
  const id = request?.junction ?? trip.target;
  const junction = junctions.find((j) => j.id === id);
  const name = junction?.name ?? id;
  const signal = frame.signals.find((s) => s.id === id);
  const controller = signal?.controlled_by === "tazyn" && signal.controller;
  if (!controller || controller.lost || controller.link?.resyncing || controller.mode === "FAULT") {
    return { name, message: controller && controller.lost ? "Controller link lost" : "No live controller report" };
  }
  if (!request) return { name, message: "En route" };
  const message = priorityMessage(request, controller.platform === "qnx" ? "QNX" : "Controller");
  const group = request.group;
  if ((group !== "NS" && group !== "EW") || request.state === "cleared") return { name, message };
  const lamp = groupAspect(signal, junction?.heads ?? [], group);
  return { name, message, lamp, axis: group === "NS" ? "North–south" : "East–west" };
}

export function AmbulanceRide({ frame, junctions, following, follow }: Props) {
  const [expired, setExpired] = useState<number>();
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(frame.t_s), 5000);
    return () => window.clearTimeout(timer);
  }, [frame.t_s]);
  const active = frame.ambulances?.filter((a) => a.status === "driving" || a.status === "dispatched");
  const trip = active?.find((a) => a.id === following) ?? active?.at(-1);
  if (!trip || expired === frame.t_s) return null;
  const { name, message, lamp, axis } = requestState(trip, frame, junctions);
  const watching = following === trip.id;
  const visible = frame.vehicles.some((car) => car[0] === trip.id);
  return (
    <section className="geo-ride tm-float" aria-label="Simulated ambulance">
      <AmbulanceIcon aria-hidden="true" />
      <div role="status">
        <strong title={name}>{name}</strong>
        <span>
          {message}
          {lamp && (
            <b data-lamp={lamp}>
              {axis} {LAMP_NAME[lamp]}
            </b>
          )}
        </span>
      </div>
      {!watching && (
        <button disabled={!visible} onClick={() => follow(trip.id)}>
          <Video aria-hidden="true" />
          {visible ? "Follow ambulance" : "Dispatching…"}
        </button>
      )}
    </section>
  );
}
