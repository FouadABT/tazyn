# TAZYN — Urban Intelligence Platform

*Cities that think. Systems that respond.*

TAZYN is an early-stage smart-city platform. This repository holds the first product slice,
**TAZYN Flow**: a deterministic, safety-bounded traffic-signal controller with an adaptive (but strictly
advisory) optimizer, a reproducible simulation environment and the **TAZYN Command** operations dashboard.
The controller is built to run on **QNX 8.0** (TAZYN Edge) and to be fully testable on any development host.

> **Research prototype.** Everything shown is simulated. TAZYN is not certified and must **never** be connected
> to public traffic-signal equipment. Passing tests are not certification; QNX does not make an application safe by itself.

**Hackathon entry:** *TAZYN Flow — Real-Time Adaptive Traffic Intelligence Powered by QNX* (QNX Global Hackathon,
Automotive & Mobility). Status: [docs/hackathon/SUBMISSION_CHECKLIST.md](docs/hackathon/SUBMISSION_CHECKLIST.md).

## Current status (2026-12-06)

| Capability | Status |
|---|---|
| Portable C++20 controller: FSM, validated transitions, watchdog fallback, emergency priority, audit trail | ✅ built and tested on host (clang 22 / Windows; GCC / Ubuntu 24.04 in Docker) |
| Safety invariants: unit, randomized adversarial property tests, independent Python monitor | ✅ host — 38 C++ test cases; 59/59 scenario safety properties pass |
| QNX front-end: SCHED_FIFO periodic loop, native message passing, network gateway, CLI | ✅ built with qcc (QNX SDP 8.0) and run on the QNX 8.0 QEMU quick-start target (virtual, KVM): 38/38 tests, SCHED_FIFO, native IPC, 0 deadline misses in 60 s, TCP gateway, live dashboard — [evidence](docs/qnx/QNX_VALIDATION.md). Not hardware timing; not certified |
| Deterministic simulator + six scenarios (balanced, unequal, congestion, emergency, comm failure, invalid AI) | ✅ host |
| Optimizer: fixed-time baseline + explainable queue-weighted strategy | ✅ host — modeled results in [BENCHMARK_BASELINE](docs/research/BENCHMARK_BASELINE.md) |
| City API (FastAPI) + TAZYN Command dashboard (React) with live telemetry, fault injection, benchmarks | ✅ host |
| Hackathon: QNX execution evidence, demo video, public repository | QNX evidence ✅ (E1–E9) · demo video ⏳ · public repository ⏳ (needs maintainer approval) — see checklist |

Full verification record: [docs/development/QUALITY_STATUS.md](docs/development/QUALITY_STATUS.md).

## Architecture at a glance

```mermaid
flowchart LR
  subgraph Untrusted["Untrusted intelligence (advisory)"]
    SIM["Simulator<br/>packages/simulation-core"]
    OPT["Optimizer<br/>services/traffic-optimizer"]
    UI["TAZYN Command<br/>apps/command-center"]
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
