import * as Tabs from "@radix-ui/react-tabs";
import { useState } from "react";
import { ProvenanceBanner } from "./components/ProvenanceBanner";
import { SessionBar } from "./components/SessionBar";
import { useTelemetry } from "./lib/useTelemetry";
import { Benchmarks } from "./views/Benchmarks";
import { City } from "./views/City";
import { Devices } from "./views/Devices";
import { DigitalTwin } from "./views/DigitalTwin";
import { Optimization } from "./views/Optimization";
import { Overview } from "./views/Overview";
import { Safety } from "./views/Safety";

const TABS = [
  { id: "city", label: "City (Taza)" },
  { id: "devices", label: "Devices & cameras" },
  { id: "overview", label: "Overview" },
  { id: "twin", label: "Digital Twin" },
  { id: "optimization", label: "Optimization" },
  { id: "safety", label: "Safety & Diagnostics" },
  { id: "benchmarks", label: "Benchmarks" },
] as const;

export default function App() {
  const { frame, link, history, events } = useTelemetry();
  // Deep-linkable tabs (#twin, #safety, ...) for demos and screenshots.
  const [tab, setTab] = useState(() => {
    const h = location.hash.slice(1).split("?")[0] ?? "";
    return TABS.some((t) => t.id === h) ? h : "city";
  });
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.07] bg-slate-950/80 px-4 py-2.5 backdrop-blur-md">
        <svg viewBox="0 0 28 28" className="h-7 w-7" aria-hidden="true">
          <rect x="1" y="1" width="26" height="26" rx="7" fill="#0c1a2b" stroke="#38bdf8" strokeOpacity="0.5" />
          <path d="M6 9h16M14 9v12M9 20l5-5 5 5" fill="none" stroke="#7dd3fc" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="bg-gradient-to-r from-sky-300 to-cyan-200 bg-clip-text text-base font-semibold tracking-[0.22em] text-transparent">TAZYN</span>
        <span className="rounded border border-white/10 px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wider text-slate-300">Command</span>
        <span className="hidden text-xs text-slate-500 sm:inline">Taza city twin · TAZYN Flow on QNX</span>
        <span className="ml-auto hidden items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200 md:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
          Simulation — no real equipment
        </span>
      </header>
      {tab === "city" || tab === "devices" ? (
        <p
          role="note"
          aria-label="Data provenance"
          className="flex flex-wrap gap-x-4 gap-y-1 border-b border-amber-500/20 bg-amber-500/[0.07] px-4 py-1.5 text-xs text-amber-200/90"
        >
          <span className="font-semibold">SIMULATION</span>
          <span>Map: real (OpenStreetMap)</span>
          <span>Traffic: simulated, assumed volumes</span>
          <span>Signals: simulated</span>
          <span>Field equipment: none — not connected to any real traffic signal</span>
        </p>
      ) : (
        <>
          <ProvenanceBanner source={frame?.source} />
          <SessionBar frame={frame} link={link} />
        </>
      )}
      {tab !== "city" && tab !== "devices" && frame?.error && (
        <p role="alert" className="bg-red-950 px-4 py-2 text-sm text-red-300">
          {frame.error}
        </p>
      )}
      <Tabs.Root
        value={tab}
        onValueChange={(v) => {
          setTab(v);
          window.history.replaceState(null, "", `#${v}`);
        }}
        className="flex flex-1 flex-col"
      >
        <Tabs.List aria-label="Dashboard sections" className="flex gap-1 overflow-x-auto border-b border-white/[0.07] px-3">
          {TABS.map((t) => (
            <Tabs.Trigger key={t.id} value={t.id} className="tab">
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <main className="flex-1 p-4">
          <Tabs.Content value="city">
            <City />
          </Tabs.Content>
          <Tabs.Content value="devices">
            <Devices />
          </Tabs.Content>
          <Tabs.Content value="overview">
            <Overview frame={frame} link={link} history={history} />
          </Tabs.Content>
          <Tabs.Content value="twin">
            <DigitalTwin frame={frame} />
          </Tabs.Content>
          <Tabs.Content value="optimization">
            <Optimization frame={frame} />
          </Tabs.Content>
          <Tabs.Content value="safety">
            <Safety frame={frame} link={link} events={events} />
          </Tabs.Content>
          <Tabs.Content value="benchmarks">
            <Benchmarks />
          </Tabs.Content>
        </main>
      </Tabs.Root>
      <footer className="border-t border-slate-800 px-4 py-1.5 text-[11px] text-slate-500">
        Prototype for simulation and research. Not certified. Never connect to public traffic signals.
      </footer>
    </div>
  );
}
