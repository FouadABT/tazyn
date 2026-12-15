import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowLeft,
  Video,
  CarFront,
  Compass,
  Info,
  LocateFixed,
  Minus,
  Mountain,
  Navigation,
  Plus,
  RotateCcw,
  RotateCw,
  Scan,
  View,
  X,
  ZoomIn,
} from "lucide-react";
import type { CityNetwork } from "../lib/city";
import { VEHICLE_KINDS } from "../lib/cars";
import { mapLabel } from "../lib/mapCamera";
import { messageOf } from "../lib/mobility";
import { totalLanes } from "../lib/roads";
import { loadGeography, type Geography } from "../lib/geo/height";
import { stopDemo } from "../lib/geo/demoRecorder";
import { createWorld, type RenderOptions, type GeoPick } from "../lib/geo/world";
import type { NavAction, Viewpoint } from "../lib/geo/view";
import { gradeLabel } from "../lib/geo/incline";
import { hillSubject } from "../lib/geo/roadside";
import "maplibre-gl/dist/maplibre-gl.css";
import { AmbulanceRide } from "./AmbulanceRide";
import "./geoMap.css";

type Props = RenderOptions & { net: CityNetwork; fallback: () => void; exploreHill: (watch?: boolean) => void };
const controls = [
  ["left", "Rotate left", RotateCcw],
  ["right", "Rotate right", RotateCw],
  ["higher", "Tilt toward overhead", ArrowUp],
  ["lower", "Tilt toward horizon", ArrowDown],
  ["closer", "Zoom in", Plus],
  ["farther", "Zoom out", Minus],
  ["street", "Street level", View],
  ["region", "Show whole city", Scan],
  ["downtown", "Recenter on downtown", LocateFixed],
] as const;
export default function GeoMap(props: Props) {
  const { net, snap } = props;
  const host = useRef<HTMLDivElement>(null),
    surface = useRef<HTMLCanvasElement>(null),
    labels = useRef<HTMLCanvasElement>(null),
    meter = useRef<HTMLOutputElement>(null);
  const engine = useRef<ReturnType<typeof createWorld> | null>(null);
  const [view, setView] = useState<Viewpoint>();
  const [data, setData] = useState<Geography>();
  const [error, setError] = useState("");
  const [pick, setPick] = useState<GeoPick>(null);
  const info = useRef<HTMLDialogElement>(null);
  const car = pick && "id" in pick ? snap?.frame?.vehicles.find((v) => v[0] === pick.id) : undefined;
  const road = pick && "road" in pick ? pick.road : undefined;
  const incline = pick && "incline" in pick ? pick.incline : undefined;
  const pose = view?.pose?.id === car?.[0] ? view?.pose : undefined;
  const carSlope = pose?.slope ?? (car && snap?.frame?.terrain?.slope_deg?.[car[0]]);
  const profile = incline?.profile;
  const angles = snap?.frame?.terrain?.slope_deg;
  const nearby = (uphill: boolean) =>
    data && angles && snap?.frame && (car || incline)
      ? hillSubject(snap.frame.vehicles, angles, data.field, uphill, car?.[0])
      : undefined;
  const climb = nearby(true),
    descent = nearby(false);
  const findTraffic = (climb || descent) && (
    <div className="geo-faces geo-find">
      {climb && (
        <button onClick={() => engine.current?.followCar(climb[0])}>
          <ArrowUp />
          Watch uphill
        </button>
      )}
      {descent && (
        <button onClick={() => engine.current?.followCar(descent[0])}>
          <ArrowDown />
          Watch downhill
        </button>
      )}
    </div>
  );
  const latest = useRef<RenderOptions>(props);
  useLayoutEffect(() => {
    latest.current = { ...props, selected: car?.[0] };
    engine.current?.update(latest.current);
  }, [props, car]);
  useEffect(() => {
    setPick(null);
  }, [snap?.run_id]);
  useEffect(() => {
    let mounted = true;
    const fail = (reason: unknown) => {
      if (mounted) {
        stopDemo();
        setError(messageOf(reason));
      }
    };
    loadGeography(net)
      .then((geo) => {
        if (!mounted) return;
        setData(geo);
        engine.current = createWorld(
          host.current!,
          surface.current!,
          labels.current!,
          meter.current!,
          geo,
          net,
          latest.current,
          setView,
          setPick,
          fail,
        );
      })
      .catch(fail);
    return () => {
      mounted = false;
      engine.current?.dispose();
      engine.current = null;
    };
  }, [net]);
  const go = (action: NavAction) => {
    engine.current?.navigate(action);
    setPick(null);
  };
  const clearSelection = () => {
    engine.current?.exitSide();
    setPick(null);
  };
  useEffect(() => {
    if (!view?.side) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open], .tm-pop")) clearSelection();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [view?.side]);
  const scale = view?.scale ?? 1;
  const distance = [2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].filter((d) => d * scale <= 94).at(-1) ?? 2;
  return (
    <>
      <div className="geo-view">
        <div className="geo-host" ref={host} />
        <canvas ref={surface} className="geo-scene" aria-hidden="true" />
        <canvas ref={labels} className="geo-labels" aria-hidden="true" />
        {!view && !error && (
          <div role="status" className="geo-wait">
            <Mountain />
            Building Taza in 3D…
          </div>
        )}
      </div>
      {error && (
        <section className="tm-float geo-error" role="alert">
          <h2>3D map unavailable</h2>
          <p>{error}</p>
          <button className="tm-start" onClick={props.fallback}>
            Open 2.5D map
          </button>
        </section>
      )}
      <output
        ref={meter}
        className="tm-fps"
        hidden={!props.showFps}
        aria-live="off"
        aria-label="Traffic layer frame rate"
      >
        – FPS
      </output>
      {view && (
        <>
          {snap?.status === "running" && snap.frame?.ambulances?.length ? (
            <AmbulanceRide
              key={snap.run_id}
              frame={snap.frame}
              junctions={net.smart_junctions}
              following={view.side === "vehicle" ? car?.[0] : undefined}
              follow={(id) => {
                engine.current?.followCar(id);
                engine.current?.setAngle("Behind");
              }}
            />
          ) : null}
          {view.side ? (
            <button className="tm-float geo-return" onClick={clearSelection}>
              <ArrowLeft />
              Back to map
            </button>
          ) : (
            <div className="tm-float geo-controls" role="group" aria-label="3D map navigation">
              <button onClick={() => go("north")} title="Face north" aria-label="Face north">
                <Navigation style={{ transform: "rotate(" + (-45 - view.bearing) + "deg)" }} />
              </button>
              {controls.map(([key, label, Icon]) => (
                <button
                  key={key}
                  title={label}
                  aria-label={label}
                  onClick={() => go(key)}
                  disabled={(key === "higher" && view.pitch < 0.1) || (key === "lower" && view.pitch > 79.9)}
                >
                  <Icon />
                </button>
              ))}
              <button
                title="Watch hills in 3D"
                aria-label="Watch hills in 3D"
                className="geo-hill-control"
                onClick={() => props.exploreHill(true)}
              >
                <Mountain />
              </button>
            </div>
          )}
          <button
            className="geo-elevation tm-float"
            title="Terrain, buildings and controls"
            onClick={() => info.current?.showModal()}
          >
            <Mountain />
            <span>{Math.round(view.height)} m</span>
            <i />
            <Compass />
            <span>{Math.round(view.pitch)}° tilt</span>
            <Info />
          </button>
          <div className="tm-scale" style={{ width: distance * scale }}>
            {distance >= 1000 ? distance / 1000 + " km" : distance + " m"}
          </div>
        </>
      )}
      {(car || (pick && "elevation" in pick)) && (
        <div className={"tm-pick tm-float" + (view?.side ? " geo-side" : "")} role="region" aria-label="Selection">
          {car ? (
            <>
              <CarFront />
              <div>
                <strong>
                  {view?.side === "vehicle" ? "Following · " : ""}
                  {VEHICLE_KINDS[car[5]]?.label ?? car[5]}
                </strong>
                <span>{Math.round(pose?.speed ?? car[3])} km/h · Simulated vehicle</span>
                {carSlope !== undefined && <span className="geo-grade">{gradeLabel(carSlope)}</span>}
                {view?.side === "vehicle" && (
                  <div className="geo-faces geo-angles" role="group" aria-label="Follow camera">
                    {(["Side", "Wide", "Behind"] as const).map((angle) => (
                      <button
                        key={angle}
                        aria-pressed={view.angle === angle}
                        onClick={() => engine.current?.setAngle(angle)}
                      >
                        {angle}
                      </button>
                    ))}
                  </div>
                )}
                {!view?.side && (
                  <div className="geo-faces">
                    <button className="geo-watch" onClick={() => engine.current?.followCar(car[0])}>
                      <Video />
                      Follow in 3D
                    </button>
                  </div>
                )}
                {findTraffic}
              </div>
              {!view?.side && (
                <button
                  title="Locate vehicle"
                  aria-label="Locate vehicle"
                  onClick={() => engine.current?.locateCar(car[0])}
                >
                  <ZoomIn />
                </button>
              )}
            </>
          ) : pick && "elevation" in pick ? (
            <>
              <Mountain />
              <div>
                <strong>{road ? mapLabel(road.n) || road.k.replaceAll("_", " ") : "Taza terrain"}</strong>
                <span>Surface elevation ≈ {Math.round(pick.elevation)} m</span>
                {incline && (
                  <span className="geo-grade">
                    ≈ {incline.percent.toFixed(1)}% grade ({incline.degrees.toFixed(1)}°) · {incline.rise.toFixed(1)} m
                    in {data?.field.step} m
                  </span>
                )}
                {road && (
                  <span>
                    {totalLanes(road)} lane{totalLanes(road) === 1 ? "" : "s"} · {road.v} km/h{" "}
                    {road.vs ? "limit" : "assumed"} · Est. {road.cap.toLocaleString()} vehicles/h
                  </span>
                )}
                {profile && !view?.side && (
                  <div className="geo-profile">
                    <svg
                      viewBox="0 0 220 44"
                      role="img"
                      aria-label={`Side view of the road over ${Math.round(profile.distance)} metres, from ${Math.round(profile.low)} to ${Math.round(profile.high)} metres elevation`}
                    >
                      <path
                        d={`M${profile.points.map(([x, y]) => x.toFixed(2) + "," + y.toFixed(2)).join(" L")} V44 H${profile.points[0]![0]} Z`}
                        fill="#e0f2e9"
                      />
                      <polyline
                        points={profile.points.map(([x, y]) => x.toFixed(2) + "," + y.toFixed(2)).join(" ")}
                        fill="none"
                        stroke="#087668"
                        strokeWidth="2.6"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    </svg>
                    <small>Side view · {Math.round(profile.distance)} m</small>
                  </div>
                )}
                {incline && !view?.side && (
                  <div className="geo-faces">
                    <button
                      className="geo-watch"
                      onClick={() => engine.current?.fromSide({ x: incline.x, y: incline.y, heading: incline.up })}
                    >
                      <Mountain />
                      3D side view
                    </button>
                  </div>
                )}
                {incline && incline.percent >= 0.5 && (
                  <div className="geo-faces">
                    <button onClick={() => engine.current?.lookAlong(incline.x, incline.y, incline.up)}>
                      <ArrowUp />
                      Look uphill
                    </button>
                    <button onClick={() => engine.current?.lookAlong(incline.x, incline.y, incline.up + 180)}>
                      <ArrowDown />
                      Look downhill
                    </button>
                  </div>
                )}
                {findTraffic}
              </div>
            </>
          ) : null}
          <button aria-label="Clear selection" onClick={clearSelection}>
            <X />
          </button>
        </div>
      )}
      <div className="tm-credit geo-credit">
        <button onClick={() => info.current?.showModal()}>
          Estimated heights<span>· Copernicus · Overture · Microsoft</span>
        </button>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
      </div>
      <dialog className="tm-float geo-info" ref={info} aria-label="About the 3D map">
        <div className="tm-between">
          <h2>Explore Taza in 3D</h2>
          <button aria-label="Close map information" onClick={() => info.current?.close()}>
            <X />
          </button>
        </div>
        <p>
          Drag to move. Right-drag to rotate and tilt, or use two fingers on a touchscreen. Select a road to check the
          local elevation. The compass points north.
        </p>
        <h3>Hills and traffic</h3>
        <p>
          {snap?.frame?.terrain
            ? "SUMO adjusts acceleration and attainable speed as each vehicle climbs or descends."
            : "This view can show estimated grades even when there is no slope-aware traffic running."}{" "}
          Choose Watch hills in 3D to follow a moving vehicle from the side. Select any road for a fixed 3D side view.
          The camera hides foreground buildings and trees and keeps the horizon level. The tilt next to the compass is
          the camera angle.
        </p>
        <button
          className="tm-start"
          onClick={() => {
            info.current?.close();
            props.exploreHill();
          }}
        >
          <Mountain /> Explore Avenue Mohammed V
        </button>
        <h3>Terrain and streets</h3>
        <p>
          The center reading estimates surface elevation above sea level.{" "}
          <a href={data?.meta.url} target="_blank" rel="noreferrer">
            {data?.meta.source}
          </a>{" "}
          samples the surface every 30 m and may include rooftops and vegetation. Road grades are estimates. Bridge
          ramps, tunnel depths and clearances affect the display only.
        </p>
        <p>
          Roads and crossing locations ©{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            OpenStreetMap contributors
          </a>
          . Vehicle movement comes from the Taza simulation.
        </p>
        {data?.spans.some((span) => span.osm === "146832243") && (
          <button
            className="tm-start"
            onClick={() => {
              info.current?.close();
              go("bridge");
            }}
          >
            <LocateFixed /> Explore the RN29 bridge
          </button>
        )}
        <h3>Buildings and trees</h3>
        <p>
          {data?.footprints.buildings.length.toLocaleString()} building outlines from the{" "}
          <a href="https://docs.overturemaps.org/attribution/" target="_blank" rel="noreferrer">
            Overture Maps Foundation
          </a>
          , including{" "}
          <a href="https://github.com/microsoft/GlobalMLBuildingFootprints" target="_blank" rel="noreferrer">
            Microsoft ML Buildings
          </a>{" "}
          and OpenStreetMap. Heights are estimated. Some buildings may be missing or misaligned. Trees and land colors
          are illustrative.
        </p>
        <p>
          <a href="./taza/buildings.json" download>
            Download building outlines
          </a>{" "}
          ·{" "}
          <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">
            ODbL 1.0
          </a>
        </p>
        <p className="geo-legal">
          Terrain {data?.meta.attribution}{" "}
          <a href={data?.meta.license} target="_blank" rel="noreferrer">
            Terrain license
          </a>
        </p>
      </dialog>
    </>
  );
}
