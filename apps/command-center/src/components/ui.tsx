import type { ReactNode } from "react";
import { ASPECT_CLASS, ASPECT_LABEL } from "../lib/format";
import type { AspectCode } from "../lib/types";

export function Panel({ title, children, aside, className = "" }: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-md border border-slate-800 bg-slate-900/60 ${className}`} aria-label={title}>
      <header className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">{title}</h2>
        {aside}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Aspect({ code, label }: { code: AspectCode | undefined; label: string }) {
  const c = code ?? "R";
  return (
    <div className="flex items-center gap-2">
      <span
        className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-2 text-xs font-bold ${ASPECT_CLASS[c]}`}
        aria-hidden="true"
      >
        {c}
      </span>
      <span className="text-sm">
        <span className="text-slate-400">{label}</span> <span className="font-medium">{ASPECT_LABEL[c]}</span>
      </span>
    </div>
  );
}

type Tone = "ok" | "warn" | "bad" | "info" | "muted";
const TONE: Record<Tone, string> = {
  ok: "border-emerald-700 bg-emerald-950 text-emerald-300",
  warn: "border-amber-700 bg-amber-950 text-amber-300",
  bad: "border-red-700 bg-red-950 text-red-300",
  info: "border-sky-700 bg-sky-950 text-sky-300",
  muted: "border-slate-700 bg-slate-900 text-slate-400",
};

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] ${TONE[tone]}`}>
      {children}
    </span>
  );
}

export function modeTone(mode: string | undefined): Tone {
  switch (mode) {
    case "ADAPTIVE":
      return "ok";
    case "FIXED_TIME":
      return "info";
    case "FALLBACK":
      return "warn";
    case "FAULT":
      return "bad";
    default:
      return "muted";
  }
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[11px] uppercase tracking-wide text-slate-500" title={hint}>
        {label}
      </div>
      <div className="font-mono text-lg tabular-nums text-slate-100">{value}</div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-slate-500">{children}</p>;
}
