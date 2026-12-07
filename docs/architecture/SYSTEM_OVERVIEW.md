# TAZYN system overview

Status: describes the repository as of 2026-12-06. Statements are derived from the code;
anything not implemented is labelled **planned** or **not implemented**.

## 1. Purpose

TAZYN is a smart-city software platform in early development. The only implemented product
slice is a **single simulated four-way intersection** (two conflicting signal groups, `NS` and
`EW`) used to demonstrate one architectural idea:

> Untrusted "intelligence" (optimizers, operators, networks) may only *propose*. A small,
> deterministic controller validates every proposal against fixed safety rules and is the only
> component that decides signal aspects.

What the MVP is **not**:

- It is not connected to, and does not support, real traffic equipment. All traffic data is
  produced by the internal simulator (`packages/simulation-core`).
- It is not certified for any safety standard. Timing values in
  [`demo_intersection.conf`](../../edge/qnx-controller/config/demo_intersection.conf) are
  illustrative demo values, not engineered signal timings.
- The QNX front-end (`edge/qnx-controller/qnx/`) is written against the QNX SDP 8.0
  documentation but has **not** been compiled with `qcc` or run on a QNX target. QNX SDP 8.0 is
  not installed on the development machine. Its three sources pass a host-GCC syntax check
  against hand-written stub headers (`edge/qnx-tests/preflight/`), which is **not** a QNX build.
  All verified execution so far is **host** builds: clang 22 on Windows (all host tests pass) and
  GCC on Ubuntu 24.04 in Docker (controller `ctest` 4 of 4 pass).

## 2. Layers

TAZYN is organised in three layers with a one-way trust relationship.

| Layer | Trust | Implemented by (today) | Role |
|---|---|---|---|
| Untrusted intelligence | Untrusted; every output is validated downstream | `services/traffic-optimizer` (`tazyn_optimizer`), `services/simulation-orchestrator` (`tazyn_orchestrator`), `services/city-api` (`tazyn_api`), `apps/command-center`, operator fault-injection, any network client | Observes, proposes timing (`REC`), requests emergency priority (`EMERG`), displays state. Never sets aspects. |
| Deterministic controller | Trusted computing base for signal safety | `edge/qnx-controller` portable C++20 core (`tazyn_controller_core`) behind a host front-end (`tazyn-controller-host`) or the QNX front-end (`tazyn-controller`, not yet built) | Runs the signal state machine, validates every inbound command, enforces clearance and timing bounds, watchdog fallback and fail-safe fault latch. |
| Simulated field equipment | n/a (simulation) | `packages/simulation-core` (`tazyn_sim.IntersectionModel`) | Consumes the aspects the controller presents and moves simulated vehicles. Stands in for detectors and signal heads. There is **no** hardware I/O driver. |

Rules that follow from the layering (see [MODULE_BOUNDARIES.md](MODULE_BOUNDARIES.md) and
[ADR-0002](../decisions/ADR-0002-safety-boundary-deterministic-controller.md)):

- Only the controller decides aspects. The optimizer's output is a `REC` line that the controller
  may reject with a stable reason code.
- Language models or agents never produce actuation commands. No LLM is used at runtime in this
  repository.
- Loss of trustworthy input never produces a proposal: the optimizer withholds, and the controller
  watchdog moves to `FALLBACK` (fixed plan).

## 3. Products

Product names group code by domain. Only TAZYN Core, Flow, Edge, Twin and Command have code.

| Product | Scope | Status | Where in the repo |
|---|---|---|---|
| **TAZYN Core** | Shared platform: domain contracts (identifiers, provenance, tenancy records), JSON Schemas, API host | Partial. Contracts and JSON Schemas exist; platform records (Municipality, Tenant, User, ...) are type definitions only, with no persistence and no endpoints. API is an in-memory modular monolith. | `packages/domain-contracts`, `packages/event-schemas`, `services/city-api` |
| **TAZYN Flow** | Traffic signal optimisation | Implemented for one simulated intersection: `fixed-time` baseline and `queue-weighted` advisory strategy. | `services/traffic-optimizer`, `services/simulation-orchestrator`, `simulations/scenarios` |
| **TAZYN Edge** | Deterministic edge controller and its wire protocol | Portable core + host front-end implemented and tested. QNX front-end, gateway and CLI written, **not compiled with `qcc` or run** (host-GCC preflight syntax check only). | `edge/qnx-controller`, `edge/protocol-adapters`, `edge/qnx-tests` |
| **TAZYN Twin** | Simulation / digital twin | Internal deterministic point-queue simulator and an SVG "Digital Twin" dashboard view of the one intersection. No geodata, no SUMO (planned, [ADR-0005](../decisions/ADR-0005-simulation-engine.md)). | `packages/simulation-core`, `apps/command-center/src/views/DigitalTwin.tsx` |
| **TAZYN Command** | Operations dashboard | Implemented as a local React dashboard with five tabs (Overview, Digital Twin, Optimization, Safety & Diagnostics, Benchmarks). | `apps/command-center` |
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
| QNX controller (`SCHED_FIFO` loop, `name_attach`/`MsgReceive`) | Written, **not compiled with `qcc`, not run** (host-GCC preflight syntax check only) | `edge/qnx-controller/qnx/controller_qnx.cpp` |
| QNX TCP gateway (`tazyn-gateway`, port 7300) and `tazyn-ctl` | Written, **not compiled with `qcc`, not run** (host-GCC preflight syntax check only) | `qnx/gateway_qnx.cpp`, `qnx/ctl_qnx.cpp` |
| Python `TcpTransport` for the gateway | Implemented; used by the live API session when `TAZYN_QNX_GATEWAY=host:port` is set (`open_qnx_gateway()`); **not yet verified against a real QNX target** | `tazyn_wire/transport.py`, `tazyn_orchestrator/runner.py`, `tazyn_api/live.py` |
| QNX preflight (host GCC `-fsyntax-only` against stub headers) | Implemented; CI job `qnx-preflight`. **Not a QNX build, not QNX evidence** | `edge/qnx-tests/preflight/` |
| Docker images and Compose file (host services: API, dashboard; Linux GCC controller build + `ctest`) | Implemented; no QNX component | `infrastructure/docker/` |
| Internal point-queue simulator, six TOML scenarios | Implemented, tested | `packages/simulation-core`, `simulations/scenarios/` |
| Optimizer strategies `fixed-time`, `queue-weighted` | Implemented, tested | `services/traffic-optimizer` |
| Independent safety monitor (Python re-check of aspects, displayed state sequence and transitions) | Implemented | `services/simulation-orchestrator/src/tazyn_orchestrator/safety_monitor.py` |
| Benchmarks (same scenario and seed per strategy) with provenance | Implemented; outputs are **modeled** results | `tazyn_orchestrator/benchmark.py`, `artifacts/benchmarks/` |
| City API (FastAPI) on `127.0.0.1:8000`, WebSocket `/ws/telemetry` | Implemented; **no authentication** | `services/city-api` |
| Command dashboard on `127.0.0.1:5310` | Implemented | `apps/command-center` |
| Authentication, authorisation, TLS | **Not implemented** | Gateway and API document "no auth" |
| Persistence (PostgreSQL + PostGIS) | **Planned** ([ADR-0007](../decisions/ADR-0007-python-fastapi-modular-monolith.md)) | none; all state is in memory |
| SUMO adapter | **Planned** ([ADR-0005](../decisions/ADR-0005-simulation-engine.md)) | none |
| Maps (MapLibre), 3D (Three.js) | **Deferred** ([ADR-0008](../decisions/ADR-0008-frontend-stack.md)) | none |
| MPC / RL / multi-intersection coordination | **Planned** extension points only | docstring in `strategies.py` |
| Replay data source | Enum value only (`DataSource.REPLAY`); no replay implementation | `tazyn_contracts/common.py` |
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
    QNXFE["tazyn-controller + tazyn-gateway<br/>(QNX front-end, not compiled with qcc yet)"]
  end

  subgraph FE["Simulated field equipment"]
    SIM["packages/simulation-core<br/>tazyn_sim.IntersectionModel"]
  end

  DASH -->|"HTTP /api/*, WS /ws/telemetry"| API
  API --> ORCH
  ORCH --> OPT
  ORCH --> MON
  ORCH --> WIRE
  WIRE -->|"wire protocol v1 (stdin/stdout)"| HOSTFE
  WIRE -.->|"wire protocol v1 (TCP 7300), TAZYN_QNX_GATEWAY, never run"| QNXFE
  HOSTFE --> CORE
  QNXFE --> CORE
  CORE -->|"aspects in STATE line"| ORCH
  ORCH -->|"aspects for the step"| SIM
  SIM -->|"queues, detector rates"| ORCH
```

Dashed edge: code exists on both sides and the API can select it, but the path has never been
executed against a QNX target (see [DEPLOYMENT_MODEL.md](DEPLOYMENT_MODEL.md)).

## 6. Related documents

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
