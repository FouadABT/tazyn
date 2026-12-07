# Quality status

**Recorded:** 2026-12-06 (UTC), working tree of the initial commit. Every row below was **executed** unless it says
otherwise. Host results are never QNX results.

**Host environment:** Windows 11 Pro 10.0.26300 x64 · clang 22.1.8 (MSVC 14.51 libs) · CMake 4.5.1 + Ninja 1.13.2 (.venv) ·
Python 3.12.6 (uv 0.9.8) · Node 22.21.0 / npm 11.1.0. **Linux environment:** Docker, Ubuntu 24.04, GCC 13.3.0, CMake 3.28.3.

## Checks

| # | Check | Executed | Result | Command | Environment | Evidence |
|---|---|---|---|---|---|---|
| 1 | C++ controller build (warnings as errors) | yes | **PASS** | `python tools/tazyn.py build` | Windows, clang 22 | `artifacts/verify_test.log` |
| 2 | C++ unit + property tests (38 cases, 4 CTest suites) | yes | **PASS** (4/4 suites, 0 failed checks) | `ctest --test-dir build/host` | Windows, clang 22 | `artifacts/verify_test.log` |
| 3 | C++ build + tests on Linux GCC | yes | **PASS** (4/4 suites; 38 cases, 0 failed) | `docker build -f infrastructure/docker/Dockerfile --target controller .` | Ubuntu 24.04, GCC 13.3.0 | `artifacts/verify_docker_gcc.log` |
| 4 | QNX front-end preflight (stub headers) | yes | **PASS** (3/3 files) — *not a QNX build* | `sh edge/qnx-tests/preflight/syntax_check.sh` | Ubuntu 24.04, GCC 13.3.0 | `artifacts/verify_docker_gcc.log` |
| 5 | **QNX 8.0 build (qcc)** | **no** | **BLOCKED** — QNX SDP 8.0 not installed | `python tools/tazyn.py qnx-build` (exit 3) | — | [QNX_VALIDATION](../qnx/QNX_VALIDATION.md) |
| 6 | **QNX on-target tests, timing, IPC** | **no** | **BLOCKED** — no SDP, no QNX target, no Ubuntu host for QEMU | `sh edge/qnx-tests/deploy_and_test.sh <ip>` | — | [QNX_VALIDATION](../qnx/QNX_VALIDATION.md) |
| 7 | Python tests (unit, contracts, golden, fault injection, 10 full scenario runs, realtime mode, API, Claude hooks) | yes | **PASS** — 81 passed, 0 skipped, 0 failed | `uv run pytest -rs` (via `tazyn.py test`) | Windows, Python 3.12.6 | `artifacts/verify_test.log` |
| 8 | Python lint + format | yes | **PASS** | `uv run ruff check . && uv run ruff format --check .` | Windows | console |
| 9 | JSON Schemas up to date | yes | **PASS** (28 schemas) | `uv run python -m tazyn_contracts.schemas --check` | Windows | console |
| 10 | Wire protocol cross-language golden session | yes | **PASS** (C++ and Python) | part of #2 and #7 | Windows | `packages/event-schemas/wire/v1/golden_session.txt` |
| 11 | Dashboard type check | yes | **PASS** | `npm run typecheck` | Windows, Node 22.21 | console |
| 12 | Dashboard lint | yes | **PASS** | `npm run lint` | Windows | console |
| 13 | Dashboard tests | yes | **PASS** (3/3) | `npm test` | Windows, jsdom 29 | `artifacts/verify_test.log` |
| 14 | Dashboard production build | yes | **PASS** | `npm run build` | Windows | console |
| 15 | Scenario benchmarks + safety properties | yes | **PASS** — 59/59 declared properties, 0 monitor violations | `python tools/tazyn.py bench --all` | Windows | `artifacts/benchmarks/`, [BENCHMARK_BASELINE](../research/BENCHMARK_BASELINE.md) |
| 16 | Live end-to-end (API + dashboard + host controller) | yes (manual) | **PASS** — sessions streamed; fault injection, FALLBACK, emergency and rejections visible | `python tools/tazyn.py dev` + headless-browser screenshots | Windows, Edge headless | `artifacts/screenshots/` (not committed) |
| 17 | Secret scan | yes | **PASS** for tracked content (1 finding: a CMake template `.pfx` inside the git-ignored `.venv`) | `gitleaks detect --no-git --source .` | Windows, gitleaks 8.30.1 | console |
| 18 | Claude Code hooks | yes | **PASS** — 18 tests: dangerous commands blocked (exit 2), normal commands allowed, fail-open, planted fake token detected | `uv run pytest tests/tooling` | Windows | console |
| 19 | GitHub Actions workflows | **no** (no remote yet) | NOT RUN — YAML validated locally only | — | — | `.github/workflows/` |
| 20 | Docker compose (api + dashboard images) | **no** | NOT RUN — only the `controller` stage was built | `docker compose -f infrastructure/docker/compose.yaml up --build` | — | — |
| 21 | Dependency audits (pip-audit, npm audit) | **no** | NOT RUN locally — runs in `security.yml` once the repo is on GitHub | — | — | — |

## Known open issues (not regressions; tracked in docs)

- No authentication on API (T-03) or gateway (T-01); any local QNX process may command `tazyn_controller`.
- Emergency requests have no replay protection beyond TTL; fault injection is enabled in the demo configuration.
- Adaptive strategy is slightly worse than fixed-time under balanced demand (s1) and in s4 (modeled).
- `TAZYN_QNX_GATEWAY` live path is implemented but unverified against a real QNX target.
- Open items are listed in [SAFETY_BOUNDARIES](../safety/SAFETY_BOUNDARIES.md), [THREAT_MODEL](../safety/THREAT_MODEL.md)
  and [HAZARD_REGISTER](../safety/HAZARD_REGISTER.md).

## Next actions

1. **Unblock QNX (critical path):** myQNX account → free SDP 8.0 licence → Ubuntu 22.04/24.04 x86_64 host → SDP + QSTI-QEMU
   image → `python tools/tazyn.py qnx-build` → `qnx-deploy <ip>` → record evidence in QNX_VALIDATION.md.
2. **Read the Devpost rules manually** and update the submission checklist; confirm deadline, category and video rules.
3. **Live QNX demo path:** run the dashboard with `TAZYN_QNX_GATEWAY=<ip>:7300`, verify provenance shows `qnx-controller`,
   capture STATS (deadline misses, lateness histogram) and IPC round-trip times for the video.
