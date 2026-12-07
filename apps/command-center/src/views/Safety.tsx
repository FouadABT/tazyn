import { useState } from "react";
import { Empty, Panel, Pill, Stat } from "../components/ui";
import { api } from "../lib/api";
import { seconds, simClock } from "../lib/format";
import type { ControllerEvent, Frame } from "../lib/types";
import type { LinkState } from "../lib/useTelemetry";

const INVALID_KINDS = [
  "green_too_short",
  "green_too_long",
  "expired",
  "replay",
  "future_timestamp",
  "low_confidence",
  "step_too_large",
  "bad_version",
];

const SAFETY_TYPES = new Set(["FAULT", "WATCHDOG", "MODE", "RESET", "REC_REJECTED", "EMERG_ACCEPTED", "EMERG_REJECTED", "EMERG_CLEARED", "START"]);

function eventTone(t: string) {
  if (t === "FAULT" || t.endsWith("REJECTED")) return "bad" as const;
  if (t === "WATCHDOG" || t.startsWith("EMERG")) return "warn" as const;
  return "info" as const;
}

export function Safety({ frame, link, events }: { frame: Frame | null; link: LinkState; events: ControllerEvent[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [invalidKind, setInvalidKind] = useState(INVALID_KINDS[0]!);

  const inject = async (body: Record<string, string>) => {
    setBusy(body.kind ?? null);
    setMsg(null);
    try {
      const r = await api.inject(body);
      setMsg(`Injected ${r.injected}`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!frame) return <Empty>No live session.</Empty>;
  const s = frame.signal;
  const contact = Number(s.contact_age);
  // Server-side windows (frame.rejected / frame.audit) let late-joining viewers see recent history.
  const rejected = [...(frame.rejected ?? frame.decisions.filter((d) => d.verdict === "REJECTED" || d.verdict === "ERROR"))].reverse();
  const log = (frame.audit ?? events).filter((e) => SAFETY_TYPES.has(e.type)).slice(-120).reverse();

  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <Panel title="Watchdog & connection">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Mode" value={<Pill tone={s.mode === "FALLBACK" ? "warn" : s.mode === "FAULT" ? "bad" : "ok"}>{s.mode}</Pill>} />
          <Stat label="Optimizer contact age" value={contact < 0 ? "never" : seconds(contact)} hint="watchdog limit: comm_timeout_ms" />
          <Stat label="Fallback activations" value={s.fallbacks} />
          <Stat label="Telemetry link" value={<Pill tone={link === "open" ? "ok" : "bad"}>{link}</Pill>} />
          <Stat label="Fault" value={s.fault} />
          <Stat label="Monitor violations" value={frame.safety.violations} hint="independent safety monitor" />
        </div>
      </Panel>

      <Panel title="Timing measurements">
        <p className="text-sm text-slate-300">
          Controller clock: <span className="font-mono">{frame.source.clock}</span>
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          {frame.source.clock === "simulation"
            ? "The controller is advanced by the simulation clock, so loop jitter and deadline misses are not measured here. Real-time timing evidence comes from the QNX build (STATS command on tazyn-controller); see docs/qnx/QNX_VALIDATION.md."
            : "Realtime clock: request STATS from the controller for wake-up lateness and deadline misses."}
        </p>
        <p className="mt-2 text-xs text-slate-500">Safety checks performed: {frame.safety.checks}</p>
      </Panel>

      <Panel title="Fault injection (simulation only)">
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={!!busy} onClick={() => inject({ kind: frame.optimizer.online ? "optimizer_offline" : "optimizer_online" })}>
            {frame.optimizer.online ? "Disconnect optimizer" : "Reconnect optimizer"}
          </button>
          <button className="btn" disabled={!!busy} onClick={() => inject({ kind: "sensor_fail", approach: "N" })}>
            Fail N sensor
          </button>
          <button className="btn" disabled={!!busy} onClick={() => inject({ kind: "sensor_restore", approach: "N" })}>
            Restore N sensor
          </button>
          <button className="btn" disabled={!!busy} onClick={() => inject({ kind: "emergency", group: "EW" })}>
            Emergency EW
          </button>
          <button className="btn" disabled={!!busy} onClick={() => inject({ kind: "emergency", group: "NS" })}>
            Emergency NS
          </button>
          <button className="btn-danger" disabled={!!busy} onClick={() => inject({ kind: "controller_fault" })}>
            Latch controller fault
          </button>
          <button className="btn" disabled={!!busy} onClick={() => inject({ kind: "controller_reset" })}>
            Operator reset
          </button>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <label className="sr-only" htmlFor="invalid-kind">
            Invalid recommendation type
          </label>
          <select id="invalid-kind" className="ctl" value={invalidKind} onChange={(e) => setInvalidKind(e.target.value)}>
            {INVALID_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <button className="btn" disabled={!!busy} onClick={() => inject({ kind: "invalid_recommendation", invalid_kind: invalidKind })}>
            Send invalid recommendation
          </button>
        </div>
        {msg && (
          <p role="status" className="mt-2 text-xs text-slate-400">
            {msg}
          </p>
        )}
      </Panel>

      <Panel title="Invalid / rejected command history" className="lg:col-span-2">
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-xs">
            <thead className="text-left uppercase text-slate-500">
              <tr>
                <th className="py-1 font-normal">Sim time</th>
                <th className="font-normal">Command</th>
                <th className="font-normal">Code</th>
                <th className="font-normal">Detail</th>
                <th className="font-normal">Origin</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {rejected.map((d, i) => (
                <tr key={`${d.t_ms}-${i}`} className="border-t border-slate-800">
                  <td className="py-1">{simClock(d.t_ms)}</td>
                  <td>{d.command_id}</td>
                  <td>
                    <Pill tone="bad">{d.code}</Pill>
                  </td>
                  <td>{d.detail}</td>
                  <td className="text-slate-400">{d.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rejected.length === 0 && <Empty>No rejected commands in the recent window.</Empty>}
        </div>
      </Panel>

      <Panel title="Controller audit events">
        <ol className="max-h-80 space-y-1 overflow-auto font-mono text-[11px]" aria-live="polite">
          {log.map((e, i) => (
            <li key={`${e.t_ms}-${i}`} className="flex gap-2">
              <span className="text-slate-500">{simClock(Number(e.t_ms))}</span>
              <Pill tone={eventTone(e.type)}>{e.type}</Pill>
              <span className="truncate text-slate-400">
                {Object.entries(e)
                  .filter(([k]) => k !== "t_ms" && k !== "type")
                  .map(([k, v]) => `${k}=${v}`)
                  .join(" ")}
              </span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}
