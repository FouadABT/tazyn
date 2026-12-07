import { Empty, Panel, Pill, Stat } from "../components/ui";
import { seconds, simClock } from "../lib/format";
import type { Decision, Frame } from "../lib/types";

function verdictTone(v: Decision["verdict"]) {
  return v === "ACCEPTED" ? "ok" : v === "WITHHELD" ? "warn" : "bad";
}

export function Optimization({ frame }: { frame: Frame | null }) {
  if (!frame) return <Empty>No live session.</Empty>;
  const s = frame.signal;
  const decisions = [...frame.decisions].reverse();
  const lastRec = decisions.find((d) => d.kind === "recommendation");
  return (
    <div className="grid gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
      <div className="flex flex-col gap-3">
        <Panel title="Strategy">
          <p className="font-mono text-sm">{frame.strategy}</p>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            {frame.strategy === "queue-weighted"
              ? "Gives each signal group the green needed to discharge its longest queue plus expected arrivals, bounded by the controller's limits. Advisory only: the controller validates every proposal."
              : "Baseline: no proposals are sent; the controller runs its configured fixed plan."}
          </p>
        </Panel>
        <Panel title="Plan in controller">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="NS green" value={seconds(s.plan_ns, 0)} />
            <Stat label="EW green" value={seconds(s.plan_ew, 0)} />
            <Stat label="Accepted" value={s.accepted} />
            <Stat label="Rejected" value={s.rejected} />
          </div>
        </Panel>
        <Panel title="Latest proposal">
          {lastRec ? (
            <div className="space-y-1 text-sm">
              <p>
                NS {seconds(lastRec.green_ns_ms, 0)} · EW {seconds(lastRec.green_ew_ms, 0)}{" "}
                <Pill tone={verdictTone(lastRec.verdict)}>{lastRec.verdict}</Pill>
              </p>
              <p className="break-words font-mono text-xs text-slate-400">{lastRec.reason}</p>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No proposal yet.</p>
          )}
        </Panel>
      </div>
      <Panel title="Decision log — every proposal and the controller's verdict">
        <div className="max-h-[560px] overflow-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-900 text-left uppercase text-slate-500">
              <tr>
                <th className="py-1 font-normal">Sim time</th>
                <th className="font-normal">Kind</th>
                <th className="font-normal">Proposal</th>
                <th className="font-normal">Verdict</th>
                <th className="font-normal">Code</th>
                <th className="font-normal">Reason</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {decisions.map((d, i) => (
                <tr key={`${d.t_ms}-${d.command_id}-${i}`} className="border-t border-slate-800 align-top">
                  <td className="py-1 pr-2">{simClock(d.t_ms)}</td>
                  <td className="pr-2">{d.kind}</td>
                  <td className="pr-2">
                    {d.green_ns_ms !== null ? `NS ${d.green_ns_ms / 1000}s / EW ${(d.green_ew_ms ?? 0) / 1000}s` : "—"}
                  </td>
                  <td className="pr-2">
                    <Pill tone={verdictTone(d.verdict)}>{d.verdict}</Pill>
                  </td>
                  <td className="pr-2">{d.code}</td>
                  <td className="break-all text-slate-400">{d.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {decisions.length === 0 && <Empty>No decisions yet.</Empty>}
        </div>
      </Panel>
    </div>
  );
}
