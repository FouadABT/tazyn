import { useEffect, useState } from "react";
import { Empty, Panel, Pill } from "../components/ui";
import { api, type BenchmarkResult } from "../lib/api";
import { download } from "../lib/format";
import type { ScenarioInfo } from "../lib/types";

const METRICS: { key: string; label: string; better: string; definition: string }[] = [
  { key: "avg_delay_s", label: "Average delay (s)", better: "lower", definition: "Mean of (departure − arrival) at the stop line over served vehicles." },
  { key: "max_delay_s", label: "Maximum delay (s)", better: "lower", definition: "Largest stop-line delay of any served vehicle." },
  { key: "mean_queue_total_veh", label: "Mean total queue (veh)", better: "lower", definition: "Sum of all approach queues, averaged over simulation steps." },
  { key: "max_queue_approach_veh", label: "Max approach queue (veh)", better: "lower", definition: "Largest queue on any single approach." },
  { key: "throughput_vph", label: "Throughput (veh/h)", better: "higher", definition: "Served vehicles divided by simulated duration." },
  { key: "stops", label: "Stops", better: "lower", definition: "Vehicles not served in the step they arrived." },
  { key: "unserved_at_end", label: "Unserved at end", better: "lower", definition: "Vehicles still queued when the run ends (not in delay stats)." },
  { key: "rejected_commands", label: "Rejected commands", better: "info", definition: "Controller ACKs with result REJECTED or protocol errors." },
  { key: "fallback_occurrences", label: "Fallback activations", better: "info", definition: "Watchdog transitions to FALLBACK mode." },
  { key: "safety_invariant_violations", label: "Safety violations", better: "must be 0", definition: "Independent monitor violations (conflicts, clearance, bounds)." },
];

export function Benchmarks() {
  const [scenarios, setScenarios] = useState<ScenarioInfo[]>([]);
  const [scenario, setScenario] = useState("s2-unequal-demand");
  const [result, setResult] = useState<BenchmarkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.scenarios().then(setScenarios).catch((e: Error) => setError(e.message));
  }, []);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.benchmark(scenario));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const strategies = result ? Object.keys(result.results) : [];
  const csv = () =>
    [
      ["metric", ...strategies].join(","),
      ...METRICS.map((m) => [m.key, ...strategies.map((s) => String(result!.results[s]!.metrics[m.key] ?? ""))].join(",")),
    ].join("\n");

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Fixed-time vs adaptive — same scenario, same seed">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-0.5 text-sm">
            <span className="text-[11px] uppercase tracking-wide text-slate-500">Scenario</span>
            <select className="ctl" value={scenario} onChange={(e) => setScenario(e.target.value)}>
              {scenarios.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} (seed {s.seed}, {s.duration_s}s)
                </option>
              ))}
            </select>
          </label>
          <button className="btn-primary" onClick={run} disabled={busy}>
            {busy ? "Running…" : "Run benchmark"}
          </button>
          {result && (
            <>
              <button className="btn" onClick={() => download(`${result.scenario.id}-seed${result.scenario.seed}.json`, JSON.stringify(result, null, 2), "application/json")}>
                Export JSON
              </button>
              <button className="btn" onClick={() => download(`${result.scenario.id}-seed${result.scenario.seed}.csv`, csv(), "text/csv")}>
                Export CSV
              </button>
            </>
          )}
        </div>
        <p className="mt-2 text-xs text-slate-400">
          Modeled results from the internal point-queue simulator. They compare strategies under identical simulated
          demand and are not real-world measurements.
        </p>
        {error && (
          <p role="alert" className="mt-2 text-xs text-red-400">
            {error}
          </p>
        )}
      </Panel>

      {!result ? (
        <Empty>Run a benchmark to compare strategies.</Empty>
      ) : (
        <>
          <Panel title={`${result.scenario.title} · seed ${result.scenario.seed}`}>
            <table className="w-full text-sm">
              <thead className="text-left text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="py-1 font-normal">Metric</th>
                  {strategies.map((s) => (
                    <th key={s} className="font-normal">
                      {s}
                    </th>
                  ))}
                  <th className="font-normal">Better</th>
                  <th className="font-normal">Definition</th>
                </tr>
              </thead>
              <tbody>
                {METRICS.map((m) => (
                  <tr key={m.key} className="border-t border-slate-800">
                    <td className="py-1">{m.label}</td>
                    {strategies.map((s) => (
                      <td key={s} className="font-mono">
                        {String(result.results[s]!.metrics[m.key] ?? "—")}
                      </td>
                    ))}
                    <td className="text-xs text-slate-400">{m.better}</td>
                    <td className="text-xs text-slate-500">{m.definition}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
          <Panel title="Safety properties">
            <ul className="space-y-1 text-sm">
              {strategies.flatMap((s) =>
                result.results[s]!.properties.map((p) => (
                  <li key={`${s}-${p.name}-${p.detail}`} className="flex gap-2">
                    <Pill tone={p.passed ? "ok" : "bad"}>{p.passed ? "PASS" : "FAIL"}</Pill>
                    <span className="font-mono text-xs text-slate-400">{s}</span>
                    <span>{p.name}</span>
                    <span className="text-xs text-slate-500">{p.detail}</span>
                  </li>
                )),
              )}
            </ul>
            <p className="mt-3 text-xs text-slate-500">
              Generated {result.provenance.generated_at_utc} · git {result.provenance.git_revision} · {result.provenance.host} ·
              controller {Object.values(result.results)[0]?.controller.impl} ({Object.values(result.results)[0]?.controller.platform})
            </p>
          </Panel>
        </>
      )}
    </div>
  );
}
