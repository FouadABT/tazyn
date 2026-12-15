import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { simClock } from "../lib/format";
import type { Frame, ScenarioInfo } from "../lib/types";
import type { LinkState } from "../lib/useTelemetry";
import { Pill } from "./ui";

export function SessionBar({ frame, link }: { frame: Frame | null; link: LinkState }) {
  const [scenarios, setScenarios] = useState<ScenarioInfo[]>([]);
  const [scenario, setScenario] = useState("s2-unequal-demand");
  const [strategy, setStrategy] = useState("queue-weighted");
  const [speed, setSpeed] = useState(4);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.scenarios().then(setScenarios).catch((e: Error) => setError(e.message));
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const paused = frame?.session?.paused ?? false;
  const realtime = frame?.source?.clock === "realtime" && !frame?.session?.finished;
  const actualSpeed = realtime ? 1 : speed;
  return (
    <div className="flex flex-wrap items-end gap-3 border-b border-slate-800 bg-slate-950 px-4 py-2 text-sm">
      <label className="flex flex-col gap-0.5">
        <span className="text-[11px] uppercase tracking-wide text-slate-500">Scenario</span>
        <select className="ctl" value={scenario} onChange={(e) => setScenario(e.target.value)}>
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title} (seed {s.seed})
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-0.5">
        <span className="text-[11px] uppercase tracking-wide text-slate-500">Strategy</span>
        <select className="ctl" value={strategy} onChange={(e) => setStrategy(e.target.value)}>
          <option value="queue-weighted">Queue-weighted (adaptive)</option>
          <option value="fixed-time">Fixed-time (baseline)</option>
        </select>
      </label>
      <label className="flex flex-col gap-0.5">
        <span className="text-[11px] uppercase tracking-wide text-slate-500">Speed ×{actualSpeed}</span>
        <input
          type="range"
          min={1}
          max={20}
          value={actualSpeed}
          disabled={realtime}
          onChange={(e) => {
            const v = Number(e.target.value);
            setSpeed(v);
            void api.speed(v, paused).catch(() => undefined);
          }}
          aria-label="Simulation speed multiplier"
        />
      </label>
      <button className="btn-primary" onClick={() => run(() => api.start(scenario, strategy, speed))}>
        Start
      </button>
      <button className="btn" onClick={() => run(() => api.speed(actualSpeed, !paused))} disabled={!frame || realtime}>
        {paused ? "Resume" : "Pause"}
      </button>
      <button className="btn" onClick={() => run(() => api.stop())}>
        Stop
      </button>
      <div className="ml-auto flex items-center gap-2">
        {frame && (
          <span className="text-xs text-slate-400">
            Running: <span className="text-slate-200">{frame.scenario.title}</span> · {frame.strategy} · seed{" "}
            {frame.scenario.seed}
          </span>
        )}
        {frame && <span className="font-mono text-slate-300">{simClock(frame.t_ms)}</span>}
        {frame?.session?.finished && <Pill tone="info">run complete</Pill>}
        <Pill tone={link === "open" ? "ok" : link === "connecting" ? "warn" : "bad"}>telemetry {link}</Pill>
      </div>
      {error && (
        <p role="alert" className="w-full text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
