import type { ScenarioInfo } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`${res.status}: ${detail}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<Record<string, unknown>>("/api/health"),
  scenarios: () => request<ScenarioInfo[]>("/api/scenarios"),
  start: (scenario_id: string, strategy: string, speed: number) =>
    request("/api/session/start", { method: "POST", body: JSON.stringify({ scenario_id, strategy, speed }) }),
  stop: () => request("/api/session/stop", { method: "POST" }),
  speed: (speed: number, paused: boolean) =>
    request("/api/session/speed", { method: "POST", body: JSON.stringify({ speed, paused }) }),
  inject: (body: Record<string, string>) =>
    request<{ injected: string; last_decision: unknown }>("/api/session/inject", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  benchmark: (scenario_id: string) =>
    request<BenchmarkResult>("/api/benchmarks/run", { method: "POST", body: JSON.stringify({ scenario_id }) }),
};

export interface BenchmarkResult {
  scenario: { id: string; title: string; seed: number; duration_s: number; file: string };
  provenance: { generated_at_utc: string; git_revision: string; host: string; simulator: string };
  results: Record<
    string,
    {
      controller: { impl: string; platform: string; clock: string };
      metrics: Record<string, unknown>;
      properties: { name: string; passed: boolean; detail: string }[];
    }
  >;
  written: string[];
}
