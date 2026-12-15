import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CarFront,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CirclePause,
  Cpu,
  Flag,
  Gauge,
  MapPin,
  Mountain,
  Navigation,
  Route,
  Search,
  Video,
  Activity,
  X,
} from "lucide-react";
import { cityApi, type Ambulance, type CityNetwork } from "../lib/city";
import { OperatorBrief, type OperatorPage, type OperatorTools } from "../components/OperatorBrief";
import { RoadPlanner } from "../components/RoadPlanner";
import { mapFit, type RoadPreview, type Idea } from "../lib/roadStudy";
import { mapLabel, matchingPlaces, searchPlaces, streetTarget, type Place, type Target } from "../lib/mapCamera";
import { type Mobility, messageOf, RN29 } from "../lib/mobility";
import { JunctionDemo } from "../components/JunctionDemo";
import { useDemoRecording } from "../lib/geo/demoRecorder";
import { TrafficCanvas } from "../components/TrafficCanvas";
import { TrafficDetails } from "../components/TrafficDetails";
import { ControllerPanel } from "../components/ControllerPanel";
import { defaults, MapTools, SimulationBar } from "../components/MapTools";
import { useVehicleMotion } from "../lib/vehicleMotion";
import { centeredStreet } from "../lib/roads";
import { hillExample } from "../lib/geo/incline";

const GeoMap = lazy(() => import("../components/GeoMap"));

function FindPlace({ net, visit }: { net: CityNetwork; visit: (p: Place) => void }) {
  const places = useMemo(() => searchPlaces(net), [net]);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const results = useMemo(() => matchingPlaces(places, query), [places, query]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) document.getElementById("tm-option-" + idx)?.scrollIntoView({ block: "nearest" });
  }, [open, idx]);
  const select = (p: Place) => {
    visit(p);
    setOpen(false);
    setQuery("");
    setIdx(0);
    input.current?.blur();
  };
  return (
    <div
      className="tm-search tm-float"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Search />
      <input
        ref={input}
        role="combobox"
        aria-label="Search streets and places"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={open ? "tm-results" : undefined}
        aria-activedescendant={open && results[idx] ? "tm-option-" + idx : undefined}
        placeholder="Search streets and places"
        value={query}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setIdx(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            input.current?.blur();
            e.stopPropagation();
          }
          if (e.key === "Enter" && results[idx]) select(results[idx]);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setIdx((i) => Math.max(0, Math.min(results.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
          }
        }}
      />
      {query ? (
        <button
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            setIdx(0);
            input.current?.focus();
          }}
        >
          <X />
        </button>
      ) : (
        <span>Taza</span>
      )}
      {open && (
        <div className="tm-results tm-float" role="listbox" id="tm-results" aria-label="Places">
          <p>{query ? (results.length ? "Search results" : "No matching places") : "Traffic intersections"}</p>
          {results.map((p, i) => (
            <button
              type="button"
              key={p.name + i}
              role="option"
              aria-selected={i === idx}
              id={"tm-option-" + i}
              tabIndex={-1}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => select(p)}
            >
              <MapPin />
              <span>
                {mapLabel(p.name)}
                <small>{p.type}</small>
              </span>
              <ArrowRight />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const compactQuery = "(max-width: 869px), (max-height: 675px)";
const demoLink = () => new URLSearchParams(location.hash.split("?")[1]).get("demo") === "rn29";
function Summary({
  showDemo,
  threeD,
  m,
  open,
  toggle,
  details,
  locate,
  exploreHill,
  flyTo,
  follow,
  tools,
  focus,
  preview,
  showStudy,
  roadRequest,
}: {
  m: Mobility;
  open: boolean;
  toggle: () => void;
  details: () => void;
  exploreHill: () => void;
  tools: OperatorTools;
  showDemo: () => void;
  threeD: boolean;
  follow: (trip: Ambulance) => void;
  focus: (id: string) => void;
  preview: (study?: Idea) => void;
  showStudy: (study: Idea) => void;
  roadRequest?: { id: string };
  flyTo: (id: string) => void;
  locate: (x: number, y: number, scale: number, name: string) => void;
}) {
  const { snap, link } = m;
  const frame = snap?.frame,
    stats = frame?.stats;
  const [section, setSection] = useState<OperatorPage | "roads" | "demo">(() => (demoLink() ? "demo" : "brief"));
  const clip = useDemoRecording();
  const launch = useRef(showDemo);
  useEffect(() => {
    if (demoLink()) launch.current();
  }, []);
  const [roadScope, setRoadScope] = useState("");
  const panel = useRef<HTMLElement>(null);
  const openRoads = (id = "") => {
    setRoadScope(id);
    setSection("roads");
    if (panel.current) panel.current.scrollTop = 0;
  };
  useEffect(() => {
    if (roadRequest) openRoads(roadRequest.id);
  }, [roadRequest]);
  const show = (page: OperatorPage, id?: string) => {
    if (id) focus(id);
    setSection(page);
    if (panel.current) panel.current.scrollTop = 0;
  };
  const { expired: delayed, live: running } = tools.session;
  const qnx = frame?.signals.some((s) => s.controller?.platform === "qnx");
  const signals = section === "signals";
  const briefing = !signals && section !== "traffic" && section !== "roads" && section !== "demo";
  const status =
    link !== "open"
      ? "Reconnecting"
      : delayed
        ? "Updates delayed"
        : running
          ? "Live simulation"
          : snap?.status === "preparing"
            ? "Preparing"
            : snap?.status === "finished"
              ? "Finished"
              : snap?.status === "error"
                ? "Simulation error"
                : "Ready to simulate";
  return (
    <section ref={panel} className={"tm-summary tm-float" + (open ? " is-open" : "")} aria-label="City traffic">
      <button
        className="tm-heading"
        onClick={toggle}
        aria-label={open ? "Hide traffic summary" : "Show traffic summary"}
        aria-expanded={open}
      >
        <span>
          <strong>Taza traffic</strong>
          <span className={running ? "tm-live" : ""}>{status}</span>
        </span>
        {open ? <ChevronUp /> : <ChevronDown />}
      </button>
      {open && (
        <div className="qc-tabs ob-tabs" role="group" aria-label="Map summary">
          <button aria-pressed={briefing} onClick={() => show("brief")}>
            <Activity />
            Briefing
          </button>
          <button aria-pressed={section === "traffic"} onClick={() => show("traffic")}>
            <CarFront />
            Traffic
          </button>
          <button aria-pressed={signals} aria-label={qnx ? "QNX & signals" : "Signals"} onClick={() => show("signals")}>
            <Cpu />
            Signals
          </button>
          <button aria-pressed={section === "roads"} onClick={() => openRoads()}>
            <Route /> Roads
          </button>
        </div>
      )}
      {open &&
        section !== "demo" &&
        (section === "brief" || section === "signals" || clip.state === "recording" || clip.state === "ready") && (
          <button
            className="jd-open"
            onClick={() => {
              setSection("demo");
              showDemo();
              if (panel.current) panel.current.scrollTop = 0;
            }}
          >
            <Video />
            {clip.state === "recording"
              ? "Recording · " + clip.seconds + " s"
              : clip.state === "ready"
                ? "Save RN29 clip"
                : "RN29 · Live demo"}
          </button>
        )}
      {open && section === "demo" && (
        <JunctionDemo
          m={m}
          tools={tools}
          goBack={() => show("brief")}
          locate={showDemo}
          follow={follow}
          threeD={threeD}
        />
      )}
      {open && briefing && (
        <OperatorBrief {...tools} page={section} open={show} m={m} locate={flyTo} follow={follow} roads={openRoads} />
      )}
      {section === "roads" && m.network && (
        <div hidden={!open}>
          <RoadPlanner
            key={roadScope}
            initial={roadScope}
            net={m.network}
            frame={running ? (frame ?? undefined) : undefined}
            preview={preview}
            locate={showStudy}
            compare={tools.compare}
            review={(id) => show("review", id)}
          />
        </div>
      )}
      {open && signals && (
        <>
          <ControllerPanel
            snap={snap}
            stale={delayed || link !== "open"}
            junctions={m.network?.smart_junctions ?? []}
            selected={m.junction}
            select={focus}
            locate={flyTo}
            review={show}
            operator={tools.role === "operator"}
          />
          <div className="qc-links">
            <button onClick={exploreHill}>
              <Mountain />
              Watch hills
            </button>
            <button onClick={details}>
              <ChartNoAxesColumn />
              Traffic details
            </button>
          </div>
        </>
      )}
      {open && section === "traffic" && (
        <>
          <dl className="tm-metrics">
            <div>
              <dt>
                <CarFront />
                On the road
              </dt>
              <dd>{stats?.on_network.toLocaleString() ?? "—"}</dd>
            </div>
            <div>
              <dt>
                <Gauge />
                Avg. speed
              </dt>
              <dd>
                {stats ? Math.round(stats.mean_speed_kmh) : "—"}
                <small> km/h</small>
              </dd>
            </div>
            <div>
              <dt>
                <CirclePause />
                Stopped
              </dt>
              <dd>{stats?.stopped.toLocaleString() ?? "—"}</dd>
            </div>
            <div>
              <dt>
                <Flag />
                Trips finished
              </dt>
              <dd>{stats?.arrived.toLocaleString() ?? "—"}</dd>
            </div>
          </dl>
          <button
            className="tm-hill"
            onClick={exploreHill}
            title="See the road from the side and follow a vehicle on a hill"
          >
            <Mountain />
            <span>
              <strong>Watch hills in 3D</strong>
              <small>
                {frame?.terrain
                  ? `${frame.terrain.uphill} uphill · ${frame.terrain.downhill} downhill · 3%+`
                  : frame
                    ? "Terrain preview · No slope data in this run"
                    : "See Avenue Mohammed V from the side"}
              </small>
            </span>
            <ChevronRight />
          </button>
          {frame?.hotspots.length ? (
            <div className="tm-streets">
              <div className="tm-between">
                <h2>Street activity</h2>
                <span>Vehicles</span>
              </div>
              {[...frame.hotspots]
                .sort((a, b) => b.vehicles - a.vehicles)
                .slice(0, 3)
                .map((h) => (
                  <button
                    key={h.street}
                    title={"Zoom to " + mapLabel(h.street)}
                    onClick={() => locate(h.x, h.y, 3.8, h.street)}
                  >
                    <Navigation />
                    <span>{mapLabel(h.street)}</span>
                    <strong>{h.vehicles}</strong>
                    <ChevronRight />
                  </button>
                ))}
            </div>
          ) : (
            <p className="tm-empty">
              {!frame
                ? "Start the simulation to see vehicles move through Taza."
                : "Street counts will appear as traffic builds."}
            </p>
          )}
          <button className="tm-details-link" onClick={details}>
            <ChartNoAxesColumn />
            Traffic details
            <ArrowRight />
          </button>
          <div className="tm-note">{!m.replay && frame ? m.source + " · " : ""}Simulated traffic</div>
        </>
      )}
    </section>
  );
}

export function City({
  m,
  tools,
  roadRequest,
  studyFocus,
}: {
  m: Mobility;
  tools: OperatorTools;
  roadRequest?: { id: string };
  studyFocus?: (id?: string) => void;
}) {
  const { network, snap } = m;
  const net = useMemo(() => network && { ...network, streets: network.streets.map(centeredStreet) }, [network]);
  const [display, setDisplay] = useState(defaults);
  const motion = useVehicleMotion();
  const [summary, setSummary] = useState(() => demoLink() || !matchMedia(compactQuery).matches);
  const [signData, setSigns] = useState<Awaited<ReturnType<typeof cityApi.signs>>>({ counts: {}, signs: [], note: "" });
  const [signError, setSignError] = useState("");
  const [target, setTarget] = useState<Target>();
  const [study, setStudy] = useState<RoadPreview>();
  useEffect(() => {
    if (roadRequest) setSummary(true);
  }, [roadRequest]);
  const preview = useCallback(
    (value?: Idea) => {
      setStudy(value);
      studyFocus?.(value?.junctionId);
      if (!value) return;
      const width = matchMedia(compactQuery).matches ? window.innerWidth : window.innerWidth - 348;
      setDisplay((v) => ({ ...v, threeD: true }));
      setTarget(mapFit(value, Math.max(220, width), Math.max(240, window.innerHeight - 170)));
    },
    [studyFocus],
  );
  const [details, setDetails] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const { tilt, expanded, layers, mode, carStyle } = display;
  useEffect(() => {
    if ((!details && !layers.signs) || signData.signs.length) return;
    let current = true;
    cityApi
      .signs()
      .then((data) => {
        if (current) {
          setSigns(data);
          setSignError("");
        }
      })
      .catch((e) => {
        if (current) setSignError(messageOf(e));
      });
    return () => {
      current = false;
    };
  }, [details, layers.signs, signData.signs.length]);
  useEffect(() => {
    const query = matchMedia(compactQuery);
    const resize = () => setSummary(!query.matches);
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open], .tm-pop"))
        setDisplay((v) => ({ ...v, expanded: false }));
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, []);
  const locate = (x: number, y: number, scale = 3.8, name?: string, isStreet = true) => {
    drawer.current?.close();
    if (matchMedia(compactQuery).matches) setSummary(false);
    const destination = { x, y, scale, name };
    setTarget(net && name && isStreet ? streetTarget(net.streets, destination) : destination);
  };
  const focus = (id: string) => {
    const j = net?.smart_junctions.find((v) => v.id === id);
    if (j) {
      m.setJunction(id);
      setTarget({ x: j.x, y: j.y, scale: 5 });
    }
  };
  const flyTo = (id: string) => {
    drawer.current?.close();
    if (matchMedia(compactQuery).matches) setSummary(false);
    focus(id);
  };
  if (!net)
    return (
      <main className="live-map tm-loading">
        <h1>{m.netError ? "Unable to load Taza" : "Loading Taza streets…"}</h1>
        {m.netError && (
          <>
            <p role="alert">{m.netError}</p>
            <button className="tm-start" onClick={m.retry}>
              Try again
            </button>
          </>
        )}
      </main>
    );
  const mapOptions = {
    net,
    snap,
    layers,
    mode,
    signs: signData.signs,
    carStyle,
    reduced: motion.reduced,
    showFps: display.showFps,
    target,
    inset: summary ? 348 : 0,
  };
  const exploreHill = (watch = false) => {
    if (matchMedia(compactQuery).matches) setSummary(false);
    setDisplay((v) => ({ ...v, threeD: true }));
    setTarget({ ...hillExample, watch });
  };
  return (
    <main
      className={
        "live-map" +
        (expanded ? " tm-wide" : "") +
        (summary ? " tm-docked" : "") +
        (display.threeD ? " geo-active" : "")
      }
      aria-label="Taza live map"
    >
      <h1 className="sr-only">Taza traffic map</h1>
      {display.threeD ? (
        <Suspense
          fallback={
            <div className="tm-loading geo-view" role="status">
              Loading 3D map…
            </div>
          }
        >
          <GeoMap
            {...mapOptions}
            roadStudy={study}
            exploreHill={exploreHill}
            fallback={() =>
              setDisplay((v) => ({ ...v, threeD: false, tilt: true, mode: v.mode === "slope" ? "class" : v.mode }))
            }
          />
        </Suspense>
      ) : (
        <TrafficCanvas {...mapOptions} tilt={tilt} />
      )}
      <FindPlace net={net} visit={(p) => (p.id ? flyTo(p.id) : locate(p.x, p.y, 3.8, p.name, false))} />
      <Summary
        key={m.run}
        m={m}
        threeD={display.threeD}
        showDemo={() => {
          setDisplay((v) => ({ ...v, threeD: true }));
          focus(RN29);
        }}
        roadRequest={roadRequest}
        preview={preview}
        showStudy={(value) => {
          preview(value);
          if (matchMedia(compactQuery).matches) setSummary(false);
        }}
        tools={tools}
        focus={focus}
        follow={(trip) => {
          if (trip.x == null || trip.y == null) return;
          m.selectTrip(trip);
          if (matchMedia(compactQuery).matches) setSummary(false);
          setDisplay((v) => ({ ...v, threeD: true }));
          setTarget({ x: trip.x, y: trip.y, scale: 6, follow: { id: trip.id, run: m.run } });
        }}
        flyTo={flyTo}
        exploreHill={() => exploreHill(true)}
        open={summary}
        toggle={() => setSummary(!summary)}
        details={() => {
          setDetails(true);
          drawer.current?.showModal();
        }}
        locate={locate}
      />
      <MapTools
        display={display}
        motion={motion}
        update={(patch) => setDisplay((v) => ({ ...v, ...patch }))}
        signError={signError}
      />
      {motion.mode === "system" && motion.systemReduced && snap?.status === "running" && (
        <button
          type="button"
          className="tm-motion tm-float"
          onClick={() => motion.choose("smooth")}
          title="Reduced motion is on. Enable smooth vehicles for this map."
        >
          <CarFront /> Smooth vehicle motion
        </button>
      )}
      <SimulationBar m={m} />
      {!display.threeD && (
        <div className="tm-credit">
          {layers.scenery && "Illustrative buildings · "}
          <a href="https://www.openstreetmap.org/copyright" rel="noreferrer" target="_blank">
            © OpenStreetMap contributors
          </a>
        </div>
      )}
      <dialog
        ref={drawer}
        className="tm-drawer"
        aria-label="Traffic details"
        onClose={() => setDetails(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) drawer.current?.close();
        }}
      >
        <div>
          <div className="tm-between">
            <h2>Traffic details</h2>
            <button aria-label="Close traffic details" onClick={() => drawer.current?.close()}>
              <X />
            </button>
          </div>
          {details && (
            <TrafficDetails stream={m.stream} net={net} signCounts={signData.counts} flyTo={flyTo} locate={locate} />
          )}
        </div>
      </dialog>
    </main>
  );
}
