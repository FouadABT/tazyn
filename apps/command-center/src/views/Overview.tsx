import { Aspect, Empty, modeTone, Panel, Pill, Stat } from "../components/ui";
import { humanState, seconds } from "../lib/format";
import type { Approach, Frame } from "../lib/types";
import type { LinkState } from "../lib/useTelemetry";

function Sparkline({ data }: { data: { t: number; queue: number }[] }) {
  if (data.length < 2) return <div className="h-16" />;
  const max = Math.max(1, ...data.map((d) => d.queue));
  const pts = data.map((d, i) => `${(i / (data.length - 1)) * 300},${60 - (d.queue / max) * 56}`).join(" ");
  return (
    <svg viewBox="0 0 300 60" className="h-16 w-full" role="img" aria-label={`Total queue trend, max ${max} vehicles`}>
      <polyline points={pts} fill="none" stroke="#38bdf8" strokeWidth="1.5" />
    </svg>
  );
}

export function Overview({
  frame,
  link,
  history,
}: {
  frame: Frame | null;
  link: LinkState;
  history: { t: number; queue: number }[];
}) {
  if (!frame) return <Empty>No live session. Choose a scenario and press Start.</Empty>;
  const s = frame.signal;
  const m = frame.metrics;
  const contact = Number(s.contact_age);
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      <Panel title="Simulated intersection" aside={<Pill tone={modeTone(s.mode)}>{s.mode}</Pill>}>
        <div className="space-y-2">
          <Aspect code={s.ns} label="NS" />
          <Aspect code={s.ew} label="EW" />
          <p className="text-sm text-slate-300">
            Phase: <span className="font-medium">{humanState(s.state)}</span>
          </p>
          <p className="text-xs text-slate-500">
            {frame.scenario.title} · seed {frame.scenario.seed} · cycle {s.cycle}
          </p>
        </div>
      </Panel>
      <Panel title="Current timing">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Elapsed in phase" value={seconds(s.elapsed)} />
          <Stat label="Locked green" value={Number(s.green) > 0 ? seconds(s.green, 0) : "—"} />
          <Stat label="Plan NS green" value={seconds(s.plan_ns, 0)} hint="applies from the next NS green" />
          <Stat label="Plan EW green" value={seconds(s.plan_ew, 0)} hint="applies from the next EW green" />
        </div>
      </Panel>
      <Panel title="Queue statistics (modeled)">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Mean total queue" value={m.mean_queue_total_veh ?? "—"} />
          <Stat label="Max approach queue" value={m.max_queue_approach_veh} />
          <Stat label="Avg delay" value={m.avg_delay_s === null ? "—" : `${m.avg_delay_s} s`} />
          <Stat label="Vehicles served" value={m.vehicles_departed} />
        </div>
        <Sparkline data={history} />
      </Panel>
      <Panel title="System health">
        <ul className="space-y-1.5 text-sm">
          <li className="flex justify-between">
            <span className="text-slate-400">Telemetry link</span>
            <Pill tone={link === "open" ? "ok" : "bad"}>{link}</Pill>
          </li>
          <li className="flex justify-between">
            <span className="text-slate-400">Optimizer</span>
            <Pill tone={frame.optimizer.online ? "ok" : "warn"}>{frame.optimizer.online ? "online" : "offline"}</Pill>
          </li>
          <li className="flex justify-between">
            <span className="text-slate-400">Optimizer contact age</span>
            <span className="font-mono">{contact < 0 ? "never" : seconds(contact)}</span>
          </li>
          <li className="flex justify-between">
            <span className="text-slate-400">Controller fault</span>
            <Pill tone={s.fault === "none" ? "ok" : "bad"}>{s.fault}</Pill>
          </li>
          <li className="flex justify-between">
            <span className="text-slate-400">Safety monitor</span>
            <Pill tone={frame.safety.violations === 0 ? "ok" : "bad"}>
              {frame.safety.violations} violations / {frame.safety.checks} checks
            </Pill>
          </li>
        </ul>
      </Panel>
      <Panel title="Traffic demand by approach" className="md:col-span-2 xl:col-span-4">
        <table className="w-full text-sm">
          <thead className="text-left text-[11px] uppercase text-slate-500">
            <tr>
              <th className="py-1 font-normal">Approach</th>
              <th className="font-normal">Scenario demand (veh/h)</th>
              <th className="font-normal">Detector estimate (veh/h, 120 s)</th>
              <th className="font-normal">Queue</th>
              <th className="font-normal">Arrived</th>
              <th className="font-normal">Served</th>
              <th className="font-normal">Sensor</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {(["N", "S", "E", "W"] as Approach[]).map((a) => {
              const ap = frame.approaches[a];
              return (
                <tr key={a} className="border-t border-slate-800">
                  <td className="py-1">{a}</td>
                  <td>{ap.demand_vph}</td>
                  <td>{ap.sensor === "failed" ? "—" : ap.arrival_rate_vph}</td>
                  <td>{ap.queue}</td>
                  <td>{ap.arrivals_total}</td>
                  <td>{ap.departures_total}</td>
                  <td>
                    <Pill tone={ap.sensor === "ok" ? "ok" : "bad"}>{ap.sensor}</Pill>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
