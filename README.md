# TAZYN — Urban Intelligence Platform

*Cities that think. Systems that respond.*

TAZYN is an early-stage smart-city platform. This repository holds the first product slice,
**TAZYN Flow**: a deterministic, safety-bounded traffic-signal controller with an adaptive (but strictly
advisory) optimizer, a reproducible simulation environment and the **TAZYN Command** operations dashboard.
The controller is built to run on **QNX 8.0** (TAZYN Edge) and to be fully testable on any development host.

> **Research prototype.** Traffic and road closures are simulated. A physical USB model can mirror one junction. TAZYN is not certified and must **never** be connected
> to public traffic-signal equipment. Passing tests are not certification; QNX does not make an application safe by itself.

**Hackathon entry:** *TAZYN Flow — Real-Time Adaptive Traffic Intelligence Powered by QNX* (QNX Global Hackathon,
Automotive & Mobility). Status: [docs/hackathon/SUBMISSION_CHECKLIST.md](docs/hackathon/SUBMISSION_CHECKLIST.md).

## Explore Taza

Open the [Command guide](docs/product/COMMAND.md) to start the dashboard, inspect an ambulance recording, run a new Taza simulation, configure local AI or test a detour. The operator, city official, planner and engineer see the same city from different starting points. All four views use simulated data.

### Watch one crossing respond

In **Live map → Briefing → RN29 · Live demo**, follow one simulated ambulance through Taza. The city asks for priority. Five controllers run in a QNX 8.0 virtual machine. Each controller decides its own lights. The [tabletop model](docs/hackathon/TABLETOP_ESP32.md#one-rn29-model-demonstration) shows the RN29 light changes and moves a barrier for a confirmed simulated closure. [See the December 15 run](docs/qnx/evidence/2026-12-15_tabletop/README.md), including the monitor findings. The QNX lab and ESP32 are optional for host development.

For planning, try **Roads → Morning traffic test**. Change the share of drivers using a possible shortcut and check the wait at its far end. The [paired model](docs/product/ROAD_EXPERIMENT.md) uses the same departures on both routes. Ask AI can explain a recorded incident using a local model. Route changes require human approval.

## Current status (2026-12-15)

| Capability | Status |
|---|---|
| Portable C++20 controller: FSM, validated transitions, watchdog fallback, emergency priority, audit trail | ✅ built and tested on host (clang 22 / Windows; GCC / Ubuntu 24.04 in Docker) |
| Safety invariants and independent monitors | Host checks and virtual target tests are recorded separately in [QNX validation](docs/qnx/QNX_VALIDATION.md) |
| QNX 8.0 front-end, native IPC and gateway | [Virtual target verification](docs/qnx/QNX_VALIDATION.md#december-13-regression-run) passed 39/39 controller tests. The five-junction run recorded 87 wake-up budget misses in 26,982 samples and one 0.78 s simulation stall. |
| Deterministic simulator + six scenarios (balanced, unequal, congestion, emergency, comm failure, invalid AI) | ✅ host |
| Optimizer: fixed-time baseline + explainable queue-weighted strategy | ✅ host — modeled results in [BENCHMARK_BASELINE](docs/research/BENCHMARK_BASELINE.md) |
| City API (FastAPI) + TAZYN Command dashboard (React) with live telemetry, fault injection, benchmarks | ✅ host |
| Taza city simulation and AI analysis | [Emergency response](docs/architecture/EMERGENCY.md), [local inference and forecast results](docs/architecture/INTELLIGENCE.md). Cloud interruptions tested with mock providers. |
| Hackathon submission | [Local release procedure](docs/hackathon/RELEASE.md) and private rehearsal available. Publication, licensing review and submission remain open in the [checklist](docs/hackathon/SUBMISSION_CHECKLIST.md). |

Earlier verification record in [docs/development/QUALITY_STATUS.md](docs/development/QUALITY_STATUS.md).

## Architecture at a glance

```mermaid
flowchart LR
  subgraph Untrusted["Untrusted intelligence (advisory)"]
    SIM["Simulator<br/>packages/simulation-core"]
    OPT["Optimizer<br/>services/traffic-optimizer"]
    UI["TAZYN Command<br/>apps/command-center"]
    CITY["Taza SUMO simulation<br/>packages/city-twin"]
    AI["Cloud or local analysis<br/>isolated host comparisons"]
  end
  subgraph Deterministic["Deterministic controller (authoritative)"]
    CORE["Controller core C++20<br/>edge/qnx-controller"]
  end
  FIELD["Field equipment<br/>(simulated only)"]
  SIM -->|observations| ORCH["Orchestrator + safety monitor<br/>services/simulation-orchestrator"]
  ORCH --> OPT
  OPT -->|proposal| ORCH
  ORCH -->|"wire protocol v1<br/>REC / EMERG / TICK"| CORE
  CORE -->|"ACK / STATE / EVT"| ORCH
  CORE -->|aspects| FIELD
  ORCH --> API["City API<br/>services/city-api"]
  CITY <-->|"wire v1 via bridge"| CORE
  CITY -->|"city and incident history"| API
  API -->|"operator-approved simulated detours"| CITY
  API <-->|"evidence and explanations"| AI
  API -->|WebSocket| UI
```

Only the controller decides signal aspects. Every recommendation is validated (version, freshness, replay, confidence,
timing bounds, step size, cycle length) and may be rejected; loss of input leads to a defined fixed-time fallback.
Details: [SYSTEM_OVERVIEW](docs/architecture/SYSTEM_OVERVIEW.md) · [SAFETY_BOUNDARIES](docs/safety/SAFETY_BOUNDARIES.md) ·
[EVENT_CONTRACTS](docs/architecture/EVENT_CONTRACTS.md) · [DEPLOYMENT_MODEL](docs/architecture/DEPLOYMENT_MODEL.md).

## Quick start

Prerequisites: Git, Python ≥ 3.12, [uv](https://docs.astral.sh/uv/), Node.js 22, a C++20 compiler.

```bash
python tools/tazyn.py doctor      # readiness audit (QNX reported separately)
python tools/tazyn.py bootstrap   # Python workspace (.venv incl. CMake/Ninja) + dashboard packages
python tools/tazyn.py build       # host controller build — NOT a QNX build
python tools/tazyn.py test        # C++ (ctest) + Python (pytest) + dashboard (vitest)
python tools/tazyn.py dev         # API http://127.0.0.1:8000  +  dashboard http://127.0.0.1:5310
python tools/tazyn.py stop
```

More: `sim <scenario>`, `bench --all`, `lint`, `qnx-build`, `qnx-deploy <ip>` —
[GETTING_STARTED](docs/development/GETTING_STARTED.md) · [TESTING](docs/development/TESTING.md) ·
[QNX_SETUP](docs/qnx/QNX_SETUP.md) · [QNX_BUILD](docs/qnx/QNX_BUILD.md) · [QNX_QEMU](docs/qnx/QNX_QEMU.md).

Docker (host services only): `docker compose -f infrastructure/docker/compose.yaml up --build`.

## Repository layout

```
apps/command-center         TAZYN Command dashboard (React + TS + Vite + Tailwind)
apps/digital-twin           placeholder — twin view currently lives in command-center
services/city-api           FastAPI modular monolith, live telemetry WebSocket
services/traffic-optimizer  advisory strategies (fixed-time, queue-weighted)
services/simulation-orchestrator  scenario runner, independent safety monitor, benchmarks
services/telemetry-ingestion  placeholder
edge/qnx-controller         C++20 controller: portable core, host + QNX front-ends, tests
edge/qnx-tests              on-target QNX test/evidence scripts, stub-header preflight
edge/protocol-adapters      Python wire-protocol codec and transports
packages/domain-contracts   Pydantic contracts (platform + traffic domains)
packages/event-schemas      generated JSON Schemas, wire-protocol golden session
packages/simulation-core    deterministic point-queue simulator, scenario loader
simulations/                scenarios (TOML), intersections, fixtures, benchmarks
infrastructure/             Docker, observability notes, scripts
docs/                       architecture, safety, qnx, product, development, hackathon, decisions (ADRs), research
tools/                      task runner, golden regeneration
.claude/                    Claude Code agents, skills, hooks, settings
```

## Products

TAZYN **Core** (shared city services) · **Flow** (traffic) · **Edge** (edge computing / QNX real-time) ·
**Twin** (simulation) · **Command** (operations dashboard). Planned, not implemented: Transit, Roads, Environment,
Response, Utilities — [FUTURE_MODULES](docs/product/FUTURE_MODULES.md), [VISION](docs/product/VISION.md).

## Contributing, security, licence

[CONTRIBUTING.md](CONTRIBUTING.md) · [AGENTS.md](AGENTS.md) (engineering rules) · [SECURITY.md](SECURITY.md) ·
Apache License 2.0 ([LICENSE](LICENSE), [NOTICE](NOTICE)).

QNX is a trademark of BlackBerry Limited. TAZYN is independent and not affiliated with or endorsed by BlackBerry.
This repository contains no QNX SDK files, binaries, target images or licences.
