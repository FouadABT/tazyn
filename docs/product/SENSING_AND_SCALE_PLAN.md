# Sensing-ready, multi-city TAZYN (decided 2026-12-08)

**Maintainer direction (2026-12-08).** No hardware for the hackathon: build in software and simulation,
but **ready for real capture devices**. TAZYN's purpose is the big picture of a city's traffic: see
everything, find and solve bottlenecks, help the city manage. Taza is the proof of concept; the product must
**expand quickly to other cities**. Local authorities have expressed interest (verbal, not yet written).

## Principle: one data contract, three sources

Every sensor reading, simulated or real, uses **the same contract**. Only the `source` changes.

| Source | What produces it | When |
|---|---|---|
| `simulated` | SUMO "virtual cameras" and detectors in the city twin | now (hackathon) |
| `replay` | recorded observation files, replayed at any speed | now (tests, demos) |
| `live` | a real camera node: video → vehicle detector → tracker → counting zones → aggregated observations | after the hackathon, with permission |

Because the dashboard, optimizer, AI agents and controllers only see the contract, replacing a virtual camera
with a real one changes **no downstream code**. A contract test proves a live payload validates exactly like a
simulated one.

```mermaid
flowchart LR
  subgraph Sources
    SIM["SUMO virtual cameras (simulated)"]
    REP["Recorded files (replay)"]
    LIVE["Camera node: detector + tracker (live, later)"]
  end
  SIM --> ING["Observation ingest (validate, label source, reject stale)"]
  REP --> ING
  LIVE --> ING
  ING --> STORE["City state + history"]
  STORE --> BN["Bottleneck engine"]
  STORE --> OPT["Optimizer (advisory)"]
  STORE --> AG["AI agents via MCP (advisory)"]
  STORE --> UI["Command dashboard"]
  OPT -- "REC" --> CTRL["TAZYN controllers on QNX (decide)"]
```

### The camera observation (what a real AI camera will send)

Per camera, per interval (e.g. every 10 s): camera id and city; interval start/end (UTC); counting zones
(approach/lane) with **counts by class** (car, taxi, motorcycle, van, truck, bus, bicycle, pedestrian),
mean speed, queue length, occupancy; detected events (stopped vehicle, wrong-way, blocked lane,
illegal parking); detector confidence; health (ok / degraded / offline); `source`.
**Counts only: no images, no faces, no number plates** leave the camera node by default.

It extends the existing contracts (`TrafficObservation`, `Sensor` with kind `camera_count`, `Incident`,
`DataSource`) in `packages/domain-contracts`, with JSON Schemas regenerated, as AGENTS.md requires.

### Safety

Camera data is **untrusted input**, like the optimizer: validated, rejected when stale or low-confidence,
and used only as detector input or advice. The QNX controllers still decide every signal aspect and fall back
to fixed timing when observations stop.

## Big picture of the city

| Feature | What the operator gets |
|---|---|
| City overview | network speed, vehicles on the network, stopped vehicles, incidents, parking occupancy, per district |
| **Bottleneck engine** | streets and crossroads ranked by delay over the day, with the time windows and the likely cause (signal capacity, lane drop, parking search, incident), and a suggested action; recurring vs one-off |
| Camera layer | every (virtual) camera on the map, its counts by vehicle type, health |
| AI agents | new MCP tools: `bottlenecks`, `camera_counts`; still advisory only |

## Expand to other cities

A city is a folder: `simulations/cities/<slug>/city.toml` (name, area, smart crossroads, demand
assumptions) + the OpenStreetMap extract. `python tools/tazyn.py city fetch-osm <slug>` and
`city build <slug>` produce the twin; nothing in the code names Taza. Proof for the hackathon: a **second
Moroccan city** built with the same commands (stretch goal).

## Plan to submission (replaces the Dec 8–11 rows of the earlier plans)

| Date | Deliverable |
|---|---|
| ✅ Dec 8 | Smart-signal bridge on host: the 5 Taza crossroads switch by TAZYN controllers; conflict-validated signal-group maps ([QNX_CITY_INTEGRATION_PLAN.md](QNX_CITY_INTEGRATION_PLAN.md) phase 1) |
| Dec 9 | Crossroads on the **QNX 8.0 target** (evidence E10); **camera observation contract** + SUMO virtual cameras at the 5 crossroads and city entries, feeding the optimizer and the dashboard camera layer |
| Dec 10 | **Bottleneck engine** + city overview; incidents (accident / closed street) and the fallback demos on QNX (E11); agent tools `bottlenecks`, `camera_counts` |
| Dec 11 | `live` ingest endpoint accepting the same contract (+ contract test); **table-top crossroad with the ESP32 kit** ([TABLETOP_ESP32.md](../hackathon/TABLETOP_ESP32.md), first live source); second city (stretch); README; safety review; **feature freeze** |
| Dec 12 | Video |
| Dec 13 | Devpost text; fresh-clone rehearsal; repository public |
| Dec 14 | Submit |

**Cut order:** second city → ESP32 table-top → QNX supervisor / resource manager → incident rerouting advice → five QNX
crossroads (keep at least one). **Never cut:** a crossroad on QNX, the camera contract with virtual cameras,
the bottleneck view, the fallback demo.

## After the hackathon: real cameras

- **Detector licence.** Ultralytics YOLO (YOLOv8/YOLO11) is **AGPL-3.0**: a commercial product must either
  publish its whole source under AGPL-3.0 or buy an Ultralytics Enterprise Licence. Apache-2.0 alternatives
  (e.g. YOLOX, RT-DETR's original implementation) must be verified before use. Decide before writing the
  camera node.
- **Where it runs.** On an edge box next to the camera (GPU), sending only counts. QNX can host the
  controller and, later, vision (OpenCV is documented for QNX; an ONNX runtime on QNX 8.0 is not confirmed).
- **Law.** In Morocco, video capture of identifiable people falls under **Law 09-08**, and video-surveillance
  installations require **prior authorisation from the CNDP**. Counting-only processing at the edge, no
  storage of images, faces or plates, and an authorisation request with the city are the default.
- **Real data from the city** would replace assumptions: traffic counts, signal timing plans, existing camera
  locations, parking capacities, accident locations.
