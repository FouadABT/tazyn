import { lazy, Suspense, useMemo, useState } from "react";
import { LocateFixed, Mountain } from "lucide-react";
import { defaults } from "../components/MapTools";
import { TrafficCanvas } from "../components/TrafficCanvas";
import type { CityFrame, CityNetwork, CitySnapshot } from "../lib/city";
import { hillExample } from "../lib/geo/incline";
import type { Target } from "../lib/mapCamera";
import { centeredStreet } from "../lib/roads";
import { useVehicleMotion } from "../lib/vehicleMotion";
import "./DemoMap.css";

const GeoMap = lazy(() => import("../components/GeoMap"));

export type DemoMapProps = {
  net: CityNetwork;
  frame: CityFrame | null;
  active: boolean;
  focusId: string;
  playing: boolean;
  speed: number;
  onSelect: (id: string) => void;
};

function supportsTerrain() {
  if (typeof WebGL2RenderingContext === "undefined") return false;
  try {
    const context = document.createElement("canvas").getContext("webgl2");
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return Boolean(context);
  } catch {
    return false;
  }
}

/** A read-only renderer. The public page owns the replay clock and the junction selection. */
export function DemoMap({ net, frame, active, focusId, playing, speed }: DemoMapProps) {
  const traffic = useMemo(() => ({ ...net, streets: net.streets.map(centeredStreet) }), [net]);
  const motion = useVehicleMotion();
  const [terrain, setTerrain] = useState(supportsTerrain);
  const [view, setView] = useState<"3D" | "2.5D" | "Flat">(terrain ? "3D" : "2.5D");
  const [camera, setCamera] = useState<{ junction: string; target?: Target }>({ junction: focusId });
  // Keep a stable target object as frames arrive so users can still pan, orbit and follow a car.
  if (camera.junction !== focusId) setCamera({ junction: focusId });
  const junction = net.smart_junctions.find((j) => j.id === focusId);
  const target = useMemo(
    () => camera.target ?? (junction && { x: junction.x, y: junction.y, scale: 4.2 }),
    [camera, junction],
  );
  const snap = useMemo<CitySnapshot>(
    () => ({
      run_id: "replay:taza-traffic",
      status: frame ? "running" : "idle",
      error: null,
      speed,
      run: { city: net.city, realtime: false },
      frame,
    }),
    [frame, net.city, speed],
  );
  if (!active) return null;

  const options = {
    net: traffic,
    snap,
    layers: defaults.layers,
    mode: defaults.mode,
    carStyle: defaults.carStyle,
    signs: [],
    showFps: false,
    reduced: motion.reduced || !playing,
    target,
    inset: 0,
  };
  return (
    <section className="live-map demo-map" aria-label="Taza traffic replay">
      {view === "3D" ? (
        <Suspense fallback={<div className="dm-loading" role="status">Loading Taza in 3D…</div>}>
          <GeoMap
            {...options}
            fallback={() => {
              setTerrain(false);
              setView("2.5D");
            }}
            exploreHill={(watch = false) => setCamera({ junction: focusId, target: { ...hillExample, watch } })}
          />
        </Suspense>
      ) : (
        <>
          <TrafficCanvas {...options} tilt={view === "2.5D"} />
          <div className="tm-credit">
            {view === "2.5D" && "Illustrative buildings · "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              © OpenStreetMap contributors
            </a>
          </div>
        </>
      )}
      <div className="dm-perspective tm-float" role="group" aria-label="Map perspective">
        {(["Flat", terrain ? "3D" : "2.5D"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            aria-pressed={mode === view}
            onClick={() => setView(mode)}
          >
            {mode === "3D" && <Mountain aria-hidden="true" />}
            {mode}
          </button>
        ))}
        {junction && (
          <button
            type="button"
            title={"Return to " + junction.name}
            aria-label={"Return to " + junction.name}
            onClick={() => setCamera({ junction: focusId })}
          >
            <LocateFixed aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}

export default DemoMap;
