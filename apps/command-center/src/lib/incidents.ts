import type { Ambulance } from "./city";
import type { Priority, Ranking } from "./intelligence";

export interface PriorityRequest {
  junction: string;
  group: string;
  id: string;
  state: string;
  verdict: string;
  route_version?: number;
  clear_verdict?: string | null;
  edge?: string;
}
export interface CityEvent {
  run_id: string;
  id: string;
  t_s: number;
  kind: string;
  detail: string;
  observed_at?: string;
  controller_ms?: number | null;
  state?: string;
  mode?: string;
  queue?: number;
  violations?: number;
  failsafe_cuts?: number;
  edge?: string;
  clear_verdict?: string | null;
  ambulance_id?: string;
  incident_id?: string;
  request_id?: string;
  route_version?: number;
  group?: string;
  junction?: string;
  platform?: string;
  verdict?: string;
  actor?: string | null;
  reason?: string;
  proposal_id?: string;
}
export interface RoadClosure {
  edge: string;
  street: string;
  status: "reported" | "closed" | "open";
  t_s: number;
  shape: number[];
  affected: string[];
}
export interface QueueSample {
  t_s: number;
  queues: Record<string, number>;
}
export interface IncidentFrame {
  events: CityEvent[];
  closures: RoadClosure[];
  queue_samples: QueueSample[];
}
export interface Detour {
  id: string;
  run_id: string;
  ambulance_id: string;
  route_version: number;
  status: "pending" | "approved" | "declined" | "applied" | "expired" | "unconfirmed";
  reason: string;
  path: string[];
  shape: number[];
  turn_edge: string;
  distance_m: number;
  free_flow_s: number;
  shared_junctions: string[];
  expires_s: number;
}
export interface TripDetail {
  incident_id: string;
  route_version: number;
  route: string[];
  remaining: string[];
  shape: number[];
  streets: Record<string, string>;
  distance_m: number;
  free_flow_s: number | null;
  blocked: string[];
  shared_junctions: string[];
  proposals: Detour[];
  routing: string;
  departed_s: number | null;
  arrived_s: number | null;
}
export interface DetourReview extends Ranking {
  run_id: string;
  ambulance_id: string;
  route_version: number;
  t_s: number;
  primary: Priority;
  options: { id: string; free_flow_s: number; shared_junctions: string[]; distance_m: number; expires_s: number }[];
}

export interface IncidentHistory extends IncidentFrame {
  run_id: string;
  ambulances: Ambulance[];
  events_dropped: number;
}

async function send<T = { queued: string }>(path: string, body: object, token?: string): Promise<T> {
  const response = await fetch("/api/city/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { "X-Tazyn-Operator": token } : {}) },
    body: JSON.stringify(body),
  });
  const result = (await response.json()) as T & { detail?: unknown };
  if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : response.statusText);
  return result;
}

export const incidentApi = {
  history: async (run_id: string): Promise<IncidentHistory> => {
    const res = await fetch("/api/city/history?run_id=" + encodeURIComponent(run_id));
    if (!res.ok) throw new Error(res.statusText);
    return res.json() as Promise<IncidentHistory>;
  },
  dispatch: (junction: string, approach?: "N" | "S" | "E" | "W") => send("ambulance", { junction, approach }),
  review: (run_id: string, ambulance_id: string, route_version: number, token: string) =>
    send<DetourReview>("detours/review", { run_id, ambulance_id, route_version }, token),
  closure: (run_id: string, edge: string, status: RoadClosure["status"], token: string) =>
    send("closure", { run_id, edge, status }, token),
  decide: (proposal: Detour, decision: "approve" | "decline", reason: string, token: string) =>
    send("detour", {
      run_id: proposal.run_id, ambulance_id: proposal.ambulance_id, proposal_id: proposal.id,
      route_version: proposal.route_version, decision, reason,
    }, token),
};
