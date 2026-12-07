# ADR-0001: Modular monorepo

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

TAZYN spans three languages and toolchains: C++20 (controller, CMake), Python 3.12 (contracts,
simulator, optimizer, orchestrator, API; uv workspace) and TypeScript (dashboard; npm/Vite). The
safety argument depends on these parts agreeing on one contract: the controller wire protocol and
its golden session, the state and mode names, and the telemetry frame. A change to the controller's
output must be visible to the Python codec and the dashboard in the same change.

The team is small and works with role-specific agents (`.claude/agents/`), each owning a directory.

## Decision

Keep all components in one repository, organised by layer:

| Directory | Content |
|---|---|
| `edge/` | Controller (`qnx-controller`), wire adapters (`protocol-adapters`), on-target scripts (`qnx-tests`) |
| `packages/` | Shared libraries and data contracts (`domain-contracts`, `event-schemas`, `simulation-core`) |
| `services/` | `traffic-optimizer`, `simulation-orchestrator`, `city-api` |
| `apps/` | `command-center` dashboard |
| `simulations/` | Scenario files |
| `tests/` | Cross-module contract, fault-injection and integration tests |
| `tools/` | `tazyn.py` task runner, `regen_golden.py` |
| `docs/` | Architecture, decisions and other documentation |

Python packages are members of one uv workspace (root `pyproject.toml`, `package = false`) and depend
on each other through `{ workspace = true }` sources. The C++ project is a standalone CMake project
under `edge/qnx-controller`. The dashboard is a standalone npm project. Module boundaries and the
dependency rule are defined in
[MODULE_BOUNDARIES.md](../architecture/MODULE_BOUNDARIES.md).

## Consequences

- A protocol change, the golden session update and both codec implementations land in one change.
  The C++ tests read the golden file directly from `packages/event-schemas/wire/v1/`.
- `tools/tazyn.py` gives one entry point (`doctor`, `bootstrap`, `build`, `test`, `lint`, `sim`,
  `bench`, `dev`, `qnx-build`, `qnx-deploy`) across the three toolchains.
- Boundaries are not enforced by repository separation; they rely on review and on the absence of
  undeclared imports. No import-linting tool is configured yet.
- Generated files stay out of git through the root `.gitignore` (added after this ADR was first
  written): `build/`, `.venv/`, `artifacts/`, `node_modules/`, `*.log`, `.env`, and QNX SDK,
  license and image files are ignored. Reviewed QNX evidence is committed under
  `docs/qnx/evidence/` (an explicit `.gitignore` exception), not under `artifacts/`.
- Future proprietary components are kept out of this repository (see
  [ADR-0009](ADR-0009-license-apache-2.md)).

## Alternatives considered

- **One repository per component**: forces versioned releases of the wire protocol and contracts
  between repositories before there is any external consumer, and makes cross-language golden tests
  harder.
- **Single-language implementation (everything in C++ or everything in Python)**: Python is not
  suitable for the real-time controller on QNX; C++ would slow down the optimizer, simulator and API
  work without a safety benefit, because those parts are untrusted by design.
