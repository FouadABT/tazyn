// Telemetry frame contract (mirror of tazyn_orchestrator.Runner.frame()).
// Keep in sync with services/simulation-orchestrator/src/tazyn_orchestrator/runner.py.

export type AspectCode = "R" | "Y" | "G" | "RF";
export type Approach = "N" | "S" | "E" | "W";

export interface SourceInfo {
  data: "simulation" | "replay" | "field";
  controller: "host-controller" | "qnx-controller";
  controller_impl: string;
  clock: "simulation" | "realtime";
  field_equipment: string;
}

export interface SignalStatus {
  state: string;
  mode: "FIXED_TIME" | "ADAPTIVE" | "FALLBACK" | "FAULT" | string;
  ns: AspectCode;
  ew: AspectCode;
  elapsed: string;
  green: string;
  plan_ns: string;
  plan_ew: string;
  cycle: string;
  preempt: string;
  contact_age: string;
  accepted: string;
  rejected: string;
  fallbacks: string;
  fault: string;
  late?: string; // evaluations later than max_evaluation_gap_ms
  dropped?: string; // audit events lost to the bounded buffer
}

export interface ApproachStatus {
  queue: number;
  arrival_rate_vph: number;
  demand_vph: number;
  arrivals_total: number;
  departures_total: number;
  sensor: "ok" | "failed";
}

export interface Decision {
  t_ms: number;
  kind: "recommendation" | "withheld" | "injected_invalid" | "emergency" | "emergency_clear";
  command_id: string;
  verdict: "ACCEPTED" | "REJECTED" | "WITHHELD" | "ERROR";
  code: string;
  detail: string;
  reason: string;
  green_ns_ms: number | null;
  green_ew_ms: number | null;
}

export interface ControllerEvent {
  t_ms: number;
  type: string;
  [k: string]: string | number;
}

export interface Frame {
  t_ms: number;
  progress: number;
  scenario: { id: string; title: string; seed: number };
  strategy: string;
  source: SourceInfo;
  signal: SignalStatus;
  approaches: Record<Approach, ApproachStatus>;
  departures: { vid: number; approach: Approach }[];
  optimizer: { online: boolean; strategy: string };
  decisions: Decision[];
  rejected?: Decision[];
  events: ControllerEvent[];
  audit?: ControllerEvent[];
  safety: { checks: number; violations: number; faults: number; last_violation: unknown };
  metrics: {
    vehicles_departed: number;
    avg_delay_s: number | null;
    max_delay_s: number | null;
    mean_queue_total_veh: number | null;
    max_queue_approach_veh: number;
  };
  session?: { speed: number; paused: boolean; finished: boolean };
  error?: string;
}

/** Failed observations can have null signal fields. Never draw those as a valid Frame. */
export type TelemetryMessage = Frame | { stopped: true } | { error: string; t_ms: number; signal?: { state: "LOST" } };

export interface ScenarioInfo {
  id: string;
  title: string;
  description: string;
  seed: number;
  duration_s: number;
  strategies: string[];
  expect_safety: string[];
}
