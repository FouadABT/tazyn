import { useEffect, useState } from "react";
import { Aspect, Empty, Panel, Pill } from "../components/ui";
import { humanState, seconds } from "../lib/format";
import type { Approach, AspectCode, Frame } from "../lib/types";

const GROUP: Record<Approach, "ns" | "ew"> = { N: "ns", S: "ns", E: "ew", W: "ew" };
const FILL: Record<AspectCode, string> = { G: "#22c55e", Y: "#facc15", R: "#dc2626", RF: "#dc2626" };
const MAX_DRAWN = 16;
const CAR = 11;
const GAP = 4;

// Right-hand traffic. Each approach: stop-line position and queue direction.
const LAYOUT: Record<Approach, { x: number; y: number; dx: number; dy: number; w: number; h: number }> = {
  N: { x: 270, y: 238, dx: 0, dy: -(CAR + GAP), w: 20, h: CAR }, // southbound, west half of N road
  S: { x: 310, y: 351, dx: 0, dy: CAR + GAP, w: 20, h: CAR }, // northbound, east half of S road
  E: { x: 351, y: 270, dx: CAR + GAP, dy: 0, w: CAR, h: 20 }, // westbound, north half of E road
  W: { x: 238, y: 310, dx: -(CAR + GAP), dy: 0, w: CAR, h: 20 }, // eastbound, south half of W road
};
const HEAD: Record<Approach, { x: number; y: number }> = {
  N: { x: 250, y: 236 },
  S: { x: 350, y: 364 },
  E: { x: 364, y: 250 },
  W: { x: 236, y: 350 },
};

interface Moving {
  vid: number;
  approach: Approach;
  born: number;
}

export function DigitalTwin({ frame }: { frame: Frame | null }) {
  const [moving, setMoving] = useState<Moving[]>([]);
  const departures = frame?.departures;

  useEffect(() => {
    if (!departures?.length) return;
    const now = Date.now();
    setMoving((m) => [
      ...m.filter((v) => now - v.born < 1400),
      ...departures.map((d) => ({ vid: d.vid, approach: d.approach, born: now })),
    ]);
  }, [departures]);

  if (!frame) return <Empty>Start a scenario to view the simulated intersection.</Empty>;
  const s = frame.signal;

  return (
    <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Panel
        title="Digital twin — simulated four-way intersection"
        aside={<Pill tone="muted">model: point queue, 1 lane/approach</Pill>}
      >
        <svg
          viewBox="0 0 600 600"
          className="mx-auto block w-full max-w-[640px]"
          role="img"
          aria-label={`Intersection. North-south ${s.ns}, east-west ${s.ew}. Queues: ${(["N", "S", "E", "W"] as Approach[])
            .map((a) => `${a} ${frame.approaches[a].queue}`)
            .join(", ")}`}
        >
          <rect width="600" height="600" fill="#0b0f14" />
          <rect x="260" y="0" width="80" height="600" fill="#1e2530" />
          <rect x="0" y="260" width="600" height="80" fill="#1e2530" />
          <rect x="260" y="260" width="80" height="80" fill="#232b37" />
          {/* lane centre lines */}
          <line x1="300" y1="0" x2="300" y2="255" stroke="#64748b" strokeDasharray="10 10" />
          <line x1="300" y1="345" x2="300" y2="600" stroke="#64748b" strokeDasharray="10 10" />
          <line x1="0" y1="300" x2="255" y2="300" stroke="#64748b" strokeDasharray="10 10" />
          <line x1="345" y1="300" x2="600" y2="300" stroke="#64748b" strokeDasharray="10 10" />
          {/* stop lines */}
          <line x1="262" y1="254" x2="299" y2="254" stroke="#e2e8f0" strokeWidth="3" />
          <line x1="301" y1="346" x2="338" y2="346" stroke="#e2e8f0" strokeWidth="3" />
          <line x1="346" y1="262" x2="346" y2="299" stroke="#e2e8f0" strokeWidth="3" />
          <line x1="254" y1="301" x2="254" y2="338" stroke="#e2e8f0" strokeWidth="3" />

          {(Object.keys(LAYOUT) as Approach[]).map((a) => {
            const L = LAYOUT[a];
            const q = frame.approaches[a].queue;
            const asp = s[GROUP[a]];
            const failed = frame.approaches[a].sensor === "failed";
            const drawn = Math.min(q, MAX_DRAWN);
            const labelPos = { x: L.x + L.dx * (drawn + 0.6), y: L.y + L.dy * (drawn + 0.6) };
            return (
              <g key={a}>
                {Array.from({ length: drawn }, (_, i) => (
                  <rect
                    key={i}
                    x={L.x + L.dx * i}
                    y={L.y + L.dy * i}
                    width={L.w}
                    height={L.h}
                    rx="2"
                    fill="#94a3b8"
                  />
                ))}
                {q > MAX_DRAWN && (
                  <text x={labelPos.x} y={labelPos.y + 10} fill="#cbd5e1" fontSize="12" fontFamily="monospace">
                    +{q - MAX_DRAWN}
                  </text>
                )}
                <circle
                  cx={HEAD[a].x}
                  cy={HEAD[a].y}
                  r="9"
                  fill={FILL[asp]}
                  stroke="#0b0f14"
                  strokeWidth="2"
                  className={asp === "RF" ? "animate-pulse" : undefined}
                />
                <text x={HEAD[a].x} y={HEAD[a].y + 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="#0b0f14">
                  {asp}
                </text>
                <text
                  x={a === "W" ? 20 : a === "E" ? 520 : a === "N" ? 200 : 360}
                  y={a === "N" ? 24 : a === "S" ? 590 : a === "E" ? 250 : 360}
                  fill={failed ? "#f87171" : "#94a3b8"}
                  fontSize="13"
                  fontFamily="monospace"
                >
                  {a} q={q}
                  {failed ? " SENSOR FAILED" : ""}
                </text>
              </g>
            );
          })}

          {moving.map((m) => {
            const L = LAYOUT[m.approach];
            return (
              <g key={m.vid} className={`depart depart-${m.approach}`}>
                <rect x={L.x} y={L.y} width={L.w} height={L.h} rx="2" fill="#38bdf8" />
              </g>
            );
          })}
        </svg>
      </Panel>

      <div className="flex flex-col gap-3">
        <Panel title="Signal state">
          <div className="space-y-2">
            <Aspect code={s.ns} label="North–South" />
            <Aspect code={s.ew} label="East–West" />
            <p className="pt-1 text-sm text-slate-300">
              {humanState(s.state)} · {seconds(s.elapsed)} elapsed
              {Number(s.green) > 0 && <> of {seconds(s.green, 0)} green</>}
            </p>
            {s.preempt !== "none" && <Pill tone="warn">emergency priority: {s.preempt}</Pill>}
          </div>
        </Panel>
        <Panel title="Per-approach queues">
          <table className="w-full text-sm">
            <thead className="text-left text-[11px] uppercase text-slate-500">
              <tr>
                <th className="font-normal">Approach</th>
                <th className="font-normal">Queue</th>
                <th className="font-normal">Measured veh/h</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {(["N", "S", "E", "W"] as Approach[]).map((a) => (
                <tr key={a} className="border-t border-slate-800">
                  <td>{a}</td>
                  <td>{frame.approaches[a].queue}</td>
                  <td>{frame.approaches[a].sensor === "failed" ? "no data" : frame.approaches[a].arrival_rate_vph}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </div>
  );
}
