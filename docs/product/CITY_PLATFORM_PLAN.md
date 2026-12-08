# TAZYN City — plan for the Taza city twin (2026-12-06 → 2026-12-15)

Goal set by the maintainer on 2026-12-06: model the **whole urban city of Taza** — all streets, traffic by
time of day with rush hours, incidents (blocked road, accident), a city-wide sensor network, parking
management and sign recommendations — with TAZYN's QNX controller at the core.

**Scope honesty.** In nine days this produces a working **simulation prototype** of each module on one
dashboard. It is not a deployable city system: sensors, parking and signals are simulated, traffic volumes
are assumed (no public urban counts for Taza), and sign recommendations are rule-based suggestions for
review, not a legal traffic-engineering study. The hackathon entry stays "TAZYN Flow on QNX"; the city twin
is the stage it runs on.

## Modules

| Module | What it does (prototype) | Real / assumed / simulated | Acts on anything? |
|---|---|---|---|
| City twin | All 553 directional km of Taza streets in SUMO, seeded demand per hour | map **real** (OSM), demand **assumed** | no |
| Smart signals | 5 crossroads, each run by a TAZYN controller (one on QNX) via the wire protocol | signals **simulated** | only the controller decides aspects |
| Sensor network | virtual loop/lane detectors on smart-junction approaches, avenues, city entries, parking; health + failure injection | **simulated** | no (feeds advice) |
| Incidents | inject accident / closed lane / closed street at a time; detect from sensor data; advise rerouting and timing changes | **simulated** | advisory only |
| Parking | parking zones in the centre (OSM + assumed capacities), occupancy, search traffic, guidance advice | capacities **assumed** | advisory only |
| Signage advisor | per street / junction: speed-limit, priority/stop/yield/roundabout, one-way consistency, missing-data flags | rules + map; **suggestions** | advisory only |
| Command dashboard | city map with layers (speed, signals, sensors, incidents, parking, signs), 24-hour replay | — | operator UI |

## Done so far

| Date | Delivered |
|---|---|
| Dec 6 | ✅ QNX 8.0 build and on-target run on QEMU (evidence E1–E9). SUMO city twin: Taza network (10,064 edges, 3,331 junctions), 5 smart junctions snapped ≤ 7.4 m, assumed 24 h profile, tests, ADR-0010 |
| Dec 7 | ✅ Live dashboard (2.5D map, lanes/speed views, street level); six vehicle types (assumed mix); parking areas with guidance and occupancy (real locations, assumed capacities); population estimate layer; road-sign layer (9 mapped crossings, 1,620 rule-based suggestions); AI agents with MCP tools (ADR-0011), Claude call awaiting an API key. Official rules verified; repo identity set to the maintainer's FouadABT account (no remote repository created yet) |

## Plan to submission (revised 2026-12-07 against the official rules)

The plan follows the judging rules in [SUBMISSION_CHECKLIST.md](../hackathon/SUBMISSION_CHECKLIST.md):
judges may score from the **video and description alone**, the video must show the project **running on
QNX** and only what really works, and ties are broken by **Technological Implementation**. So the QNX path
inside the city comes first, and the last three days belong to packaging.

| Date | Deliverable | Judging criterion it serves | Done when |
|---|---|---|---|
| Dec 7 (rest) | **Smart-signal bridge, host:** TraCI ↔ one TAZYN controller per smart junction over wire protocol v1; SUMO lane detectors on each approach → optimizer → controller; SUMO only *displays* the controller's aspects | Technological Implementation | the 5 Taza crossroads switch by TAZYN controllers in a live run; tests pass |
| Dec 8 | **QNX inside the city:** junction `taza-1` driven by the controller on the QNX 8.0 QEMU target through `tazyn-gateway` (TCP 7300); per-junction safety monitor; dashboard marks which junction runs on QNX; fixed-time vs adaptive city comparison (modeled) | Technological Implementation, Design | evidence E10 recorded (log + screenshot); 0 monitor violations |
| Dec 9 | **Incidents and sensors:** inject an accident / closed street at a chosen time; detectors flag the jam; rerouting advice; detector failure → controller FALLBACK shown on the QNX junction | Potential Impact (why real time) | scenario reproducible from one command; safety review of the bridge |
| Dec 10 | **QNX-specific depth (bonus "Best Use of QNX-specific Technologies"):** QNX resource manager exposing junction status (e.g. `cat /dev/tazyn/status`), QNX timing stats on the dashboard; real Claude agent answer verified (needs the maintainer's `.env`) | Best Use bonus, Innovation & AI Creativity | resource manager runs on the target; evidence E11 |
| Dec 11 | **Feature freeze.** README with QNX version / target / toolchain and quick start; "Evidence of QNX use" section listing files, functions and logs; secret scan; licence check (QNX §4.6 on publishing timings); commit; **create the public repo `FouadABT/tazyn` and push, with maintainer approval** | Stage 1 pass, Technological Implementation | fresh clone builds and runs from the README |
| Dec 12 | **Video:** script (problem → Taza → QNX controller → AI advises, QNX decides → incident → fallback → impact), full-screen recording with the QNX terminal visible, no third-party logos or music, under 3 minutes | all four | public YouTube link, 2:45 or less |
| Dec 13 | **Devpost text** (saved as draft), screenshots; optional Codelab "QNX 8.0 QEMU target under WSL2" (only one bonus can be won); rehearsal from a fresh clone so everything in the video works | Design, Potential Impact | draft complete |
| Dec 14 | **Submit** (target 19:00 UTC, one day early) | — | Devpost shows "Submitted" |
| Dec 15 | Buffer only. Hard deadline **14:00 ET = 19:00 UTC = 20:00 Morocco** | — | — |

Dec 7–11 are broken down step by step in [QNX_CITY_INTEGRATION_PLAN.md](QNX_CITY_INTEGRATION_PLAN.md).
**Revised 2026-12-08:** no hardware; sensing-ready contract, bottleneck engine and multi-city —
the current day plan is in [SENSING_AND_SCALE_PLAN.md](SENSING_AND_SCALE_PLAN.md).

**Cut order if a day slips:** Codelab → resource manager → incident rerouting advice → signage/parking
polish. **Never cut:** a city junction on QNX, the safety fallback demo, README build steps, the video, the
description.

**Maintainer actions:** click "Join hackathon" on Devpost; create `.env` with a new Anthropic key; read the
QNX licence §4.6; approve the first commit and the public repository.
