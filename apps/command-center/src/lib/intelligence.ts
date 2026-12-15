/** AI and isolated host experiments. No method here acts on the live simulation. */
export type Priority = "wait" | "trips" | "side_streets" | "arrival";
export interface CityPolicy {
  primary: Priority;
  secondary: Priority[];
  limits: { max_wait_veh_h?: number | null; min_trips?: number | null; max_side_wait_s?: number | null };
}

export interface Ranking {
  recommended: string | null;
  reason: string;
  gaps: string[];
  blocked: Record<string, string[]>;
  tradeoffs: string[];
  next_test: string | null;
}

export interface ComparisonRun {
  city_wait_veh_h: number;
  smart_wait_veh_h: number;
  trips_completed: number;
  max_side_wait_s: number | null;
  teleports: number;
  monitor_violations: number;
  controllers_lost: number;
  wall_s: number;
  unfinished: number;
  platforms: string[];
  ambulance_crossing_s?: number | null;
}

export interface Experiment {
  start_hour?: number;
  hours?: number;
  duration_s?: number;
  event_id?: string;
  request_id?: string;
  kind?: "timing" | "priority";
}

export interface Comparison {
  policy?: CityPolicy;
  id: string;
  archived?: boolean;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  kind: "timing" | "priority";
  result: {
    runs: Record<string, ComparisonRun>;
    window: string;
    modeled: true;
    seed: number;
    scope: string;
    generated_utc: string;
  } | null;
  ranking: Ranking | null;
  error: string | null;
}

export interface IntelligenceStatus {
  cloud_configured: boolean;
  local_ready: boolean;
  local_model: string;
  policy: CityPolicy;
  latest_comparison: string | null;
}

export interface Question {
  question: string;
  mode?: "auto" | "local";
  role?: "operator" | "planner" | "engineer" | "leader";
  event_id?: string;
  compare?: boolean;
  comparison_id?: string;
  previous_id?: string;
}

export interface IntelligenceJob {
  id: string;
  status: "running" | "done" | "error" | "refused";
  steps: string[];
  provider: "cloud" | "local" | null;
  model: string | null;
  answer: string | null;
  evidence: { specialist: string; source: string; detail: string }[];
  specialists: { specialist: string; source: string; detail: string }[];
  comparison_id: string | null;
  error: string | null;
  seconds?: number;
}

export interface IntelligenceMonitor {
  findings: string[];
  clock: string | null;
  forecast: { junction: string; queue_now: number; queue_in_60s: number; window_s: number } | null;
  forecast_reason?: string;
  backtest?: {
    junction: string;
    scores: {
      all: {
        samples: number;
        trend: { mae_vehicles: number | null; false_alerts: number; missed_growth: number };
        unchanged: { mae_vehicles: number | null };
      };
    };
  } | null;
}

async function request<T>(path: string, data?: unknown, token?: string): Promise<T> {
  const res = await fetch(`/api/intelligence/${path}`, data === undefined ? {} : {
    method: token === undefined ? "POST" : "PUT",
    headers: { "Content-Type": "application/json", ...(token === undefined ? {} : { "X-Tazyn-Official": token }) },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const reason: unknown = await res.json().catch(() => null);
    if (reason && typeof reason === "object" && "detail" in reason && typeof reason.detail === "string") {
      throw new Error(reason.detail);
    }
    throw new Error(`${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export const intelligence = {
  status: () => request<IntelligenceStatus>("status"),
  ask: (question: Question) => request<{ id: string }>("ask", question),
  job: (id: string) => request<IntelligenceJob>(`jobs/${encodeURIComponent(id)}`),
  compare: (experiment: Experiment = {}) => request<Comparison>("comparisons", experiment),
  comparison: (id: string) => request<Comparison>(`comparisons/${encodeURIComponent(id)}`),
  cancel: (id: string) => request<Comparison>(`comparisons/${encodeURIComponent(id)}/cancel`, {}),
  monitor: () => request<IntelligenceMonitor>("monitor"),
  policy: (policy: CityPolicy, token: string) => request<CityPolicy>("policy", policy, token),
  save: (id: string) => request<{ id: number }>(`jobs/${encodeURIComponent(id)}/advisory`, {}),
};
