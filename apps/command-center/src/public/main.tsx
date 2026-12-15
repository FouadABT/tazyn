import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Activity, ArrowRight, CircleParking, ChevronDown, ChevronUp, Cpu, Map as MapIcon, MapPin,
  Pause, Play, RotateCcw, Route, Siren, Sparkles, TrafficCone, Video, X } from "lucide-react";
import type { CityNetwork, CitySnapshot } from "../lib/city";
import { RN29, readableState, shortName, type Recording } from "../lib/mobility";
import "@fontsource-variable/manrope";
import "./demo.css";

const DemoMap = lazy(() => import("./DemoMap"));
const DemoRoads = lazy(() => import("./DemoRoads"));
const links = [
  ["city","City map",MapIcon],
  ["qnx","QNX replay",Cpu],
  ["roads","Road lab",Route],
] as const;
type Page = (typeof links)[number][0];
type Traffic = { source: string; intervalMs: number; samples: CitySnapshot[] };
const page = ():Page => links.find(([k]) => k === location.hash.slice(1))?.[0] ?? "city";
const offline = "The recording could not be loaded. Please refresh to try again.";
function useFile<T>(name: string) {
  const [result, setResult] = useState<{data?:T; error?:string}>({});
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/data/" + name + ".json", {signal:ctrl.signal}).then(async r => {
      if (!r.ok) throw Error(offline);
      return await r.json() as T;
    }).then(data => setResult({data})).catch(() => {
      if(!ctrl.signal.aborted) setResult({error:offline});
    });
    return () => ctrl.abort();
  }, [name]);
  return result;
}
function usePlay(count:number, interval:number, blocked:boolean, start=0) {
  const [i, seek] = useState(start);
  const [speed,setSpeed] = useState(1);
  const [play,setPlay] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const playing = play && !blocked && count>1;
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {if(!document.hidden) seek(p => (p+1)%count)},interval/speed);
    return () => window.clearInterval(id);
  }, [count,playing,interval,speed]);
  return {i,seek,play,playing,setPlay,speed,setSpeed,count};
}
function Transport({p,clock}:{p: ReturnType<typeof usePlay>; clock:string}) {
  return <div className="pd-player">
    <button className="pd-toggle" aria-label={p.play?"Pause playback":"Play recording"} onClick={()=>p.setPlay(!p.play)}>
      {p.play?<Pause size={17} fill="currentColor"/>:<Play size={17} fill="currentColor"/>}
    </button>
    <button className="pd-plain" aria-label="Restart recording" onClick={()=>p.seek(0)}><RotateCcw size={17}/></button>
    <time>{clock}</time>
    <input type="range" aria-label="Recording time" value={p.i} aria-valuetext={clock} min={0} max={p.count-1}
      onChange={e=>{p.setPlay(false); p.seek(e.currentTarget.valueAsNumber)}}/>
    <select value={p.speed} onChange={e=>p.setSpeed(Number(e.target.value))} aria-label="Playback speed">
      {[.5,1,2].map(n=><option key={n} value={n}>{n}×</option>)}</select>
  </div>
}
function Waiting({error}:{error?:string}) {
  return <div role="status" className="pd-loading"><img src="/favicon.svg" width="40" alt=""/>{error || "Loading Taza…"}
    {error && <button onClick={()=>location.reload()}>Reload</button>}</div>
}
function Signal({ns,ew}:{ns?:string;ew?:string}){
  const direction = (label:string,v?:string)=>{
    const value = ({R:"Red",Y:"Yellow",G:"Green"} as Record<string,string>)[v??""] || "—";
    return <div><span>{label}</span><strong><i className={"pd-bulb "+value}/>{value}</strong></div>
  }
  return <div className="pd-signal">{direction("North–south",ns)}{direction("East–west",ew)}</div>
}
function City({blocked}:{blocked:boolean}){
  const net=useFile<CityNetwork>("network"), recording=useFile<Traffic>("traffic");
  const [focus,setFocus]=useState(RN29);
  const [expanded,setExpanded]=useState(()=>window.innerWidth>=800);
  const [parking,setParking]=useState(false);
  const p=usePlay(recording.data?.samples.length??0,recording.data?.intervalMs??1000,blocked,20);
  const frame=recording.data?.samples[p.i]?.frame;
  if (!net.data||!frame) return <Waiting error={net.error||recording.error}/>;
  const signal=frame.signals.find(s=>s.id===focus), c=signal?.controller;
  const {stats}=frame;
  const spaces=frame.parking.areas.map(a=>({...a, area:net.data?.parking.find(l=>l.id===a.id),free:Math.max(0,a.capacity-a.occupied-a.heading)}));
  return <main className="pd-city">
    <div className="pd-world"><DemoMap net={net.data} frame={frame} active={!blocked} focusId={focus}
      playing={p.playing} speed={p.speed} onSelect={setFocus}/></div>
    <section className="pd-overlay">
      <button className="pd-intro" onClick={()=>setExpanded(!expanded)} aria-expanded={expanded}>
        <span><span className="pd-caption"><MapPin size={14}/> Taza, Morocco</span>
          <strong>{expanded?"Traffic in Taza":stats.on_network+" vehicles"}</strong></span>
        {expanded?<ChevronUp/>:<ChevronDown/>}
      </button>
      {expanded && <div className="pd-details">
        <div className="pd-stats">
          <div><b>{stats.on_network}</b>Vehicles</div><div><b>{stats.stopped}</b>Stopped</div>
          <div><b>{Math.round(stats.mean_speed_kmh)}</b>Avg km/h</div>
        </div>
        <div className="pd-segment">
          <button aria-pressed={!parking} onClick={()=>setParking(false)}><TrafficCone/>Signals</button>
          <button aria-pressed={parking} onClick={()=>setParking(true)}><CircleParking/>Parking</button>
        </div>
        {parking ? <>
          <div className="pd-between"><strong>Available spaces</strong><span>Modeled</span></div>
          <div className="pd-lots">{spaces.map(s=><div key={s.id}><span>{s.area?.name ?? s.id}</span><b>{s.free} / {s.capacity}</b></div>)}</div>
          <p>Includes {frame.parking.heading} vehicles already on their way.</p>
        </> : <>
          <label className="pd-location">Intersection
            <select aria-label="Intersection" value={focus} onChange={e=>setFocus(e.target.value)}>
              {net.data.smart_junctions.map(j=><option key={j.id} value={j.id}>{shortName(j.name)}</option>)}
            </select>
          </label>
          <Signal ns={c?.ns} ew={c?.ew}/>
          <div className="pd-between"><span>Vehicles waiting</span><b>{signal?.queue??"—"}</b></div>
          <a className="pd-more" href="#qnx"><Siren size={17}/>See ambulance priority<ArrowRight size={17}/></a>
        </>}
        <div className="pd-source"><Activity size={14}/>Recorded simulation · Host controllers</div>
      </div>}
    </section>
    <div className="pd-bottom"><span>Simulation</span><Transport p={p} clock={frame.clock}/></div>
  </main>
}
function RouteTrace({net,replay,index}:{net:CityNetwork; replay:Recording; index:number}) {
  const xy=useMemo(()=>replay.samples.map(s=>s.ambulances[0]).map(a=>a?.x!=null&&a.y!=null?[a.x,-a.y]:null),[replay]);
  const streets=useMemo(()=>net.streets.filter(s=>s.p.some((x,i)=>i%2===0&&Math.abs(x-7749)<820&&Math.abs(s.p[i+1]!-4550)<680))
    .map(s=>"M"+s.p.join(" ")).join(""),[net]);
  const head=xy[index], marker=net.smart_junctions.find(j=>j.id===RN29)!;
  const points=xy.filter(Boolean).join(" ");
  return <svg className="pd-track" viewBox="7400 -4860 670 632" role="img" aria-label="Recorded ambulance route at RN29 and Rue Anoual">
    <g transform="scale(1,-1)" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={streets} stroke="#ccdcd8" strokeWidth="11"/><path d={streets} stroke="white" strokeWidth="8"/>
    </g>
    <polyline points={points} fill="none" stroke="#7ab6ad" strokeWidth="6" strokeDasharray="7 7"/>
    <polyline points={xy.slice(0,index+1).filter(Boolean).join(" ")} strokeLinejoin="round" fill="none" stroke="#087668" strokeWidth="7"/>
    <g transform={"translate("+marker.x+" "+(-marker.y)+")"}>
      <circle r="23" stroke="#087668" strokeWidth="2" fill="#08766824"/><circle r="10" fill="#087668" stroke="white" strokeWidth="3"/>
      <rect x="-96" y="-68" width="192" height="38" rx="10" fill="#10383a"/><text y="-43" textAnchor="middle" fontWeight="800" fontSize="17" fill="white">RN29 × Rue Anoual</text>
    </g>
    {head&&<g transform={"translate("+head.join(" ")+")"}><circle fill="#d84444" stroke="#fff" strokeWidth="4" r="18"/>
      <path d="M-9 0H9M0 -9V9" strokeWidth="6" stroke="white"/></g>}
  </svg>
}
function Qnx({blocked}:{blocked:boolean}){
  const net=useFile<CityNetwork>("network"), replay=useFile<Recording>("replay");
  const p=usePlay(replay.data?.samples.length??0,500,blocked,56);
  const row=replay.data?.samples[p.i], signal=row?.signals[RN29];
  const [insight,setInsight]=useState(false);
  if (!row||!net.data||!replay.data||!signal) return <Waiting error={net.error||replay.error}/>;
  const samples=replay.data.samples;
  const requested=samples.findIndex(s=>s.signals[RN29]?.preempt==="EW");
  const cleared=samples.findIndex((s,k)=>k>requested&&s.signals[RN29]?.preempt==="none");
  const moments=[["Dispatched",samples.findIndex(s=>s.ambulances.length>0)],["Priority accepted",requested],
    ["Priority released",cleared],["Arrived",samples.findIndex(s=>s.ambulances[0]?.status==="arrived")]] as const;
  return <main className="pd-case"><div className="pd-wrap">
    <div className="pd-caption"><Cpu size={16}/> Recorded on QNX 8.0 · QEMU</div>
    <h1>Ambulance priority</h1>
    <p>Follow a simulated ambulance through RN29. Select an event to inspect the controller’s decision.</p>
    <div className="pd-grid">
      <div className="pd-box pd-mapbox"><div className="pd-trace">
        <RouteTrace net={net.data} replay={replay.data} index={p.i}/>
        <span className="pd-chip"><Siren size={16}/>{row.ambulances[0]?.status??"Standby"}</span>
        <a className="pd-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
      </div><Transport p={p} clock={row.clock}/></div>
      <section className="pd-box pd-inspect">
        <div className="pd-between"><strong>RN29 × Rue Anoual</strong><span className="pd-small">E11c</span></div>
        <Signal ns={signal.ns} ew={signal.ew}/>
        <div className="pd-status">{readableState(signal.state)} · {signal.preempt==="EW"?"Priority active":"No priority"}</div>
        <div className="pd-events">{moments.map(([label,k],n)=>k>=0&&<button key={label}
          aria-pressed={p.i>=k && p.i<(moments[n+1]?.[1]??samples.length)}
          onClick={()=>{p.seek(k);p.setPlay(false)}}><span>{label}</span><time>{samples[k]?.clock}</time></button>)}</div>
        <button className="pd-ai" onClick={()=>setInsight(!insight)} aria-expanded={insight}>
          <Sparkles size={17}/>Did priority save time? {insight?<ChevronUp size={16}/>:<ChevronDown size={16}/>}
        </button>
        {insight && <div className="pd-answer">
          <b>Recorded AI analysis · Qwen3-4B</b>
          <p>The light was already green. QNX held east–west priority from 07:02:22 to 07:02:49. That’s 27 seconds of priority. We’d need a matching trip without priority to measure any time saved.</p>
        </div>}
      </section>
    </div>
    <p className="pd-note">Replay E11c · Five virtualized controllers · 50 ms target period. The city map uses a separate host simulation. All traffic is modeled.</p>
  </div></main>
}
function Film({close}:{close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=ref.current;d?.showModal();return()=>d?.close()},[]);
  return <dialog ref={ref} className="pd-film" onCancel={close} aria-label="Hardware demo" onClick={e=>{if(e.target===e.currentTarget)close()}}>
    <div><div className="pd-between"><strong>QNX 8.0 + ESP32</strong><button className="pd-plain" aria-label="Close video" onClick={close}><X/></button></div>
      <video controls autoPlay muted playsInline preload="metadata" src="/tabletop.mp4" aria-label="Captioned recording of the Taza simulation and tabletop electronics"/>
      <p>Recorded lab demonstration · Simulated traffic and physical tabletop LEDs and servo. This silent clip includes on-screen explanations.</p>
    </div>
  </dialog>
}
function App(){
  const [tab,setTab]=useState(page),[film,setFilm]=useState(false);
  useEffect(()=>{const update=()=>setTab(page());window.addEventListener("hashchange",update);return()=>window.removeEventListener("hashchange",update)},[]);
  return <div className="pd-app">
    <header className="pd-head">
      <a href="#city" className="pd-brand"><img src="/favicon.svg" alt=""/>TAZYN <span>Flow</span></a>
      <nav aria-label="Explore TAZYN">{links.map(([key,name,Icon])=>
        <a key={key} aria-current={key===tab?"page":undefined} href={"#"+key}><Icon size={18}/>{name}</a>)}</nav>
      <button className="pd-watch" onClick={()=>setFilm(true)}><Video size={18}/>Hardware demo</button>
    </header>
    <div className="pd-body"><Suspense fallback={<Waiting/>}>
      {tab==="city"?<City blocked={film}/>:tab==="qnx"?<Qnx blocked={film}/>:<DemoRoads/>}
    </Suspense></div>
    {film && <Film close={()=>setFilm(false)}/>}
  </div>
}
createRoot(document.getElementById("root")!).render(<App/>);
