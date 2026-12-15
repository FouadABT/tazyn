# TAZYN system overview

Updated 13 December 2026.

## 1. Purpose

TAZYN Flow runs a deterministic intersection controller in two simulated settings. The original point-queue model exercises one junction. The Taza city twin uses SUMO, a street network derived from OpenStreetMap, five smart crossings, parking and emergency trips. A reviewed recording can be inspected when the city is idle.

Only the controller decides signal aspects. Staff, optimizers, language models and the network are untrusted advisors. Human approval for a simulated route change gives no permission to set a light.

All field equipment is simulated. Demonstration timings are illustrative. The [QNX validation record](../qnx/QNX_VALIDATION.md) distinguishes virtual target measurements from host runs and reports observed timing misses. Neither environment establishes field readiness or certification.

## 2. Layers

TAZYN is organised in three layers with a one-way trust relationship.

| Layer | Trust | Implemented by (today) | Role |
|---|---|---|---|
| Untrusted intelligence | Untrusted; every output is validated downstream | `services/traffic-optimizer` (`tazyn_optimizer`), `services/simulation-orchestrator` (`tazyn_orchestrator`), `services/city-api` (`tazyn_api`), `apps/command-center`, operator fault-injection, any network client | Observes, proposes timing (`REC`), requests emergency priority (`EMERG`), displays state. Never sets aspects. |
| Deterministic controller | Trusted computing base for signal safety | `edge/qnx-controller` portable C++20 core (`tazyn_controller_core`) behind a host front-end (`tazyn-controller-host`) or the QNX front-end (`tazyn-controller`, exercised in QEMU) | Runs the signal state machine, validates every inbound command, enforces clearance and timing bounds, watchdog fallback and fail-safe fault latch. |
| Simulated field equipment | n/a (simulation) | `packages/simulation-core` (`tazyn_sim.IntersectionModel`) | Consumes the aspects the controller presents and moves simulated vehicles. Stands in for detectors and signal heads. There is **no** hardware I/O driver. |

Rules that follow from the layering (see [MODULE_BOUNDARIES.md](MODULE_BOUNDARIES.md) and
[ADR-0002](../decisions/ADR-0002-safety-boundary-deterministic-controller.md)):

- Only the controller decides aspects. The optimizer's output is a `REC` line that the controller
  may reject with a stable reason code.
- Cloud and local language models inspect evidence and can request isolated experiments. They have no signal or route actuation tools.
- Loss of trustworthy input never produces a proposal: the optimizer withholds, and the controller
  watchdog moves to `FALLBACK` (fixed plan).

## 3. Products

Product names group code by domain. Only TAZYN Core, Flow, Edge, Twin and Command have code.

| Product | Scope | Status | Where in the repo |
|---|---|---|---|
| **TAZYN Core** | Shared platform: domain contracts (identifiers, provenance, tenancy records), JSON Schemas, API host | Partial. Contracts and JSON Schemas exist; platform records (Municipality, Tenant, User, ...) are type definitions only, with no persistence and no endpoints. API is an in-memory modular monolith. | `packages/domain-contracts`, `packages/event-schemas`, `services/city-api` |
| **TAZYN Flow** | Traffic signal optimisation | Implemented for standalone and city simulation with a `fixed-time` baseline and `queue-weighted` advisory strategy. | `services/traffic-optimizer`, `services/simulation-orchestrator`, `simulations/scenarios` |
| **TAZYN Edge** | Deterministic edge controller and its wire protocol | Portable host tests and QNX 8.0 virtual target validation. | `edge/qnx-controller`, `edge/protocol-adapters`, `edge/qnx-tests` |
| **TAZYN Twin** | Simulation / digital twin | Point-queue model and SUMO city twin with simulated routes and parking. | `packages/city-twin`, `packages/simulation-core`, `apps/command-center/src/views/DigitalTwin.tsx` |
| **TAZYN Command** | Operations dashboard | Four staff homes, recorded and running city views, independent comparisons and technical tools. | `apps/command-center` |
| TAZYN Transit | Public transport domain | **Documented only.** No code, no contracts. | none |
| TAZYN Roads | Road asset domain | **Documented only.** No code. (`InfrastructureAsset`/`RoadSegment` contracts exist in Core/Flow but no Roads features.) | none |
| TAZYN Environment | Environmental monitoring domain | **Documented only.** No code. | none |
| TAZYN Response | Incident / emergency response domain | **Documented only.** No code. (`Incident`/`Alert` contracts exist in Core; emergency *priority* for signals is part of Flow/Edge.) | none |
| TAZYN Utilities | Utility networks domain | **Documented only.** No code. | none |

## 4. Implemented vs planned

| Capability | Status | Evidence in code |
|---|---|---|
| Controller FSM (8 states, at most one transition per evaluation), validation of `REC`/`EMERG`, watchdog (contact loss and plan expiry), late-evaluation audit, fault latch | Implemented, host-tested | `edge/qnx-controller/src/state_machine.cpp`, `tests/test_state_machine.cpp`, `tests/test_safety_properties.cpp` |
| Wire protocol v1 (C++ and Python), golden cross-language session | Implemented, tested | `src/wire.cpp`, `edge/protocol-adapters/src/tazyn_wire/`, `packages/event-schemas/wire/v1/` |
| Host controller over stdin/stdout (`--sim`, `--realtime`) | Implemented, tested | `edge/qnx-controller/host/main_host.cpp` |
| QNX controller (`SCHED_FIFO` loop, `name_attach`/`MsgReceive`) | Built with qcc and exercised on QNX 8.0 in QEMU | `edge/qnx-controller/qnx/controller_qnx.cpp` |
| QNX TCP gateway (`tazyn-gateway`, port 7300) and `tazyn-ctl` | Built with qcc and exercised on QNX 8.0 in QEMU | `qnx/gateway_qnx.cpp`, `qnx/ctl_qnx.cpp` |
| Python `TcpTransport` for the gateway | Implemented; used by the live API session when `TAZYN_QNX_GATEWAY=host:port` is set (`open_qnx_gateway()`); tested on the virtual target | `tazyn_wire/transport.py`, `tazyn_orchestrator/runner.py`, `tazyn_api/live.py` |
| QNX preflight (host GCC `-fsyntax-only` against stub headers) | Implemented; CI job `qnx-preflight`. **Not a QNX build, not QNX evidence** | `edge/qnx-tests/preflight/` |
| Docker images and Compose file (host services: API, dashboard; Linux GCC controller build + `ctest`) | Implemented; no QNX component | `infrastructure/docker/` |
| Internal point-queue simulator, six TOML scenarios | Implemented, tested | `packages/simulation-core`, `simulations/scenarios/` |
| Optimizer strategies `fixed-time`, `queue-weighted` | Implemented, tested | `services/traffic-optimizer` |
| Independent safety monitor (Python re-check of aspects, displayed state sequence and transitions) | Implemented | `services/simulation-orchestrator/src/tazyn_orchestrator/safety_monitor.py` |
| Benchmarks (same scenario and seed per strategy) with provenance | Implemented; outputs are **modeled** results | `tazyn_orchestrator/benchmark.py`, `artifacts/benchmarks/` |
| City API (FastAPI) on `127.0.0.1:8000`, WebSocket `/ws/telemetry` | Implemented with restricted credentials on select endpoints | `services/city-api` |
| Command dashboard on `127.0.0.1:5310` | Implemented | `apps/command-center` |
| Authentication, authorisation, TLS | Operator and official credentials on selected endpoints. No general authentication or TLS. | Keep API on loopback and gateways isolated |
| Persistence (PostgreSQL + PostGIS) | **Planned** ([ADR-0007](../decisions/ADR-0007-python-fastapi-modular-monolith.md)) | Local policy and experiment files exist. No database is required. |
| SUMO adapter | Implemented ([ADR-0010](../decisions/ADR-0010-city-twin-sumo-osm.md)) | `packages/city-twin` |
| Taza road grades | SUMO models traffic on estimated slopes in live runs, comparisons and baselines ([ADR-0018](../decisions/ADR-0018-taza-road-grades.md)) | `packages/city-twin/src/tazyn_city/elevation.py`, `network.py` |
| Taza live map | MapLibre navigation, Three.js city and optional canvas views ([ADR-0017](../decisions/ADR-0017-offline-city-map.md)) | `apps/command-center/src/lib/geo` |
| MPC / RL / multi-intersection coordination | **Planned** extension points only | docstring in `strategies.py` |
| Replay data source | Read-only projection of the reviewed E11c trace | `tazyn_api/replay.py` |
| Field deployment | **Not supported.** See [DEPLOYMENT_MODEL.md](DEPLOYMENT_MODEL.md) section (c) | n/a |

## 5. High-level diagram

```mermaid
flowchart LR
  subgraph UI["Untrusted intelligence"]
    DASH["apps/command-center<br/>TAZYN Command (React)"]
    API["services/city-api<br/>tazyn_api (FastAPI)"]
    ORCH["services/simulation-orchestrator<br/>tazyn_orchestrator.Runner"]
    OPT["services/traffic-optimizer<br/>tazyn_optimizer (advisory)"]
    MON["SafetyMonitor<br/>(independent re-check, no control)"]
    WIRE["edge/protocol-adapters<br/>tazyn_wire.ControllerClient"]
  end

  subgraph DC["Deterministic controller"]
    CORE["tazyn_controller_core<br/>Controller + CommandProcessor"]
    HOSTFE["tazyn-controller-host<br/>(host front-end, implemented)"]
    QNXFE["tazyn-controller + tazyn-gateway<br/>(QNX 8.0 virtual target)"]
  end

  subgraph FE["Simulated field equipment"]
    SIM["packages/simulation-core<br/>tazyn_sim.IntersectionModel"]
  end

  DASH -->|"HTTP /api/*, WS /ws/telemetry"| API
  API -->|"/ws/city simulated traffic"| DASH
  GEO["Buildings and crossing ramps"] -->|Browser display only| DASH
  DEM["Local 30 m elevation grid"] -->|Terrain mesh| DASH
  DEM --> GRADE["Cached Taza lanes with elevations"]
  NET["Original SUMO network"] --> GRADE
  TRACE["E11c recording"] -->|read only| API
  API <-->|"City snapshots and operator decisions"| CITY["Taza SUMO city and incident history"]
  GRADE -->|KraussPS| CITY
  CITY --> WIRE
  CORE -->|state through transport| CITY
  CITY -->|observations| OPT
  API <-->|evidence and questions| AI["Cloud or local advisory AI"]
  AI -->|validated comparison| JOB["Host-only paired SUMO experiment"]
  GRADE -->|KraussPS| JOB
  JOB --> POLICY["Limits and priorities"]
  POLICY -->|ranked results| API
  API --> ORCH
  ORCH --> OPT
  ORCH --> MON
  ORCH --> WIRE
  WIRE -->|"wire protocol v1 (stdin/stdout)"| HOSTFE
  WIRE -->|"wire v1 via isolated lab gateway"| QNXFE
  HOSTFE --> CORE
  QNXFE --> CORE
  CORE -->|"aspects in STATE line"| ORCH
  ORCH -->|"aspects for the step"| SIM
  SIM -->|"queues, detector rates"| ORCH
```

The host-only experiment has a dedicated controller factory. It cannot use city gateways. The city and single-junction exercises share controller logic and maintain separate runs.

## 6. Related documents

- [Command workflow](../product/COMMAND.md), [coordination](EMERGENCY.md) and [intelligence](INTELLIGENCE.md).

- [COMPONENT_DIAGRAM.md](COMPONENT_DIAGRAM.md): components, interfaces, controller state machine.
- [DATA_FLOW.md](DATA_FLOW.md): per-step data flow, emergency and watchdog sequences, provenance.
- [DEPLOYMENT_MODEL.md](DEPLOYMENT_MODEL.md): dev host, QEMU/QNX target, future field model.
- [MODULE_BOUNDARIES.md](MODULE_BOUNDARIES.md): modules, owners, dependency rules, safety classes.
- [EVENT_CONTRACTS.md](EVENT_CONTRACTS.md): identifiers, time, versioning, wire protocol v1.
- [GLOSSARY.md](GLOSSARY.md): terms.
- [Architecture decision records](../decisions/README.md).
- Safety: [SAFETY_BOUNDARIES.md](../safety/SAFETY_BOUNDARIES.md) (invariants INV-1..INV-10),
  [THREAT_MODEL.md](../safety/THREAT_MODEL.md).
- QNX: [QNX_SETUP.md](../qnx/QNX_SETUP.md), [QNX_BUILD.md](../qnx/QNX_BUILD.md),
  [QNX_QEMU.md](../qnx/QNX_QEMU.md), [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md).
- Product scope: [MVP_SCOPE.md](../product/MVP_SCOPE.md),
  [FUTURE_MODULES.md](../product/FUTURE_MODULES.md).
