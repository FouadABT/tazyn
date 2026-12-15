# TAZYN Failure Modes and Effects

Status: prototype, simulation only. Last reviewed against the code on 2026-12-06.

FMEA-style analysis per component. It is qualitative: no severity,
occurrence or detection ratings (RPN) have been assigned, because the
prototype has no field deployment and no failure-rate data. "Controller
response" describes what the deterministic controller (zone Z2 in
[SAFETY_BOUNDARIES.md](SAFETY_BOUNDARIES.md)) does when the failure happens;
for components outside the controller it describes how the failure reaches,
or is stopped at, the controller boundary.

Test names: C++ `suite.name` in [edge/qnx-controller/tests](../../edge/qnx-controller/tests/);
Python by file and function. "None" means no automated test covers the row.
"Host" means verified on the development host only. Nothing has been
executed on QNX.

Component overview:

| Component | Location | Runs where |
|---|---|---|
| Controller core | `edge/qnx-controller/src/`, `include/` | Host binary (tested); QNX binary (not built) |
| QNX front-end | `edge/qnx-controller/qnx/controller_qnx.cpp`, `ctl_qnx.cpp`, `qnx_ipc.hpp` | QNX only; **not compiled with `qcc` or run** (host-GCC preflight syntax check against stub headers passes; that is not a QNX build) |
| QNX gateway | `edge/qnx-controller/qnx/gateway_qnx.cpp` | QNX only; **not compiled with `qcc` or run** (same preflight; the broken string literal in the `QUIT` branch is fixed) |
| Host front-end | `edge/qnx-controller/host/main_host.cpp` | Development host |
| Wire adapter | `edge/protocol-adapters/src/tazyn_wire/` | Python |
| Optimizer | `services/traffic-optimizer/` | Python |
| Simulator | `packages/simulation-core/` | Python |
| Orchestrator + monitor | `services/simulation-orchestrator/` | Python |
| City API | `services/city-api/` | Python (FastAPI) |
| Dashboard | `apps/command-center/` | Browser (React) |

---

## 1. Controller core

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-01 | Illegal state transition requested by logic | `transition_allowed()` in `Controller::enter()` | `latch_fault("illegal_transition_...")` → `FAULT_ALL_RED`, red flash, latched | `safety.transition_table_has_no_unsafe_edges` (table); the fault path itself is unreachable through the public API and has no direct test |
| FM-02 | Conflicting aspects | `outputs_conflict()` in `enter()` | `latch_fault("conflicting_outputs")` | `safety.no_state_presents_conflicting_aspects`; `safety.invariants_hold_under_randomised_adversarial_input` (host) |
| FM-03 | Invalid configuration at start | `validate()` in `Controller` constructor | `start()` latches `invalid_config`; `RESET` refused | `config.invalid_config_latches_fault_on_start` (host) |
| FM-04 | Clock regression (`now` decreases) | `advance()` compares with `last_eval_ms_` | `latch_fault("clock_regression")` | `state_machine.clock_regression_latches_fault`; `test_fault_injection.py::test_clock_regression_is_a_fault` (host) |
| FM-05 | Large forward time step (late evaluation) | `advance()` compares the gap with `max_evaluation_gap_ms` (default 1000) | `EVT LATE_EVALUATION gap_ms=<n> limit_ms=<n>`, `late=` counter in `STATE`. At most one transition, effective at `now`: the next interval is displayed in full, nothing is replayed in the past, no fault. The current interval lasts longer than configured by up to the gap (H-07) | `state_machine.late_tick_never_skips_a_displayed_clearance`; fuzz test displayed-sequence check (`safety.invariants_hold_under_randomised_adversarial_input`); golden session (`LATE_EVALUATION` lines) |
| FM-06 | Invalid, stale, replayed or out-of-bounds recommendation | Ordered checks in `Controller::submit()` | Rejected with a stable code; `REC_REJECTED` event; plan and mode unchanged | `state_machine.rejects_each_invalid_recommendation_class`; `state_machine.cycle_limit_enforced`; s6 `invalid_recommendations_rejected` (host) |
| FM-07 | Optimizer silence after adaptive operation | `check_watchdog()` | `FALLBACK` mode, fixed plan, `WATCHDOG` event; recovers on next valid `REC` | `state_machine.watchdog_moves_to_fallback_and_recovers`; s5 `fallback_on_comm_loss` (host) |
| FM-08 | Accepted plan expires while heartbeats continue | `check_watchdog()` compares with `adaptive_plan_expires_ms_` | `EVT WATCHDOG plan=expired`, mode `FALLBACK` (`why=recommendation_plan_expired`), fixed plan for the next greens | `state_machine.plan_expiry_forces_fallback_even_with_heartbeats`; `wire.golden_session_matches` (host) |
| FM-09 | Emergency request invalid or conflicting | `request_emergency()` checks | Rejected (`PREEMPT_CONFLICT`, `EXPIRED`, ...); no state change | `state_machine.conflicting_emergency_rejected` (host) |
| FM-10 | Emergency never cleared | TTL expiry `check_emergency_expiry()`; hold cap in `green_target()` / `step_once()` | Hold ends at `emergency_max_hold_ms` (≤ `max_green_ms`) or TTL | `state_machine.emergency_hold_never_exceeds_max_green` (host) |
| FM-11 | Audit buffer overflow | Counter in `emit()` | Oldest events dropped at 4096; each loss counted in `dropped=` of `STATE` | None (no test fills the buffer) |
| FM-12 | Fault injected (demo) | `inject_fault()` checks `allow_fault_injection` | Latched fault, red flash, until `RESET`; refused when flag is off | `state_machine.operator_reset_restarts_with_clearance`; `state_machine.fault_injection_disabled_by_default`; `test_injected_fault_latches_all_red_flash_until_reset` (host) |

## 2. QNX front-end (`tazyn-controller`, `tazyn-ctl`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-20 | `SCHED_FIFO` priority refused (missing ability) | `pthread_setschedparam` return code | Warning printed; loop continues at default policy; actual policy printed | None (not run). `on_target.sh` prints the log |
| FM-21 | Control thread wakes late / overruns | `TimingStats::record()` lateness and miss counter (budget = half the period); `LATE_EVALUATION` when the gap exceeds `max_evaluation_gap_ms` | One transition at the late evaluation, effective at `now` (FM-05). Loop resynchronises if more than one period behind. **No fault or mode change on deadline miss** | None (not run). `on_target.sh` collects `STATS` after 60 s without asserting a bound |
| FM-22 | Priority inversion on the shared mutex | None in code | None; relies on QNX default mutex priority inheritance (stated in a comment, unverified) | None |
| FM-23 | `MsgReceive` returns an error | Return value | Server loop ends; process shuts down; control thread stops; no outputs updated | None |
| FM-24 | Malformed IPC message (wrong type, subtype, length) | Header checks before parsing | `MsgError(EINVAL)` or `ENOSYS`; controller state untouched | None (not run) |
| FM-25 | Reply exceeds 64 KiB (many buffered events) | Size check while copying, with room reserved for the terminal line | Terminal line always sent; excess `EVT` lines replaced by `EVT ... type=EVENTS_TRUNCATED count=<n>` (those events are lost) | None (not run) |
| FM-26 | `QUIT` received from any local client | `CommandProcessor` sets `quit_` | Process exits. Any local process can send it (T-06) | None. `on_target.sh` uses `QUIT` for shutdown |
| FM-27 | Process crash | None (no external supervisor or hardware watchdog) | Outputs undefined in a real system; in this project no outputs exist | None |
| FM-28 | Control thread and message thread give the controller times out of order (clock read before the lock; seen once on the 5-controller QEMU target, 2026-12-11) | Controller detects `now < last_eval` | Latches `clock_regression` → fault all red (fail-safe). Fixed: both threads read the time inside the lock | On target only (E11 runs on the fixed build); no host test (QNX threading) |

## 3. QNX gateway (`tazyn-gateway`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-30 | Source does not compile with `qcc` | Host-GCC preflight (`edge/qnx-tests/preflight/syntax_check.sh`, CI `qnx-preflight`) catches ordinary C++ errors; QNX-specific errors only by a real `qcc` build | Not applicable until built. The former broken string literal in the `QUIT` branch is fixed | Preflight `PREFLIGHT-OK` for all three QNX sources (2026-12-06, Ubuntu 24.04 GCC in Docker; stub headers, **not** a QNX build). No `qcc` build |
| FM-31 | Controller unreachable (`name_open` / `MsgSend` fails) | Return values in `forward()` | Client receives `ERR code=CONTROLLER_UNREACHABLE`; reconnect on next line. Controller unaffected | None |
| FM-32 | Gateway crashes or hangs | None | Controller keeps running; after an accepted `REC`, the watchdog moves to `FALLBACK` | Watchdog tested on host (FM-07); gateway itself untested |
| FM-33 | Over-long or malformed line, or no newline | `wire::parse()` on every line; buffer > 1024 bytes | `ERR v=1 code=PARSE detail=<reason>` answered by the gateway, line not forwarded; client dropped when no newline in sight | None for the gateway; parser limits tested in `wire.rejects_malformed_lines` |
| FM-34 | Idle or slow client holds the single slot | None (no timeout) | Other clients cannot connect; controller falls back when optimizer input stops | None |
| FM-35 | `QUIT` sent with leading whitespace or as a prefix (`QUITX`) | Verb compared after `wire::parse()` | `" QUIT v=1"` → `BYE v=1`, session closed, not forwarded; `QUITX v=1` is forwarded as an ordinary line and answered `ERR code=UNKNOWN_VERB` by the controller (T-05, fixed in source) | None (gateway not compiled or run; parser behaviour tested on host in `wire.*`) |
| FM-36 | Client vanishes without closing (network cut) | `poll()` idle timeout 15 s | Client dropped, gateway accepts the next connection; controller unaffected | E11b on target |
| FM-37 | Client resets the connection before a reply | `SIGPIPE` ignored, `send()` fails | Client dropped, gateway keeps running | None (review E11 finding 3) |

## 4. Host front-end (`tazyn-controller-host`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-40 | Config file missing or invalid | `parse_config()` errors | Exit code 2 or 3 with messages; controller never starts | `config.*` (parser); exit paths not tested |
| FM-41 | stdin closed (parent died) | `getline` fails | Process exits | Indirect (`SubprocessTransport.close()`) |
| FM-42 | Realtime mode on a general-purpose OS misses periods | `TimingStats` (host); `LATE_EVALUATION` above `max_evaluation_gap_ms` | Same one-transition-per-evaluation behaviour as FM-05; figures are not QNX measurements | `services/simulation-orchestrator/tests/test_runner_modes.py::test_realtime_mode_uses_controller_clock_and_decides_by_elapsed_time` (realtime host binary, monitor must report no violation; lateness itself not asserted) |
| FM-43 | Invalid `--period-ms` value that is not a number | `std::stoi` throws | Process terminates with an exception | None |

## 5. Wire adapter (Python `tazyn_wire`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-50 | Controller process exits | Empty `readline` → `ConnectionError` with stderr | Caller (runner / API) fails the session | None directly |
| FM-51 | Value contains a space or `=` | `format_line()` refuses; `safe_token()` sanitises reasons | Line never sent | `test_codec.py::test_format_refuses_invalid_values`, `test_safe_token` |
| FM-52 | Response never reaches a terminal line | None (blocking read; TCP has a 2 s timeout) | Caller blocks (subprocess) or raises (TCP) | None |
| FM-53 | C++ and Python disagree on protocol | Golden session file | Test failure | `wire.golden_session_matches`; `test_golden.py::*`; `test_cross_language.py::*` |

## 6. Optimizer (`tazyn_optimizer`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-60 | Missing, stale or low-confidence observation | Gate at the top of `QueueWeightedStrategy.propose()` | Optimizer withholds; controller times out to `FALLBACK` | `test_withholds_on_failed_stale_or_low_confidence_data`; s5 `no_recommendation_from_failed_sensors` |
| FM-61 | Proposal outside controller bounds | Optimizer clamps to known `Bounds`; controller validates independently | Controller rejects anything still out of bounds | `test_proposals_always_within_bounds_and_step`; s6 |
| FM-62 | Optimizer's `Bounds` differ from controller config | None in optimizer | Controller rejects; recommendations wasted, fixed or fallback plan continues | Indirect (s6) |
| FM-63 | Optimizer crash / offline | Runner stops sending | Watchdog → `FALLBACK` | s5 `fallback_on_comm_loss` |
| FM-64 | Plausible but wrong demand estimate | None | Accepted if within bounds; effect limited by step and cycle limits | None |

## 7. Simulator (`tazyn_sim`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-70 | Invalid scenario file | `parse_scenario()` raises `ScenarioError` | Run does not start | `test_sim.py::test_scenario_validation`, `test_all_repository_scenarios_load` |
| FM-71 | Non-deterministic trace | Seeded RNG | Not applicable | `test_sim.py::test_same_seed_same_trace`, `test_different_seed_differs` |
| FM-72 | Vehicles discharge on non-green | Model only discharges on `G` | Not applicable | `test_sim.py::test_no_discharge_on_red_or_yellow` |
| FM-73 | Simulator cannot show the consequences of an unsafe state | By design: no collision model | Safety is judged by the monitors, never by simulated traffic outcomes | n/a |

## 8. Orchestrator and safety monitor (`tazyn_orchestrator`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-80 | Monitor misses a violation between samples | Aspects and displayed state sampled once per `step_ms` (500 ms in all scenarios); `observe_state()` flags a displayed state that is neither equal to nor one legal step from the previous sample | Audit-trail checks cover transitions; a skipped displayed interval is detected; anomalies shorter than one step are not observed | `test_monitor_detects_conflicting_aspects`, `test_monitor_detects_short_yellow_and_illegal_edge`, `test_monitor_detects_skipped_displayed_clearance` (monitor can detect) |
| FM-81 | Declared property silently not evaluated | Integration test compares declared vs evaluated sets | Test failure | `tests/integration/test_scenarios.py::test_scenario_safety_properties` |
| FM-82 | Monitor and controller share a wrong assumption | Independent implementations (C++ trace checker, Python monitor) | A shared specification error would pass both | None (inherent) |
| FM-83 | Controller binary missing | `host_controller_binary()` raises | Tests report `BLOCKED (environment)` via `pytest.skip`, never pass | `tests/conftest.py` |
| FM-84 | City link to a QNX controller lost (E11) | Reply timeout 0.5 s, `ERR`, frozen clock | All red (fail-safe cut recorded with its cause), background reconnect; display resumes at the controller's next all red | `test_lost_link_reconnects_and_display_resumes_at_the_controllers_clearance`, `test_a_failed_resume_never_leaves_the_crossroad_lost_for_good`; E11b on target |
| FM-85 | Controller audit events dropped or truncated | STATE `dropped=` rises, `EVENTS_TRUNCATED` event | `INV-7 audit trail incomplete` violation | `test_dropped_or_truncated_audit_events_are_explicit_violations` |
| FM-86 | Controller fault output `RF` shown in a non-fault state | Agent checks state `FAULT_ALL_RED` | Rejected, all red, display violation | `test_fault_output_outside_the_fault_state_is_a_violation_not_a_failsafe_cut` |
| FM-87 | Emergency request evaluated at an already-displayed instant (simulation clock) | Display monitor (yellow one step short) | Requests queued and sent right after the step's TICK, state re-read before display | `test_ambulance_gets_preemption_decided_by_the_controller_and_nothing_unsafe_is_shown` |

## 9. City API (`tazyn_api`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-90 | Live session crashes | Exception handler in `LiveSession._loop()` | Error frame broadcast; controller subprocess remains until `stop` | None (marked `pragma: no cover`) |
| FM-91 | Slow WebSocket client | Bounded queue (32) | Oldest frame dropped; session never blocks | None |
| FM-92 | Unknown scenario / bad request | Pydantic validation, explicit checks | HTTP 400/404/409; no controller command sent | `test_api.py::test_unknown_scenario_404`, `test_inject_without_session_conflict` |
| FM-93 | Unknown `invalid_kind` in an injection request | `KeyError` after the command was sent | HTTP 400, but the line has already reached the controller (controller rejects or accepts it on its own merits) | None |
| FM-94 | Unauthenticated control commands | None (T-03) | Controller validates content only | None |

## 10. Dashboard (`command-center`)

| ID | Failure mode | Detection | Controller response / fallback | Test coverage |
|---|---|---|---|---|
| FM-100 | Simulated data presented as real | `ProvenanceBanner` on every view | Not applicable | `App.test.tsx`: "never presents a host controller as QNX or as field equipment", "shows a neutral label when no controller is connected" |
| FM-101 | Telemetry connection lost | `useTelemetry` reconnect logic | Controller unaffected (dashboard is read-mostly) | None |
| FM-102 | Operator presses "Latch controller fault" / "Operator reset" by mistake | None (no confirmation) | Fault is fail-safe; reset restarts with full clearance | None |
