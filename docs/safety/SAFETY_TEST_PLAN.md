# TAZYN Safety Test Plan

Status: prototype, simulation only. Last reviewed against the code on 2026-12-06.

This plan describes how the safety invariants in
[SAFETY_BOUNDARIES.md](SAFETY_BOUNDARIES.md) are verified, how to run the
tests, what the current results are, and what is **not** tested yet.

> Passing these tests shows that the implementation behaves as specified
> **on the development host**. It is not certification, it is not evidence of
> compliance with any standard, and it is not evidence about QNX behaviour.
> No test in this repository has been executed on QNX.

---

## 1. Principles

1. **Deterministic.** Fixed seeds, no wall-clock dependence in assertions, no
   network. The controller core never reads a clock; tests pass `now`.
2. **Two independent checkers.** Each safety property is checked by the C++
   trace checker ([trace_checker.hpp](../../edge/qnx-controller/tests/trace_checker.hpp))
   and, end-to-end, by a separate Python implementation
   ([safety_monitor.py](../../services/simulation-orchestrator/src/tazyn_orchestrator/safety_monitor.py)).
   Both re-derive properties from the audit trail and reported aspects instead
   of calling the controller's own timing logic.
3. **Targeted + adversarial.** Every invariant needs at least one targeted test
   and coverage by the randomised property test or a scenario property.
4. **No silent skips.** A missing prerequisite is reported as `BLOCKED` with a
   reason (`pytest.skip("BLOCKED ...")` in [tests/conftest.py](../../tests/conftest.py));
   a missing contract fixture is a **failure** (`wire.golden_session_matches`).
5. **Same binary on target.** The C++ tests use a dependency-free harness
   ([test_framework.hpp](../../edge/qnx-controller/tests/test_framework.hpp)) so the
   identical test binary can be cross-compiled and run on QNX.

## 2. Test levels

| Level | What it covers | Where | Runs on |
|---|---|---|---|
| **Unit** | Config validation, state machine behaviour, wire grammar, optimizer rules, simulator, contracts | `edge/qnx-controller/tests/test_config.cpp`, `test_state_machine.cpp`, `test_wire.cpp`; `services/traffic-optimizer/tests/`; `packages/*/tests/`; `edge/protocol-adapters/tests/test_codec.py` | Host (C++ and Python) |
| **Property-based (randomised adversarial)** | INV-1, INV-2, INV-3 under random commands, replays, stale and out-of-range inputs, emergencies, heartbeats and irregular time steps (100 ms, sometimes 0.5–15 s). 40 seeds × 30 simulated minutes, deterministic LCG; every tick checked for conflicting aspects and for a displayed state that skips a step (state at consecutive ticks must be equal or one legal transition apart); the full audit trail checked by the trace checker (intervals at least the configured duration, at most the largest evaluation gap longer); no input may cause a fault | `test_safety_properties.cpp`: `safety.invariants_hold_under_randomised_adversarial_input` | Host |
| **Model / exhaustive** | All states free of conflicts; transition table free of unsafe edges | `safety.no_state_presents_conflicting_aspects`, `safety.transition_table_has_no_unsafe_edges` | Host |
| **Cross-language golden contract** | Byte-exact wire session (commands, `EVT` audit lines, terminal lines) shared by C++ and Python; enum alignment | [golden_session.txt](../../packages/event-schemas/wire/v1/golden_session.txt); `wire.golden_session_matches`; `edge/protocol-adapters/tests/test_golden.py`; `tests/contracts/test_cross_language.py` | Host |
| **Scenario integration** | Six scenarios run against the real host controller binary through the wire protocol; declared safety properties evaluated by the Python monitor; reproducibility | `tests/integration/test_scenarios.py`; scenarios in [simulations/scenarios](../../simulations/scenarios/) | Host |
| **Runner modes** | Runner against the host binary in realtime mode (`--realtime`): controller clock used for `t_ms`, optimizer consulted by elapsed time, provenance `clock=realtime`, no monitor violation | `services/simulation-orchestrator/tests/test_runner_modes.py` | Host (general-purpose OS; not a timing measurement) |
| **Fault injection** | Latched fault until reset, refusal without the flag, clock regression, monitor self-checks (conflicting aspects, short yellow / illegal edge, skipped displayed clearance); scenario-level optimizer loss, sensor failure, invalid recommendations | `tests/fault-injection/test_fault_injection.py`; scenarios s5 and s6; dashboard injection endpoint (`/api/session/inject`) | Host |
| **API / UI provenance** | API health/meta report simulation; `qnx_controller_connected` is `false` with the host controller; frames carry provenance; UI never labels a host controller as QNX or field equipment | `services/city-api/tests/test_api.py`; `apps/command-center/src/App.test.tsx` | Host |
| **QNX preflight (not a QNX build)** | The three QNX sources compile with host GCC `-fsyntax-only` against hand-written stub declarations of the QNX APIs. Catches ordinary C++ errors only | `edge/qnx-tests/preflight/syntax_check.sh` (stubs in `edge/qnx-tests/preflight/stubs/sys/*.h`); CI job `qnx-preflight` | Host. Result 2026-12-06 (Ubuntu 24.04 GCC in Docker): all three `PREFLIGHT-OK`. **Not QNX evidence** |
| **On-target QNX** | Unit tests on QNX; `SCHED_FIFO` control loop start; native IPC round trips; `STATS` after 60 s; `FIXED_TIME` without input; shutdown | [edge/qnx-tests/on_target.sh](../../edge/qnx-tests/on_target.sh), driven by [deploy_and_test.sh](../../edge/qnx-tests/deploy_and_test.sh) | **Not run** (QNX SDP not installed; target not available) |

Known weaknesses of the on-target script as written: step 3 sends two
recommendations that are expected to be rejected but only checks the exit
code of `tazyn-ctl`, not the `REJECTED` result; step 4 prints `STATS` without
any pass/fail bound on lateness or misses.

## 3. Commands

All commands run from the repository root.

| Purpose | Command |
|---|---|
| Check prerequisites (host and QNX environment) | `python tools/tazyn.py doctor` |
| Install dependencies | `python tools/tazyn.py bootstrap` |
| **Everything available** (host build, ctest, pytest with `-rs`, vitest; QNX reported as BLOCKED) | `python tools/tazyn.py test` |
| Linux GCC build + ctest in Docker (Ubuntu 24.04; host build, not QNX) | `docker build -f infrastructure/docker/Dockerfile --target controller .` |
| QNX preflight syntax check (host compiler, stub headers; not a QNX build) | `sh edge/qnx-tests/preflight/syntax_check.sh` |
| Build the host controller and test binary | `python tools/tazyn.py build` |
| All C++ suites | `ctest --test-dir build/host --output-on-failure` |
| One C++ suite (`config`, `state_machine`, `safety`, `wire`) | `ctest --test-dir build/host -R controller.safety --output-on-failure` |
| List or run C++ cases directly | `build/host/tazyn_controller_tests --list` / `build/host/tazyn_controller_tests --suite safety` (`.exe` on Windows) |
| All Python tests | `uv run pytest` |
| Safety-relevant Python suites only | `uv run pytest tests/integration tests/fault-injection tests/contracts -q` |
| Python tests that do not need the controller binary | `uv run pytest -m "not needs_controller"` |
| One scenario with property report | `python tools/tazyn.py sim s5-communication-failure --strategy queue-weighted` |
| Benchmarks (modeled) for all scenarios | `python tools/tazyn.py bench --all` |
| Lint, format, schema freshness, eslint, tsc | `python tools/tazyn.py lint` |
| Dashboard tests | `npm test` in `apps/command-center` |
| QNX cross-build (requires sourced QNX SDP 8.0) | `python tools/tazyn.py qnx-build` |
| Deploy and run on-target tests (POSIX shell, QNX target) | `python tools/tazyn.py qnx-deploy <target-ip>` or `sh edge/qnx-tests/deploy_and_test.sh <target-ip> build/qnx-x86_64` |
| On the target directly | `sh /tmp/tazyn/on_target.sh /tmp/tazyn` |

## 4. Controller test suites

38 C++ test cases in four `ctest` entries (`controller.config`,
`controller.state_machine`, `controller.safety`, `controller.wire`). The
`state_machine` tests drive the controller with a 100 ms periodic `Loop`
helper, like the real front-ends; only the late-evaluation test jumps time on
purpose.

| Suite | Cases |
|---|---|
| `config` (10) | `defaults_are_valid`, `rejects_short_yellow`, `rejects_min_green_above_max_green`, `rejects_fixed_plan_outside_bounds`, `rejects_cycle_limit_below_fixed_cycle`, `parses_valid_text`, `rejects_unknown_key_and_bad_number`, `rejects_duplicate_keys`, `parse_applies_validation`, `invalid_config_latches_fault_on_start` |
| `state_machine` (17) | `deterministic_startup_sequence`, `full_fixed_cycle_timing`, `late_tick_never_skips_a_displayed_clearance`, `plan_expiry_forces_fallback_even_with_heartbeats`, `accepted_recommendation_applies_from_next_green_only`, `watchdog_moves_to_fallback_and_recovers`, `rejects_each_invalid_recommendation_class`, `cycle_limit_enforced`, `emergency_for_conflicting_group_uses_clearance`, `emergency_received_late_in_green_ends_at_request_time`, `emergency_hold_never_exceeds_max_green`, `cleared_emergency_lets_green_finish_its_plan`, `conflicting_emergency_rejected`, `clock_regression_latches_fault`, `operator_reset_restarts_with_clearance`, `fault_injection_disabled_by_default`, `reset_refused_when_not_in_fault` |
| `safety` (5) | `invariants_hold_under_randomised_adversarial_input`, `identical_inputs_produce_identical_audit_trail`, `no_state_presents_conflicting_aspects`, `transition_table_has_no_unsafe_edges`, `no_optimizer_input_runs_fixed_plan` |
| `wire` (6) | `parses_valid_line`, `rejects_malformed_lines`, `integer_fields_are_strict`, `every_command_yields_exactly_one_terminal_line`, `tick_refused_in_realtime_mode`, `golden_session_matches` |

## 5. Current results (host only)

| Item | Result | Platform |
|---|---|---|
| C++ controller tests | 38 of 38 cases pass | Development host (Windows, clang 22; portable build). Not QNX |
| C++ controller tests, Linux GCC | `ctest` 4 of 4 entries pass | Ubuntu 24.04 GCC in Docker (`infrastructure/docker/Dockerfile`, target `controller`). Host build, not QNX |
| Python suite (unit, contracts, integration, fault injection, runner modes, API) | Pass | Development host |
| Scenario safety properties | 59 of 59 declared properties pass | Host controller, simulation clock |
| QNX preflight syntax check | All three QNX sources `PREFLIGHT-OK` (2026-12-06, Ubuntu 24.04 GCC in Docker) | Host compiler with stub headers. **Not a QNX build, not QNX evidence** |
| QNX build | **Not done** (QNX SDP not installed) | — |
| QNX on-target tests | **Not done** | — |

Breakdown of the 59 scenario properties (one result per property instance;
`emergency_served` is evaluated once per emergency request, `fallback_on_comm_loss`
once per offline window):

| Scenario | Strategies | Properties per run | Total |
|---|---|---|---|
| s1-balanced | fixed-time, queue-weighted | 5 (`no_conflicting_aspects`, `clearance_intervals`, `timing_bounds`, `deterministic_startup`, `no_faults`) | 10 |
| s2-unequal-demand | fixed-time, queue-weighted | 5 | 10 |
| s3-sudden-congestion | fixed-time, queue-weighted | 5 | 10 |
| s4-emergency-priority | fixed-time, queue-weighted | 5 + 3 × `emergency_served` | 16 |
| s5-communication-failure | queue-weighted | 5 + `fallback_on_comm_loss` + `no_recommendation_from_failed_sensors` | 7 |
| s6-invalid-recommendation | queue-weighted | 5 + `invalid_recommendations_rejected` | 6 |
| **Total** | | | **59** |

The same counts appear in the generated benchmark files under
`artifacts/benchmarks/*.json` (controller `tazyn-controller-host`, platform
`host`, clock `simulation`).

## 6. Traceability matrix

Python test IDs are abbreviated by file: `test_scenarios` =
`tests/integration/test_scenarios.py`, `test_fault_injection` =
`tests/fault-injection/test_fault_injection.py`, `test_strategies` =
`services/traffic-optimizer/tests/test_strategies.py`, `test_golden` =
`edge/protocol-adapters/tests/test_golden.py`, `test_cross_language` =
`tests/contracts/test_cross_language.py`, `test_host_controller` =
`edge/protocol-adapters/tests/test_host_controller.py`.

| Invariant | C++ tests | Python / scenario tests | QNX |
|---|---|---|---|
| INV-1 no conflicting greens | `safety.no_state_presents_conflicting_aspects`, `safety.invariants_hold_under_randomised_adversarial_input` | property `no_conflicting_aspects` (all scenarios) via `test_scenarios::test_scenario_safety_properties`; `test_fault_injection::test_monitor_detects_conflicting_aspects` | Not run |
| INV-2 validated clearance | `safety.transition_table_has_no_unsafe_edges`, `state_machine.full_fixed_cycle_timing`, `state_machine.late_tick_never_skips_a_displayed_clearance`, `state_machine.emergency_for_conflicting_group_uses_clearance`, `safety.invariants_hold_under_randomised_adversarial_input` (trail and displayed sequence) | property `clearance_intervals` (all scenarios, incl. `INV-2 displayed sequence`); `test_fault_injection::test_monitor_detects_short_yellow_and_illegal_edge`; `test_fault_injection::test_monitor_detects_skipped_displayed_clearance` | Not run |
| INV-3 invalid timing rejected | all 10 `config.*`; `state_machine.rejects_each_invalid_recommendation_class`, `state_machine.cycle_limit_enforced`, `state_machine.emergency_hold_never_exceeds_max_green`, `safety.invariants_hold_under_randomised_adversarial_input` | properties `timing_bounds` (all), `invalid_recommendations_rejected` (s6); `test_host_controller::test_tick_and_recommendation`; `test_strategies::test_proposals_always_within_bounds_and_step` | Not run (on-target step 3 sends one out-of-bounds `REC` but does not assert the result) |
| INV-4 expired recommendations rejected | `state_machine.rejects_each_invalid_recommendation_class`, `state_machine.accepted_recommendation_applies_from_next_green_only`, `state_machine.plan_expiry_forces_fallback_even_with_heartbeats`, `state_machine.clock_regression_latches_fault`, `safety.invariants_hold_under_randomised_adversarial_input` | property `invalid_recommendations_rejected` (s6: `expired`, `replay`, `future_timestamp`, `low_confidence`, `bad_version`, ...) | Not run (on-target step 3 sends one expired `REC`, result not asserted) |
| INV-5 unauthenticated requests rejected | **Not implemented.** Exposure controls only: `state_machine.fault_injection_disabled_by_default`, `wire.tick_refused_in_realtime_mode` | `test_fault_injection::test_fault_injection_refused_without_flag` | Not implemented |
| INV-6 defined fallback | `state_machine.watchdog_moves_to_fallback_and_recovers`, `state_machine.plan_expiry_forces_fallback_even_with_heartbeats`, `safety.no_optimizer_input_runs_fixed_plan`, `wire.golden_session_matches` (`WATCHDOG plan=expired`) | property `fallback_on_comm_loss` (s5); `test_strategies::test_withholds_on_failed_stale_or_low_confidence_data` | Not run (on-target step 5 checks `FIXED_TIME` without input) |
| INV-7 auditable transitions | `wire.golden_session_matches`, `wire.every_command_yields_exactly_one_terminal_line`, `safety.identical_inputs_produce_identical_audit_trail` | `test_golden::test_every_golden_output_parses_and_ends_with_one_terminal`, `test_golden::test_golden_is_not_empty`, `test_cross_language::test_golden_state_lines_validate_against_python_enums`, `test_cross_language::test_python_enums_exist_in_cpp` | Not run |
| INV-8 deterministic startup/restart | `state_machine.deterministic_startup_sequence`, `state_machine.operator_reset_restarts_with_clearance`, `state_machine.reset_refused_when_not_in_fault`, `config.invalid_config_latches_fault_on_start`, `safety.identical_inputs_produce_identical_audit_trail`, `wire.golden_session_matches` | property `deterministic_startup` (all scenarios); `test_scenarios::test_runs_are_reproducible`; `test_fault_injection::test_injected_fault_latches_all_red_flash_until_reset`; `packages/simulation-core/tests/test_sim.py::test_same_seed_same_trace` | Not run |
| INV-9 emergency via validated transitions | `state_machine.emergency_for_conflicting_group_uses_clearance`, `state_machine.emergency_received_late_in_green_ends_at_request_time`, `state_machine.emergency_hold_never_exceeds_max_green`, `state_machine.cleared_emergency_lets_green_finish_its_plan`, `state_machine.conflicting_emergency_rejected`, `safety.invariants_hold_under_randomised_adversarial_input` | property `emergency_served` (s4, 3 requests per strategy) together with `clearance_intervals` and `timing_bounds` | Not run |
| INV-10 sensor failure cannot authorize unsafe phases | `safety.no_optimizer_input_runs_fixed_plan` | `test_strategies::test_withholds_on_failed_stale_or_low_confidence_data`, `test_strategies::test_proposals_always_within_bounds_and_step`; property `no_recommendation_from_failed_sensors` (s5) | Not run |

## 7. Evidence recording rules

1. **Label the platform.** Every result states where it ran: `host` (portable
   build, OS and compiler named) or `qnx` (target identity from `uname -a`).
   Host results are never reported as QNX results. Realtime figures from the
   host binary describe a general-purpose OS and must not be presented as
   real-time measurements.
2. **Record the context.** Commit hash (or `uncommitted`), UTC date, OS,
   compiler, Python, Node and QNX SDP versions, exact command, full output.
   `python tools/tazyn.py test` prints a per-area summary to include.
3. **BLOCKED is not PASS.** A missing toolchain, SDK or target is reported as
   `BLOCKED` with the reason. A QNX item is never marked done without on-target
   logs.
4. **QNX evidence location.** `deploy_and_test.sh` writes
   `artifacts/evidence/qnx-<UTC timestamp>/` (`host.txt`, `on_target.log`);
   `artifacts/` is git-ignored. Copy only reviewed, redacted logs to
   `docs/qnx/evidence/` (an explicit exception in `.gitignore`), and summarise
   them in `docs/qnx/QNX_VALIDATION.md`. Preflight results are not QNX
   evidence and do not go there.
5. **Benchmarks are modeled.** Files in `artifacts/benchmarks/` come from the
   internal point-queue simulator and record controller implementation,
   platform and clock. They are not real-world measurements.
6. **Golden fixture changes are deliberate.** Regenerate
   `golden_session.txt` only with `tools/regen_golden.py` for an intentional
   protocol change, and review the diff line by line.
7. **New safety tests fail first.** A test added for a defect must be shown
   to fail before the fix and pass after it; update §6 in the same change.
8. **Never weaken an assertion to make a test pass.** Changing an expected
   value or a bound needs a written reason in the change description.

## 8. Not yet tested

| Area | Gap |
|---|---|
| QNX build | `qcc` cross-build never run. Only the host-GCC preflight syntax check against stub headers exists, which is not a QNX build |
| QNX timing | Wake-up jitter, deadline misses, behaviour under CPU load, `SCHED_FIFO` priority actually granted |
| QNX IPC | Round-trip latency, malformed messages, disconnect pulses, reply truncation at 64 KiB (`EVENTS_TRUNCATED`), multiple concurrent clients |
| Priority inheritance | Contention on the shared mutex between the server thread (which parses and formats strings while holding it) and the control thread; no measurement or test |
| Deadline-miss handling | Controller records late evaluations (`LATE_EVALUATION`) but has no further reaction; lateness is not asserted against any bound on any platform |
| Long-duration soak | Longest runs are 30 simulated minutes per fuzz seed and 35 simulated minutes per scenario; no realtime soak (hours/days) on host or QNX |
| Network fault injection on a real link | Gateway disconnects, partial lines, latency, packet loss, idle clients, flooding |
| Gateway `QUIT` handling | Parsed-verb check (T-05 fix) has no automated test: the gateway is QNX-only and has not been built or run |
| Live API session through the gateway | `TAZYN_QNX_GATEWAY` / `open_qnx_gateway()` never exercised against a real `tazyn-gateway` |
| Audit buffer overflow | Drop at 4096 events (counted in `dropped=`) is untested |
| Golden session coverage | Reject codes `FUTURE_TIMESTAMP`, `TTL_OUT_OF_RANGE`, `STEP_TOO_LARGE`, `CYCLE_TOO_LONG`, `BAD_ID`, `BAD_APPROACH`, `NOT_PERMITTED` are not in the golden session |
| Authentication | Nothing to test: not implemented (INV-5) |
| Coverage measurement | No code-coverage or mutation-testing tooling is configured |
| Field equipment | No output drivers, conflict monitor or hardware watchdog exist to test |
