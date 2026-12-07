# AGENTS.md — engineering rules for humans and coding agents

TAZYN — Urban Intelligence Platform. *Cities that think. Systems that respond.*
This file is the single source of engineering rules. `CLAUDE.md` imports it; do not duplicate rules elsewhere.

## Product and active milestone

- Products: **TAZYN Core** (shared city services), **Flow** (traffic), **Edge** (edge/QNX real-time), **Twin** (simulation),
  **Command** (operations dashboard). Future modules (Transit, Roads, Environment, Response, Utilities) are documented in
  [docs/product/FUTURE_MODULES.md](docs/product/FUTURE_MODULES.md) and **not implemented**.
- **Active milestone:** QNX Global Hackathon entry *"TAZYN Flow — Real-Time Adaptive Traffic Intelligence Powered by QNX"*
  (deadline 2026-12-15 14:00 EST per project brief). Deliverable: one convincing, technically demonstrated real-time traffic
  controller on QNX 8.0 — not the whole platform. Status: [docs/hackathon/SUBMISSION_CHECKLIST.md](docs/hackathon/SUBMISSION_CHECKLIST.md).
- The brand is independent of QNX; QNX is one technology inside TAZYN Edge.

## Architecture in one paragraph

Simulator (`packages/simulation-core`) → optimizer (`services/traffic-optimizer`, advisory) → **controller boundary**
(`edge/qnx-controller`, wire protocol v1) → state → independent safety monitor + API (`services/city-api`) → dashboard
(`apps/command-center`). The orchestrator (`services/simulation-orchestrator`) wires them together. The controller has a
portable C++20 core with two front-ends: host (stdin/stdout, dev/CI) and QNX (SCHED_FIFO loop + native message passing,
network isolated in `tazyn-gateway`). Details: [docs/architecture/SYSTEM_OVERVIEW.md](docs/architecture/SYSTEM_OVERVIEW.md),
[MODULE_BOUNDARIES.md](docs/architecture/MODULE_BOUNDARIES.md), [EVENT_CONTRACTS.md](docs/architecture/EVENT_CONTRACTS.md).

## Safety constraints (non-negotiable)

1. **Only the controller decides signal aspects.** Optimizers, AI models, LLMs, the API and the UI are untrusted
   advisors. No code path may set aspects except `edge/qnx-controller/src/state_machine.cpp`.
2. Never weaken invariants INV-1..INV-10 ([docs/safety/SAFETY_BOUNDARIES.md](docs/safety/SAFETY_BOUNDARIES.md)): no conflicting
   greens, no skipped yellow/all-red, invalid/expired/replayed commands rejected, defined fallback, auditable, deterministic.
3. Changes to the transition table, validation, watchdog or fault handling require a new or updated test **and** a safety review.
4. Never connect this prototype to real traffic equipment. Field equipment is always simulated.
5. Passing tests are not certification. QNX does not make an application safe by itself. Say so when relevant.

## Truthfulness and evidence

- Never fabricate versions, test results, benchmark numbers, logs, screenshots or QNX execution.
- **A host build or host test is never QNX evidence.** QNX claims need logs listed in
  [docs/qnx/QNX_VALIDATION.md](docs/qnx/QNX_VALIDATION.md).
- Missing prerequisites are **BLOCKED** (exit code 3 from `tools/tazyn.py`), not passes, not silent skips.
- Simulator numbers are **modeled** (internal point-queue model). Report regressions as clearly as improvements.
- When reporting test evidence give: command, environment (OS, compiler, Python, Node), result, log location.

## Coding conventions

- **C++20** (`edge/qnx-controller`): portable core in `include/` + `src/` uses no OS headers; QNX code only in `qnx/`.
  Warnings are errors (`-Wall -Wextra -Wpedantic -Wshadow -Wconversion`). No exceptions/RTTI reliance in the control
  path; bounded memory; the core never reads a clock (time is passed in).
- **Python 3.12** (uv workspace): typed, `ruff` (lint + format, 120 cols), Pydantic contracts with `extra="forbid"`,
  stdlib before new dependencies.
- **TypeScript** (React + Vite + Tailwind + Radix): strict mode, no `any`, accessibility (text labels with colour, focus, reduced motion).
- Timestamps: persisted/events in UTC; controller times are integer `*_ms` on the controller monotonic base; local time only in presentation.
- IDs: `<kind>:<slug>`; simulation IDs deterministic (`deterministic_id`).
- Contracts change together: C++ `wire.cpp` ↔ `tazyn_wire` ↔ golden session ↔ JSON Schemas ↔ dashboard `types.ts`.

## Component ownership

| Area | Path | Owner role |
|---|---|---|
| Controller core + QNX front-end | `edge/qnx-controller`, `edge/qnx-tests` | QNX Engineer (+ Safety Reviewer) |
| Wire protocol adapters | `edge/protocol-adapters`, `packages/event-schemas` | QNX Engineer + System Architect |
| Contracts | `packages/domain-contracts` | System Architect |
| Simulator + scenarios | `packages/simulation-core`, `simulations/` | Traffic Simulation Engineer |
| Optimizer | `services/traffic-optimizer` | AI Optimization Engineer |
| Orchestrator, monitor, benchmarks | `services/simulation-orchestrator` | Test Engineer + Simulation Engineer |
| API | `services/city-api` | System Architect |
| Dashboard | `apps/command-center` | Frontend Engineer |
| Docs, ADRs, submission | `docs/` | Technical Documentation Engineer |

## Commands

```bash
python tools/tazyn.py doctor        # readiness audit (QNX status reported separately)
python tools/tazyn.py bootstrap     # uv sync + npm ci
python tools/tazyn.py build         # host controller build (NOT QNX)
python tools/tazyn.py test          # ctest + pytest + vitest (+ QNX status)
python tools/tazyn.py lint          # ruff, format, schema freshness, eslint, tsc
python tools/tazyn.py sim s2-unequal-demand --strategy queue-weighted
python tools/tazyn.py bench --all   # fixed-time vs adaptive, same seeds
python tools/tazyn.py dev | stop    # API 127.0.0.1:8000 + dashboard 127.0.0.1:5310
python tools/tazyn.py qnx-build     # requires sourced QNX SDP 8.0 (else BLOCKED)
uv run pytest -m "not needs_controller"   # fast Python subset
python tools/regen_golden.py        # ONLY for intentional protocol/behaviour changes; review the diff
```

## Documentation requirements

- Update docs and Mermaid diagrams in the same change as the code. Structural decisions get an ADR in `docs/decisions/`.
- Keep docs factual; link instead of duplicating.

## Security rules

- No secrets in the repo; `.env` is ignored. Never commit QNX SDK files, license files, target images or binaries.
- The API and gateway have **no authentication** (threats T-01, T-03): keep the API on loopback; gateway on isolated lab networks only.
- Do not publish, push, create remote repositories or change repository visibility without explicit maintainer approval.
- Do not install system-wide software or change global configuration without approval.

## Definition of done

A change is done when: code + tests + docs are updated; `python tools/tazyn.py lint` and `python tools/tazyn.py test` pass
(or failures/BLOCKED items are reported explicitly); safety-relevant changes have a reviewed test; contracts are in sync
(golden + schemas); no secrets or proprietary files are added; and claims in docs are backed by evidence.
