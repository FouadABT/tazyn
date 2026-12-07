import type { AspectCode } from "./types";

export const ASPECT_LABEL: Record<AspectCode, string> = {
  G: "Green",
  Y: "Yellow",
  R: "Red",
  RF: "Red flashing (fault)",
};

/** Tailwind classes for a signal lamp. Colour is always paired with a text label. */
export const ASPECT_CLASS: Record<AspectCode, string> = {
  G: "bg-emerald-500 text-emerald-950",
  Y: "bg-amber-400 text-amber-950",
  R: "bg-red-600 text-red-50",
  RF: "bg-red-600 text-red-50 animate-pulse",
};

export function seconds(ms: number | string | null | undefined, digits = 1): string {
  if (ms === null || ms === undefined || ms === "") return "—";
  const n = typeof ms === "string" ? Number(ms) : ms;
  if (!Number.isFinite(n) || n < 0) return "—";
  return `${(n / 1000).toFixed(digits)} s`;
}

/** Simulation clock as mm:ss (simulation time, not wall-clock time). */
export function simClock(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `T+${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function humanState(state: string | undefined): string {
  if (!state) return "—";
  return state
    .toLowerCase()
    .split("_")
    .map((w) => (w === "ns" || w === "ew" ? w.toUpperCase() : w))
    .join(" ");
}

export function download(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
