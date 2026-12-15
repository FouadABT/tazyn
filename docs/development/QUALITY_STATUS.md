# Quality status

**Recorded:** 2026-12-06 (UTC), initial commit plus uncommitted phase 5–7 changes. Every row below was **executed** unless it says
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
| 5 | **QNX 8.0 build (qcc)** | yes (2026-12-06) | **PASS** — 17/17 steps with `-Werror` after two fixes (`_QNX_SOURCE`; GCC 12 libc++ false positive); binaries are QNX x86-64 ELF (`ldqnx-64.so.2`). Compile only — *not* run on QNX | `python3 tools/tazyn.py qnx-build` | WSL2 Ubuntu 24.04, QNX SDP 8.0, qcc 12.2.0 | [evidence E1/E2](../qnx/evidence/2026-12-06_qnx-build/) |
| 6 | **QNX on-target tests, timing, IPC** | yes (2026-12-06) | **PASS** (2 runs) — 38/38 tests on QNX; SCHED_FIFO prio 30 as non-root; IPC 55–319 µs; 1244 samples, 0 misses, lateness max 3.6/5.4 ms (*virtualised*); gateway TCP; live dashboard via QNX (monitor 0 violations) | `TAZYN_QNX_USER=qnxuser sh edge/qnx-tests/deploy_and_test.sh <ip>` | QNX 8.0 QEMU quick-start image, QEMU 10.1.2 + KVM, WSL2 | [evidence E3–E9](../qnx/evidence/2026-12-06_qnx-target/) |
| 7 | Python tests (unit, contracts, golden, fault injection, 10 full scenario runs, realtime mode, API, Claude hooks) | yes | **PASS** — 87 passed, 0 skipped, 0 failed (81 + 6 monitor tests added 2026-12-06) | `uv run pytest -rs` (via `tazyn.py test`) | Windows, Python 3.12.6 | `artifacts/verify_test.log` |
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
| 19 | GitHub Actions workflows | **unknown** (private remote `FouadABT/tazyn` since 2026-12-07) | NOT CHECKED — `gh` CLI not installed; results visible only on github.com | — | — | `.github/workflows/` |
| 20 | Docker compose (api + dashboard images) | yes (2026-12-06) | **PASS** — both images build; api `healthy` (controller binary present in image); dashboard `/` and `/api/health` proxy → 200; live session s2/queue-weighted streamed (ADAPTIVE, 15 accepted, 0 rejected) | `docker compose -f infrastructure/docker/compose.yaml build` / `up -d` | Docker 29.1.2 | `artifacts/verify_compose_build.log` |
| 21 | Dependency audits (pip-audit, npm audit) | yes (2026-12-06) | **PASS** — pip-audit: no known vulnerabilities (locked deps, `--strict`); npm audit: 0 vulnerabilities | `uv export --frozen --no-hashes --no-emit-workspace -o reqs.txt` then `uvx pip-audit -r reqs.txt --strict`; `npm audit` in `apps/command-center` | Windows | console |
| 22 | Full suite on native Linux userland | yes (2026-12-06) | **PASS** — CTest 4/4, pytest 81 passed, vitest 3/3, QNX preflight 3/3; QNX on-target BLOCKED | `python3 tools/tazyn.py test` | WSL2 Ubuntu 24.04.5, GCC 13.3.0, Python 3.12.3, Node 22.23.5 | `artifacts/verify_wsl_ubuntu_test.log` |
| 23 | QNX lab host (QEMU + KVM) | yes (2026-12-06) | **READY** — QEMU 10.1.2 (official flags), `info kvm` → enabled, `virbr0` up via libvirt. *Not QNX evidence.* | `infrastructure/scripts/setup_qnx_lab_host.sh` | WSL2 Ubuntu 24.04 | `artifacts/setup_qnx_lab_host.log` |
| 24 | City twin + agents (Python) | yes (2026-12-07) | **PASS** — 24 tests: city config, full Taza network build, vehicle mix, parking guidance, signs (mapped vs suggested), population total, city API routes, MCP tools and the advisory-only boundary | `uv run pytest packages/city-twin/tests services/city-api/tests services/city-agents/tests` | Windows, SUMO 1.29.0 | console |
| 25 | MCP server over stdio | yes (2026-12-07) | **PASS** — 8 tools listed and called through the protocol against the live API | `GET /api/agents/tools` + stdio client | Windows, mcp 2.3.0 | console |
| 26 | **Claude agent answering a question** | **no** | **BLOCKED** — no Anthropic API key available to the API process | `POST /api/agents/ask` | — | — |
| 27 | Dashboard tests after city/agent UI | yes (2026-12-07) | **PASS** — 10/10, typecheck and lint clean | `npx vitest run` (uppercase path) | Windows | console |
| 28 | City crossroads decided by TAZYN controllers (ADR-0012) | yes (2026-12-08) | **PASS** — signal-group maps of all 5 Taza crossroads validated against SUMO's conflict table and program; corrupted maps rejected; 4 simulated minutes end to end: displayed state = map of the decided aspects on every sampled frame, 0 violations on both monitors, all 5 controller processes closed (6/6 repeated runs) | `uv run pytest packages/city-twin/tests/test_signal_groups.py services/city-api/tests/test_city_live.py` | Windows 11, host controller (MSVC), SUMO 1.29.0, Python 3.12.6 | console |
| 29 | Fail-safe display and display monitor | yes (2026-12-08) | **PASS** — `ERR`/non-STATE reply, frozen realtime clock, unknown or conflicting aspects → all red + controller lost; display monitor flags short yellow/all-red, missing clearance, green beyond max | `uv run pytest services/simulation-orchestrator/tests/test_junction_agent.py` | Windows 11 | console |
| 30 | Safety review of the city signal bridge | yes (2026-12-08) | **APPROVE WITH FIXES** after an initial **BLOCK** (F1 stale aspect on `ERR`, F2 QNX runs not pinned to 1×); F1–F13 and N1–N5 fixed with tests; open: read timeout in `SubprocessTransport`, N6 (defence in depth) | `security-safety-reviewer` | — | ADR-0012 |
| 31 | City comparison 07:00–09:00 (MODELED) | yes (2026-12-08) | SUMO programs vs TAZYN fixed vs TAZYN adaptive, same demand and seed: waiting at the 5 crossroads 5.2 / 2.8 / 1.6 veh·h; city-wide 12.2 / 7.4 / 6.2 veh·h; trips completed 4013 / 4002 / 3993 (adaptive −0.5 %, a small regression); 0 monitor violations in 36,000 checks. Assumed demand; host build, not QNX | `python tools/tazyn.py city compare --hours 7-9` | Windows 11, SUMO 1.29.0 | `artifacts/city/taza/compare-h07-09.md` |
| 33 | Table-top ESP32 mirror (ADR-0013) | yes (2026-12-09) | **PASS** — 51 unit tests (firmware rules + bridge); bench check on the real board 7/7 (T1: GG refused, replay refused, watchdog 1.16 s, stopped program leaves reds on); live mirror timing T2 (all red 1.81–2.14 s for 2.0 s); safety review APPROVE WITH FIXES, findings 1–7 fixed. Host controllers, not QNX. Open: pip-audit of pyserial not run (`RF` fault output: displayed as steady all red since 2026-12-11, E11) | `uv run pytest edge/tabletop-esp32/tests`; `edge/tabletop-esp32/tools/hil_check.py` | Windows 11, Python 3.12.6, ESP32-WROOM-32, MicroPython 1.29.0 | [evidence](../hackathon/evidence/2026-12-09_tabletop/) |
| 34 | Device hub and cameras (ADR-0014) | yes (2026-12-10) | **PASS** — 15 hub tests and 2 polling-node tests (slots, simulated device follows through all red, cut cable → node flashes red, HTTP-pull lines accepted by a node, silence → all red before green, two pollers held in all red, rate limit, heartbeat expiry, camera counts, conflict alarm, input validation); safety review APPROVE WITH FIXES, findings fixed; end to end on the PC: `http_node --driver print` followed a crossroad (all red → green → yellow). **Not run:** Raspberry Pi GPIO driver, any real camera. Camera data is display only | `uv run pytest services/city-api/tests/test_devices.py`; `python -m tazyn_tabletop.http_node --device signal:rn29-anoual` | Windows 11, Python 3.12.6 | console |
| 32 | City crossroads on the QNX target | yes (2026-12-11) | **PASS** (E10) — 5 controllers + 5 gateways on the QNX 8.0 QEMU target, 11 min at 1×, 0 monitor violations, 0 fallbacks; first attempt had a host stall (kept as evidence) | `qnx-city <ip> start`; `record_city_run.py --minutes 11` | WSL2 Ubuntu 24.04, qcc 12.2.0, QEMU 10.1.2 + KVM | [QNX_VALIDATION](../qnx/QNX_VALIDATION.md) |
| 35 | Failure cases on the QNX city (E11) | yes (2026-12-12, final build) | **PASS** — advice paused → 5/5 FALLBACK after 5.0 s, back to ADAPTIVE after 2.0 s; gateway ports blocked 30 s → 5/5 lost and all red, reconnected after 5.5 s, 0 deadline misses on target; ambulance → controller ACCEPTED, `preempt=EW`, cleared after passing; 0 new violations, 0 conflicting pairs. Found and fixed on the way: clock race in the QNX front-end (`clock_regression` fault), `RF` fault output counted as display violations, ambulance request one step late on the simulation clock, `pfctl -f` exit code. Safety review APPROVE WITH FIXES, findings 1–11 fixed with regression tests. Not covered: accident / closed street | `record_fault_demo.py --case advice\|link\|ambulance`; `uv run pytest services/simulation-orchestrator/tests/test_junction_agent.py packages/city-twin/tests/test_emergency.py services/city-api/tests/test_city_live.py` | WSL2 Ubuntu 24.04, qcc 12.2.0, QEMU 10.1.2 + KVM; Windows 11 for host tests | [QNX_VALIDATION](../qnx/QNX_VALIDATION.md) |

## Known open issues (not regressions; tracked in docs)

- No authentication on API (T-03) or gateway (T-01); any local QNX process may command `tazyn_controller`.
- Emergency requests have no replay protection beyond TTL; fault injection is enabled in the demo configuration.
- Adaptive strategy is slightly worse than fixed-time under balanced demand (s1) and in s4 (modeled).
- QNX timing figures come from a virtual target (QEMU/KVM inside WSL2 on Hyper-V); they show the loop meets its
  25 ms budget there, not real-time performance on hardware.
- City twin: incidents (accident / closed street) are not modelled yet, so E11 case (d) is not covered.
- Dashboard: speed slider shows ×4 during realtime (QNX) sessions that run at 1×; QNX `STATS` not displayed.
- QNX reply path (`controller_qnx.cpp`, reply assembly): `put()` relies on the 96-byte reserve and on `handle()` never
  returning an empty vector, without its own bounds check or assertion; no test covers `EVENTS_TRUNCATED` or the gateway
  PARSE reply (safety review 2026-12-06, low severity, pre-existing).
- Open items are listed in [SAFETY_BOUNDARIES](../safety/SAFETY_BOUNDARIES.md), [THREAT_MODEL](../safety/THREAT_MODEL.md)
  and [HAZARD_REGISTER](../safety/HAZARD_REGISTER.md).

## Next actions

Day plan: [SENSING_AND_SCALE_PLAN.md](../product/SENSING_AND_SCALE_PLAN.md) (rules verified 2026-12-07; repository
`FouadABT/tazyn` created and pushed, private until submission).

1. **Incidents (E11 case d):** accident / closed street, detectors flag the jam, rerouting advice; QNX health
   (`STATS`) on the dashboard. (E10 and E11 a–c passed on the QNX target on 2026-12-11.)
2. **Camera observation contract + virtual cameras (Dec 9)**, bottleneck engine and incidents (Dec 10).
3. **Demo polish for the video:** QNX `STATS` on the dashboard; speed control for realtime sessions; record the
   < 3 min video on the QNX path.
