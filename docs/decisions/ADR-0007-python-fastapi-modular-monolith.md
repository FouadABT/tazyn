# ADR-0007: Python FastAPI modular monolith

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The platform side (TAZYN Core API, live simulation sessions, benchmarks) is used locally by one
operator at a time during development and demos. The simulator, optimizer and orchestrator are
already Python packages. Expected future products (Transit, Roads, Environment, Response,
Utilities) would add domains, but none exists yet. There is no production deployment.

## Decision

1. One Python process, `tazyn_api` (`services/city-api`), built with FastAPI and served by uvicorn,
   composes the other packages in-process (`tazyn_orchestrator`, `tazyn_sim`). New domains are added
   as modules/packages in the same workspace, not as separate services.
2. HTTP JSON endpoints under `/api/*` and one WebSocket `/ws/telemetry` for live frames.
3. **In-memory MVP**: the live session (`LiveSession`), latest frame and latest benchmark live in
   process memory. Benchmark results are written to files under `artifacts/benchmarks/`.
4. Binds `127.0.0.1:8000` by default; a non-loopback bind logs a warning. CORS allows only the
   dashboard origins on port 5310.
5. Persistence will be PostgreSQL with PostGIS when it is needed (planned; no code yet). Platform
   contracts already use GeoJSON-style `[lon, lat]` WGS84 coordinates in preparation.
6. No microservices, message brokers, container orchestration or Kubernetes at this stage. (A
   single-host Docker Compose file, `infrastructure/docker/compose.yaml`, packages the same API and
   dashboard for local use; it does not change this decision.)

## Consequences

- One process to start (`python -m tazyn_api` or `python tools/tazyn.py dev`), easy debugging, no
  network hops between modules.
- Long-running work is moved off the event loop with `asyncio.to_thread` (runner steps, benchmarks).
  Benchmarks block that request until finished.
- State is lost on restart; there is one live session per process.
- **No authentication or authorisation** in the MVP. `Role`/`Permission` contracts exist but are not
  enforced. Fault injection is enabled by default (`TAZYN_ALLOW_FAULT_INJECTION` defaults to `1`).
  The API must stay on loopback or an isolated network.
- The API is a leaf: nothing imports `tazyn_api`
  ([MODULE_BOUNDARIES.md](../architecture/MODULE_BOUNDARIES.md)).
- API structured log lines use UTC timestamps (`logging.Formatter.converter = time.gmtime`, `Z`
  suffix), following the UTC convention in
  [EVENT_CONTRACTS.md](../architecture/EVENT_CONTRACTS.md#2-timestamps-and-time-bases). (The first
  version used local time.)
- By default the live session drives the host controller; with `TAZYN_QNX_GATEWAY=host:port` it
  connects to `tazyn-gateway` instead (not yet verified against a real QNX target), so the
  unauthenticated API then reaches that controller.

## Alternatives considered

- **Microservices per product with Kubernetes**: operational overhead without users, load or team
  size to justify it; boundaries are not stable yet.
- **Node.js/TypeScript backend**: would duplicate the Python simulation and optimizer stack or add
  an extra process boundary.
- **Flask / Django**: FastAPI gives typed request models (Pydantic, already used for contracts),
  native async WebSocket support and generated OpenAPI docs (`/docs`).
- **Database from day one**: no persistence requirement in the MVP; would add setup steps to every
  developer environment.
