import * as Tabs from "@radix-ui/react-tabs";
import { useState } from "react";
import { ProvenanceBanner } from "./components/ProvenanceBanner";
import { SessionBar } from "./components/SessionBar";
import { useTelemetry } from "./lib/useTelemetry";
import { Benchmarks } from "./views/Benchmarks";
import { DigitalTwin } from "./views/DigitalTwin";
import { Optimization } from "./views/Optimization";
import { Overview } from "./views/Overview";
import { Safety } from "./views/Safety";

const TABS = [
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
    const h = location.hash.slice(1);
    return TABS.some((t) => t.id === h) ? h : "overview";
  });
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center gap-3 border-b border-slate-800 bg-slate-950 px-4 py-2">
        <span className="text-base font-semibold tracking-[0.2em] text-sky-300">TAZYN</span>
        <span className="text-sm text-slate-300">Command</span>
        <span className="hidden text-xs text-slate-500 sm:inline">TAZYN Flow · single-intersection prototype</span>
      </header>
      <ProvenanceBanner source={frame?.source} />
      <SessionBar frame={frame} link={link} />
      {frame?.error && (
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
        <Tabs.List aria-label="Dashboard sections" className="flex gap-1 overflow-x-auto border-b border-slate-800 px-3">
          {TABS.map((t) => (
            <Tabs.Trigger key={t.id} value={t.id} className="tab">
              {t.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <main className="flex-1 p-3">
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
