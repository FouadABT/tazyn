# Technology stack, dependencies and licences

Versions reflect the 2026-12-06 inventory and the 2026-12-13 map additions (`uv.lock`, `apps/command-center/package-lock.json`).
Licences were read from installed package metadata. Original TAZYN code is Apache-2.0 ([LICENSE](../../LICENSE)).

## Selected stack and deviations

| Layer | Preferred (brief) | Selected | Justification / deviation |
|---|---|---|---|
| Real-time controller | QNX SDP 8.0, C++20, CMake | C++20 portable core + QNX front-end, CMake ≥ 3.21 | qcc documents C++17 and C++20 support. Core is OS-free so it is testable on any host (ADR-0003). |
| QNX APIs | native timing, scheduling, IPC | `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)`, `pthread_setschedparam(SCHED_FIFO)`, `name_attach`/`MsgReceive`/`MsgReply`, `name_open`/`MsgSend` | All confirmed in QNX 8.0 library reference; compiled with qcc 12.2.0 and run on the QNX 8.0 QEMU target on 2026-12-06 (QNX_VALIDATION E1–E9). |
| C++ tests | CTest or native framework | CTest + a ~60-line dependency-free harness | Same test binary can be cross-compiled and run on the QNX target without porting GoogleTest/Catch2. |
| Backend | Python 3.12, FastAPI, Pydantic | Python 3.12, FastAPI, Pydantic v2, uvicorn | NumPy not needed yet (no numerical workloads in the MVP). |
| Persistence | PostgreSQL + PostGIS (future) | In-memory only | Not needed for the traffic demo (ADR-0007). |
| Frontend | React, TS, Vite, Tailwind, accessible component library, MapLibre, Three.js, WebSocket | React 19, TS 5.9, Vite 8, Tailwind 4, Radix Tabs, MapLibre GL JS, Three.js, WebSocket | [ADR-0008](../decisions/ADR-0008-frontend-stack.md) covers the dashboard. [ADR-0017](../decisions/ADR-0017-offline-city-map.md) covers the local 3D city and canvas fallback. |
| Simulation | SUMO evaluated | Internal deterministic point-queue simulator behind a model interface | Internal model kept for the single-intersection controller tests (ADR-0005). City layer: **Eclipse SUMO 1.29.0** (EPL-2.0, pip `eclipse-sumo`/`sumolib`/`traci`, pinned) on the real OpenStreetMap network (ODbL), ADR-0010. Demand is assumed; no realism claims. |
| Infrastructure | Docker Compose, GitHub Actions | Both | No Kubernetes, no cloud services. |
| Quality | Ruff, pytest, ESLint, tsc, frontend tests | Ruff (lint+format), pytest, ESLint 10, tsc, Vitest, gitleaks, pip-audit, npm audit | |
| Observability | structured logs, OpenTelemetry-compatible | JSON-line logs (UTC); controller audit trail; OTel **not yet** integrated | See [infrastructure/observability/README.md](../../infrastructure/observability/README.md). |
| Task runner | small, cross-platform | `tools/tazyn.py` (stdlib Python) | Works identically on Windows/Linux/macOS; no make/just dependency. |

## Python dependencies (runtime)

| Package | Version | Licence | Used by |
|---|---|---|---|
| pydantic | 2.14.4 | MIT | contracts |
| pydantic-core | 2.50.5 | MIT | (pydantic) |
| fastapi | 0.165.2 | MIT | city-api |
| starlette | 1.10.0 | BSD-3-Clause | (fastapi) |
| uvicorn | 0.55.0 | BSD-3-Clause | city-api server |
| websockets | 17.4 | BSD-3-Clause | WebSocket transport |

## Python dependencies (development)

| Package | Version | Licence | Purpose |
|---|---|---|---|
| pytest | 9.2.0 | MIT | tests |
| ruff | 0.17.6 | MIT | lint + format |
| httpx | 0.29.0 | BSD-3-Clause | FastAPI TestClient |
| cmake (PyPI) | 4.5.1 | Apache-2.0 AND BSD-3-Clause | host C++ build without system install |
| ninja (PyPI) | 1.13.2 | Apache-2.0 | host C++ build |

## Dashboard dependencies

| Package | Version | Licence | Type |
|---|---|---|---|
| react / react-dom | 19.3.1 | MIT | runtime |
| @radix-ui/react-tabs | 1.2.2 | MIT | runtime (accessible tabs) |
| maplibre-gl | 6.22.0 | BSD-3-Clause | runtime (3D navigation) |
| three | 0.187.0 | MIT | runtime (3D rendering) |
| @types/three | 0.187.0 | MIT | dev |
| vite | 8.4.1 | MIT | dev |
| @vitejs/plugin-react | 6.3.1 | MIT | dev |
| tailwindcss / @tailwindcss/vite | 4.3.5 | MIT | dev |
| typescript | 5.9.3 | Apache-2.0 | dev |
| eslint / @eslint/js | 10.16.0 / 10.0.1 | MIT | dev |
| typescript-eslint | 8.74.0 | MIT | dev |
| eslint-plugin-react-hooks | 7.1.1 | MIT | dev |
| globals | 17.15.0 | MIT | dev |
| vitest | 5.1.2 | MIT | dev |
| jsdom | 29.1.1 | MIT | dev (pinned < 30: Node 22.21 compatibility) |
| @testing-library/react / dom | 16.3.3 / 10.4.2 | MIT | dev |

Bundled geography has separate [data credits](../../NOTICE). Transitive dependencies are
covered by the weekly `npm audit` / `pip-audit` jobs ([.github/workflows/security.yml](../../.github/workflows/security.yml));
a full transitive licence report is a follow-up task.

## Proprietary components (never in this repository)

| Component | Licence | Handling |
|---|---|---|
| QNX SDP 8.0 (qcc, headers, libraries, QSC) | QNX licence (free non-commercial licence used for development) | Installed separately by each developer; ignored by `.gitignore`; blocked by Claude Code hooks |
| QNX QEMU quick-start target image | QNX licence | Never committed (`*.ifs`, `*.qcow2`, `images/qemu/` ignored) |
