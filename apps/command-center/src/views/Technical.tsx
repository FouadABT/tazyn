import { ProvenanceBanner } from "../components/ProvenanceBanner";
import { SessionBar } from "../components/SessionBar";
import { useTelemetry } from "../lib/useTelemetry";
import type { Page } from "../lib/mobility";
import { Benchmarks } from "./Benchmarks";
import { Devices } from "./Devices";
import { DigitalTwin } from "./DigitalTwin";
import { Optimization } from "./Optimization";
import { Overview } from "./Overview";
import { Safety } from "./Safety";

function Junction({ page }: { page: Page }) {
  const { frame, link, history, events, error } = useTelemetry();
  const failed = error || link === "closed";
  const valid = failed ? null : frame;
  return (
    <>
      <p className="p-3 text-sm text-slate-200">Single-intersection exercise · Separate from the Taza map</p>
      <ProvenanceBanner source={valid?.source} />
      <SessionBar frame={valid} link={link} />
      {failed ? (
        <p role="alert">{error || "Controller state unavailable. Check the connection."}</p>
      ) : (
        <>
          {page === "overview" && <Overview frame={valid} link={link} history={history} />}
          {page === "twin" && <DigitalTwin frame={valid} />}
          {page === "optimization" && <Optimization frame={valid} />}
          {page === "safety" && <Safety frame={valid} events={events} link={link} />}
        </>
      )}
    </>
  );
}
export function Technical({ page }: { page: Page }) {
  return (
    <div className="technical">
      {page === "devices" ? <Devices /> : page === "benchmarks" ? <Benchmarks /> : <Junction page={page} />}
    </div>
  );
}
