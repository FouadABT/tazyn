import type { SourceInfo } from "../lib/types";

/**
 * Always-visible statement of where the data comes from. The UI must never
 * imply that a simulated controller is operating real city infrastructure.
 */
export function ProvenanceBanner({ source }: { source: SourceInfo | undefined }) {
  const controller =
    source?.controller === "qnx-controller"
      ? "QNX 8.0 target controller (lab)"
      : source?.controller === "host-controller"
        ? "Host controller — portable build, NOT QNX, not real-time"
        : "No controller connected";
  return (
    <div
      role="note"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-amber-800/60 bg-amber-950/40 px-4 py-1.5 text-xs text-amber-200"
    >
      <strong className="font-semibold tracking-wide">SIMULATION</strong>
      <span>Data: {source?.data ?? "simulation"} (modeled traffic)</span>
      <span>Controller: {controller}</span>
      <span>Clock: {source?.clock ?? "—"}</span>
      <span>Field equipment: none — this system is not connected to any traffic signal</span>
    </div>
  );
}
