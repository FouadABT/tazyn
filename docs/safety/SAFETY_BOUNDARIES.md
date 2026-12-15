# TAZYN Safety Boundaries

Status: prototype. Applies to the TAZYN Flow MVP in this repository.
Last reviewed against the code on 2026-12-06.

> **Read this first.** TAZYN is a research prototype that runs against a
> **simulated** intersection. It is not a certified traffic signal controller,
> it has not been assessed against any functional-safety or traffic-signal
> standard, and it must **never be connected to public traffic signals** or to
> any equipment that can affect real road users. A passing software test is
> not certification. QNX does not make an application safe by itself: it
> provides scheduling, isolation and message passing that a safe design can
> use, but the safety argument has to come from the design, its verification
> and the field equipment around it.

Related documents: [HAZARD_REGISTER.md](HAZARD_REGISTER.md),
[THREAT_MODEL.md](THREAT_MODEL.md), [FAILURE_MODES.md](FAILURE_MODES.md),
[SAFETY_TEST_PLAN.md](SAFETY_TEST_PLAN.md).

---

## 1. Scope

The system under consideration is one simulated four-way intersection with two
conflicting signal groups:

- `NS` = north + south approaches, `EW` = east + west approaches
  ([types.hpp](../../edge/qnx-controller/include/tazyn/controller/types.hpp)).
- The intersection model has one lane per approach, no pedestrian signals, no
  protected turn phases and no overlaps
  ([demo.py](../../packages/domain-contracts/src/tazyn_contracts/demo.py)).
  Everything below is limited to that model.

Status vocabulary used in this document:

| Status | Meaning |
|---|---|
| **Verified on host** | Mechanism implemented; the named tests pass on the development host (portable C++ build and/or Python suite). |
| **Not verified on QNX** | No QNX build or on-target execution exists yet (QNX SDP not installed in this environment). Applies to every invariant. |
| **Not implemented** | No mechanism exists in the code. |
| **Partial** | Mechanism exists but has a known gap described in the row. |

Host evidence at the time of writing: the C++ test binary runs 38 test cases
across the `config`, `state_machine`, `safety` and `wire` suites, all passing
(Windows/clang 22, and Linux GCC on Ubuntu 24.04 in Docker: `ctest` 4 of 4);
the Python suite passes, including all six scenarios, where 59 of 59 declared
scenario safety properties pass (see [SAFETY_TEST_PLAN.md](SAFETY_TEST_PLAN.md) §5).

---

## 2. Three zones

TAZYN separates the system into three zones. Only the middle zone decides what
the signals show.

| Zone | Contents | Trust | May decide aspects? |
|---|---|---|---|
| **Z1 — Untrusted intelligence** | Traffic optimizer and any future AI/ML/LLM component; cloud or city services; sensor estimates (simulated detectors); user and operator commands from the dashboard/API; anything arriving over a network (TCP gateway). | Untrusted. Every input is treated as possibly wrong, stale, replayed or malicious. | **No.** It can only *propose* timing (`REC`), *request* priority (`EMERG`), or send operator commands, all of which the controller validates. |
| **Z2 — Deterministic controller** | Portable C++ core `tazyn_controller_core`: [state_machine.cpp](../../edge/qnx-controller/src/state_machine.cpp), [config.cpp](../../edge/qnx-controller/src/config.cpp), [wire.cpp](../../edge/qnx-controller/src/wire.cpp); hosted by [main_host.cpp](../../edge/qnx-controller/host/main_host.cpp) (development host) or [controller_qnx.cpp](../../edge/qnx-controller/qnx/controller_qnx.cpp) (QNX, **not yet compiled or run**). | Trusted to the extent it is verified. It never reads a clock itself; every call receives `now`. | **Yes, and only it.** Aspects are a pure function of state: `outputs_for()`. |
| **Z3 — Field equipment** | In a real deployment: output drivers, load switches, lamps, a hardware conflict monitor / malfunction management unit (MMU), detectors, cabinet power. **In this project it is entirely simulated**: the aspects in the `STATE` line drive [simulation-core](../../packages/simulation-core/src/tazyn_sim/model.py). | Not present. No output driver, no hardware conflict monitor, no hardware watchdog exists in this repository. | Not applicable. |

```mermaid
flowchart LR
  subgraph Z1["Z1 - Untrusted intelligence (advisory only)"]
    SENS["Sensor estimates<br/>(simulated detectors)"]
    OPT["traffic-optimizer<br/>Strategy.propose()"]
    AI["Future AI / LLM / cloud<br/>(not integrated)"]
    UI["Dashboard + city-api<br/>(no authentication)"]
    NET["Network client<br/>(TCP, no authentication)"]
  end

  subgraph Z2["Z2 - Deterministic controller (sole authority over aspects)"]
    GW["tazyn-gateway (QNX)<br/>syntax check + forward, no control logic"]
    WIRE["wire::parse()<br/>CommandProcessor::handle()"]
    SM["Controller<br/>submit() / request_emergency()<br/>kAllowedTransitions / latch_fault()"]
  end

  subgraph Z3["Z3 - Field equipment (SIMULATED in this project)"]
    OUT["Aspects = outputs_for(state)"]
    MODEL["IntersectionModel<br/>(point-queue simulator)"]
  end

  MON["Independent monitors (read-only)<br/>safety_monitor.py, trace_checker.hpp"]

  SENS --> OPT
  OPT -->|"REC (proposal)"| WIRE
  AI -.->|"would have to use REC like OPT"| WIRE
  UI -->|"EMERG / RESET / FAULT / invalid REC"| WIRE
  NET --> GW -->|"QNX MsgSend"| WIRE
  WIRE --> SM --> OUT --> MODEL
  MODEL -->|"simulated detections"| SENS
  SM -.->|"EVT audit + STATE"| MON
```

The boundary is enforced in one place: every command that can change
behaviour enters through `wire::parse()` and `CommandProcessor::handle()`
([wire.cpp](../../edge/qnx-controller/src/wire.cpp)) and is then validated by
the `Controller` methods. The optimizer, the orchestrator, the API and the
gateway contain no control logic; they cannot set an aspect, a state or a
duration directly.

---

## 3. Permitted transitions

The complete transition table is `kAllowedTransitions` in
[state_machine.cpp](../../edge/qnx-controller/src/state_machine.cpp):

| From | To | Interval that must elapse first |
|---|---|---|
| `INIT_ALL_RED` | `NS_GREEN` | `startup_all_red_ms` |
| `NS_GREEN` | `NS_YELLOW` | active green (bounded, see INV-3) |
| `NS_YELLOW` | `ALL_RED_AFTER_NS` | `yellow_ms` |
| `ALL_RED_AFTER_NS` | `EW_GREEN` | `all_red_ms` |
| `EW_GREEN` | `EW_YELLOW` | active green |
| `EW_YELLOW` | `ALL_RED_AFTER_EW` | `yellow_ms` |
| `ALL_RED_AFTER_EW` | `NS_GREEN` | `all_red_ms` |
| `FAULT_ALL_RED` | `INIT_ALL_RED` | operator `RESET` only |
| *any* | `FAULT_ALL_RED` | none (always permitted; see below) |

There is no green-to-green edge and no edge that skips a yellow or an all-red
interval. `transition_allowed()` implements the table; `Controller::enter()`
checks it on every transition and latches a fault
(`illegal_transition_<from>_to_<to>`) if it is ever violated. The Python
monitor holds an independent copy of the same table (`ALLOWED` in
[safety_monitor.py](../../services/simulation-orchestrator/src/tazyn_orchestrator/safety_monitor.py)).

### Fail-safe state and its known limitation

`FAULT_ALL_RED` presents `RedFlash` on both groups (`outputs_for()`), clears
any emergency and adaptive plan, sets mode `FAULT`, and **latches until an
operator `RESET`** (`Controller::operator_reset()`), which restarts through
`INIT_ALL_RED` and the full startup clearance. A reset is refused when the
configuration is invalid or when the controller is not in fault.

Because "any → `FAULT_ALL_RED`" is always allowed, the controller can go
**directly from a green to red flash with no yellow** (for example on clock
regression or an injected fault while `NS_GREEN` is active). This is the
fail-safe direction in this software model, but it is **not** how real
controllers are built: real installations handle green-to-flash transitions
with specific rules (for example, required clearance before entering flash,
and defined flash colours per approach) and with independent hardware — a
conflict monitor / MMU and a cabinet flash transfer — that forces flash when
the controller misbehaves. TAZYN has neither the rules nor the hardware. This
is a **known limitation** (hazard H-13).

---

## 4. Required invariants

Each row names the mechanism (file and function) and the tests that verify it.
C++ tests are `suite.name` in
[edge/qnx-controller/tests](../../edge/qnx-controller/tests/). Python tests are
pytest node IDs. Scenario properties are evaluated by `Runner._properties()` in
[runner.py](../../services/simulation-orchestrator/src/tazyn_orchestrator/runner.py)
and asserted by `tests/integration/test_scenarios.py::test_scenario_safety_properties`.

### INV-1 — Conflicting phases are never green simultaneously

Stronger form implemented: `NS` and `EW` are never both *permissive*
(green **or** yellow) at the same time.

- **Mechanism.** `outputs_for()` maps each state to an aspect pair; no state
  maps to two permissive aspects. `outputs_conflict()` defines the conflict.
  `Controller::enter()` re-checks the aspects of every new state and calls
  `latch_fault("conflicting_outputs")` if they conflict (defence in depth;
  unreachable by construction). All in
  [state_machine.cpp](../../edge/qnx-controller/src/state_machine.cpp).
- **Tests.**
  - `safety.no_state_presents_conflicting_aspects` (exhaustive over all 8 states)
  - `safety.invariants_hold_under_randomised_adversarial_input` (40 seeds × 30 simulated minutes; checks `outputs_conflict()` after every tick)
  - Scenario property `no_conflicting_aspects` (all 6 scenarios, every 500 ms step, independent Python check `SafetyMonitor.observe_aspects()`)
  - `tests/fault-injection/test_fault_injection.py::test_monitor_detects_conflicting_aspects` (the monitor itself can detect a violation)
- **Status.** Verified on host. Not verified on QNX.
- **Limits.** The conflict model is hard-coded for two groups; the
  `ConflictMatrix` contract in Python is not consumed by the controller. Both
  monitors check the aspects the controller *reports*, not measured lamp
  outputs (there are none).

### INV-2 — Only validated clearance transitions are used

- **Mechanism.** `kAllowedTransitions` + `transition_allowed()`;
  `Controller::step_once()` uses the fixed configured `yellow_ms`,
  `all_red_ms` and `startup_all_red_ms` for the corresponding states;
  `Controller::enter()` faults on any edge not in the table. Emergency
  requests never shorten yellow or all-red (`green_target()` only changes
  green durations).
  **At most one transition per evaluation, effective at `now`.**
  `Controller::advance()` calls `step_once(now)` exactly once, and the new
  state is entered at `now`, the moment its aspects are actually presented.
  Every interval (startup all-red, green, yellow, all-red) is therefore
  *displayed* for at least its configured duration, and may last up to one
  evaluation period longer (the conservative direction). Because every
  interval is at least 1000 ms (`validate()`) and starts at `now`, a second
  transition in the same evaluation is impossible. A gap between evaluations
  larger than `max_evaluation_gap_ms` (default 1000, valid 10–10000) is
  recorded as an `EVT ... type=LATE_EVALUATION gap_ms=<n> limit_ms=<n>`
  audit event and counted in the `late=` field of `STATE`; it never causes
  transitions to be replayed in the past.
- **Tests.**
  - `safety.transition_table_has_no_unsafe_edges`
  - `state_machine.full_fixed_cycle_timing`
  - `state_machine.late_tick_never_skips_a_displayed_clearance` (a 26 s stall during `NS_GREEN`: the next evaluation shows `NS_YELLOW` with `elapsed=0`, then full yellow and all-red; one `LATE_EVALUATION` event)
  - `state_machine.emergency_for_conflicting_group_uses_clearance`
  - `safety.invariants_hold_under_randomised_adversarial_input` (independent `tracecheck::check_transitions()` in [trace_checker.hpp](../../edge/qnx-controller/tests/trace_checker.hpp) verifies that yellow/all-red/startup durations are at least the configured value and at most one evaluation gap longer; the test also asserts that the state shown at consecutive ticks is equal or one legal step apart)
  - Scenario property `clearance_intervals` (all 6 scenarios; includes the monitor's `INV-2 displayed sequence` check in `SafetyMonitor.observe_state()`)
  - `tests/fault-injection/test_fault_injection.py::test_monitor_detects_short_yellow_and_illegal_edge`
  - `tests/fault-injection/test_fault_injection.py::test_monitor_detects_skipped_displayed_clearance`
- **Status.** Verified on host, on the audit trail and on the displayed
  state sequence. Not verified on QNX.
- **Limits.**
  1. The `any → FAULT_ALL_RED` exception (§3).
  2. **Late evaluation lengthens intervals.** After a stalled loop or a large
     `TICK` step, the current interval is displayed longer than configured
     (by up to the gap). This is the safe direction for clearance, but it
     also lengthens greens beyond the plan. A late evaluation is recorded
     (`LATE_EVALUATION`, `late=`), but the controller has no further reaction
     to it (no mode change, no fault). See hazard H-07.
  3. The displayed-sequence checks sample the state once per evaluation
     (C++ fuzz test) or once per scenario step (Python monitor); both read
     the controller's own `STATE` report, not measured outputs.

### INV-3 — Invalid timing is rejected

- **Mechanism.**
  - Configuration: `validate()` in [config.cpp](../../edge/qnx-controller/src/config.cpp) bounds every field (for example `yellow_ms` 3000–6000, `all_red_ms` 1000–6000, `min_green_ms` 5000–60000, `max_green_ms` ≥ `min_green_ms` and ≤ 180000, fixed greens inside [min, max], `max_cycle_ms` ≥ fixed cycle, `emergency_max_hold_ms` inside [min_green, max_green], `max_evaluation_gap_ms` 10–10000). `parse_config()` rejects unknown keys, duplicate keys and non-integers. These are sanity limits for the simulated intersection, not engineered timings.
  - An invalid configuration makes `Controller::start()` latch `invalid_config`, and `operator_reset()` refuses to clear it.
  - Recommendations: `Controller::submit()` rejects greens outside [`min_green_ms`, `max_green_ms`] (`TIMING_OUT_OF_BOUNDS`), changes larger than `max_green_step_ms` relative to the current plan (`STEP_TOO_LARGE`) and cycles above `max_cycle_ms` (`CYCLE_TOO_LONG`).
  - Defence in depth: `Controller::enter()` clamps every green to [min, max]; `green_target()` caps an emergency-held green at `max_green_ms`.
- **Tests.**
  - `config.defaults_are_valid`, `config.rejects_short_yellow`, `config.rejects_min_green_above_max_green`, `config.rejects_fixed_plan_outside_bounds`, `config.rejects_cycle_limit_below_fixed_cycle`, `config.parses_valid_text`, `config.rejects_unknown_key_and_bad_number`, `config.rejects_duplicate_keys`, `config.parse_applies_validation`, `config.invalid_config_latches_fault_on_start`
  - `state_machine.rejects_each_invalid_recommendation_class`, `state_machine.cycle_limit_enforced`, `state_machine.emergency_hold_never_exceeds_max_green`
  - `safety.invariants_hold_under_randomised_adversarial_input` (every green in the trail checked against `min_green_ms` and `max_green_ms` plus the largest evaluation gap)
  - Scenario properties `timing_bounds` (all 6) and `invalid_recommendations_rejected` (s6)
  - `edge/protocol-adapters/tests/test_host_controller.py::test_tick_and_recommendation`
- **Status.** Verified on host. Not verified on QNX.
- **Limits.** A green can be displayed up to one evaluation period longer
  than `max_green_ms` (INV-2, limit 2); the monitors allow that slack. A
  minimum green is enforced but there is no pedestrian clearance model.

### INV-4 — Expired recommendations are rejected

- **Mechanism.** `Controller::submit()` validation order (first failure wins):
  1. `version != 1` → `BAD_VERSION` (on the wire, an unsupported `v` is already rejected by `wire::parse()` as `ERR code=PARSE detail=UNSUPPORTED_VERSION`)
  2. invalid id → `BAD_ID`
  3. controller in fault → `FAULT_LATCHED`
  4. `seq <= last accepted seq` → `REPLAY`
  5. `issued_ms > now + max_clock_skew_ms` → `FUTURE_TIMESTAMP`
  6. `ttl_ms <= 0` or `> max_recommendation_ttl_ms` → `TTL_OUT_OF_RANGE`
  7. `now >= issued_ms + ttl_ms` → `EXPIRED`
  8. confidence below `min_confidence_permille` or above 1000 → `LOW_CONFIDENCE`
  9. green out of bounds → `TIMING_OUT_OF_BOUNDS`
  10. step too large → `STEP_TOO_LARGE`
  11. cycle too long → `CYCLE_TOO_LONG`

  An accepted plan applies from the *next* green only and stops applying at
  `issued_ms + ttl_ms` (`effective_plan()` then returns the fixed plan, and
  the watchdog moves an `ADAPTIVE` controller to `FALLBACK`, see INV-6).
- **Tests.**
  - `state_machine.rejects_each_invalid_recommendation_class` (BAD_VERSION, BAD_ID, FUTURE_TIMESTAMP, TTL_OUT_OF_RANGE ×2, EXPIRED, LOW_CONFIDENCE, TIMING_OUT_OF_BOUNDS ×2, STEP_TOO_LARGE, REPLAY)
  - `state_machine.accepted_recommendation_applies_from_next_green_only`
  - `state_machine.plan_expiry_forces_fallback_even_with_heartbeats`
  - `state_machine.clock_regression_latches_fault` (submission rejected while in fault)
  - `safety.invariants_hold_under_randomised_adversarial_input` (stale, replayed and out-of-range TTL inputs are generated)
  - Scenario property `invalid_recommendations_rejected` in s6 (expired, replay, future_timestamp, low_confidence, bad_version and timing kinds, each with its expected code)
- **Status.** Verified on host. Not verified on QNX.
- **Limits.** Replay protection (`last_seq_`) lives in memory and restarts
  with the process; `RESET` deliberately does not reset it. Freshness only
  protects against stale or replayed messages; it does not authenticate the
  sender (INV-5). Emergency requests (`EMERG`) carry no sequence number and
  have no replay protection beyond their TTL (INV-9).

### INV-5 — Unauthenticated control requests are rejected where authentication is implemented

- **Mechanism.** **Not implemented.** No authentication exists on any path:
  not on the wire protocol, not on the QNX gateway (threat T-01), not on the
  city API (threat T-03), not on the QNX native IPC channel. Any party that
  can reach a command path can send `REC`, `EMERG`, `EMERG_CLEAR`, `HB`,
  `RESET`, and `FAULT` (when fault injection is enabled).
- **What exists instead (exposure controls, not authentication).**
  - The API binds to `127.0.0.1` by default and logs a warning on any other bind ([__main__.py](../../services/city-api/src/tazyn_api/__main__.py)).
  - The gateway binds to `127.0.0.1` by default and prints `NO AUTH — lab network only` ([gateway_qnx.cpp](../../edge/qnx-controller/qnx/gateway_qnx.cpp)).
  - `FAULT` is refused unless `allow_fault_injection` is set (`Controller::inject_fault()`). Note: the demo configuration sets it to `true`, and the API enables fault-injection endpoints by default (`TAZYN_ALLOW_FAULT_INJECTION` defaults to `1`).
  - `TICK` is refused in realtime mode (`CommandProcessor::handle()`).
  - The gateway validates every line with the same `wire::parse()` the controller uses and answers parse errors itself. It never forwards `QUIT`: the check is made on the **parsed** verb, so `" QUIT v=1"` (leading space) is also caught and `"QUITX v=1"` is not mistaken for `QUIT` (T-05, fixed in source). This protects only the TCP path: any local QNX process can still send `QUIT`, `RESET` or `FAULT` to `tazyn_controller` over native IPC (T-06).
- **Tests (of the exposure controls only).** `state_machine.fault_injection_disabled_by_default`, `wire.tick_refused_in_realtime_mode`, `tests/fault-injection/test_fault_injection.py::test_fault_injection_refused_without_flag`. The gateway's `QUIT` handling has no automated test: the gateway is QNX-only and has not been compiled with `qcc` or run (only the host-GCC preflight syntax check, which is not a QNX build).
- **Status.** **Not implemented.** Planned mechanisms are listed in
  [THREAT_MODEL.md](THREAT_MODEL.md) §6.

### INV-6 — Loss of optimization input leads to a defined fallback

- **Mechanism.** Without any accepted recommendation the controller runs the
  configured fixed plan in mode `FIXED_TIME`. After the first accepted
  recommendation, `Controller::check_watchdog()` runs at every evaluation
  while the mode is `ADAPTIVE` and moves to mode `FALLBACK` (fixed plan,
  adaptive plan discarded, `WATCHDOG` event) in two cases:
  1. the accepted plan has expired (`now >= issued_ms + ttl_ms`) or no plan
     is held: `EVT WATCHDOG plan=expired`, `MODE ... why=recommendation_plan_expired`.
     Heartbeats alone never keep `ADAPTIVE`;
  2. no recommendation or heartbeat has arrived for more than
     `comm_timeout_ms`: `EVT WATCHDOG silence_ms=<n> timeout_ms=<n>`,
     `MODE ... why=optimizer_contact_lost`.

  A new valid recommendation returns the controller to `ADAPTIVE`. On the
  optimizer side, `QueueWeightedStrategy.propose()` withholds instead of
  guessing, so missing data produces silence, which the watchdog handles.
- **Tests.**
  - `state_machine.watchdog_moves_to_fallback_and_recovers`
  - `state_machine.plan_expiry_forces_fallback_even_with_heartbeats` (plan valid until 15000 ms, heartbeats every second: mode is `FALLBACK` and the plan is the fixed 20000 ms at 16000 ms)
  - `safety.no_optimizer_input_runs_fixed_plan` (10 simulated minutes, mode must stay `FIXED_TIME`)
  - `wire.golden_session_matches` (golden session contains `WATCHDOG plan=expired` and `why=recommendation_plan_expired`)
  - Scenario property `fallback_on_comm_loss` (s5: optimizer offline 600–1200 s; `FALLBACK` must start within `comm_timeout_ms + decision period + one step`)
  - `services/traffic-optimizer/tests/test_strategies.py::test_withholds_on_failed_stale_or_low_confidence_data`
- **Status.** Verified on host. Not verified on QNX (the on-target script
  only checks that the controller stays `FIXED_TIME` without input).
- **Limits.** `HB` is unauthenticated, so any client can delay the
  contact-loss path of the watchdog while a plan is still valid (it cannot
  extend a plan). The orchestrator never sends `HB`. The watchdog acts only
  at evaluation times (each `TICK` in simulation, each loop period in
  realtime).

### INV-7 — State transitions are auditable

- **Mechanism.** `Controller::emit()` records `START`, `TRANSITION` (from, to,
  reason, locked green), `MODE`, `REC_ACCEPTED`, `REC_REJECTED` (code, detail),
  `EMERG_ACCEPTED`/`EMERG_REJECTED`/`EMERG_CLEARED`, `WATCHDOG`,
  `LATE_EVALUATION` (gap, limit), `FAULT` (from, reason), `RESET`,
  `RESET_REJECTED` and `FAULT_REJECTED`, each with the controller time. Free
  text from untrusted sources passes through `sanitize_token()` (allow-list,
  120 characters max); an empty value is written as `-` so every event line
  stays inside the wire grammar. Events are returned as `EVT` lines before
  each terminal line (`CommandProcessor::append_events()`). Events lost to the
  bounded buffer are counted (`dropped=` in `STATE`).
- **Tests.**
  - `wire.golden_session_matches` (byte-exact audit trail and responses against [golden_session.txt](../../packages/event-schemas/wire/v1/golden_session.txt); also checks every outbound line against the v1 grammar)
  - `wire.every_command_yields_exactly_one_terminal_line`
  - `safety.identical_inputs_produce_identical_audit_trail`
  - Every test that runs `tracecheck::check_transitions()` relies on a complete trail
  - `edge/protocol-adapters/tests/test_golden.py::test_every_golden_output_parses_and_ends_with_one_terminal`
  - `tests/contracts/test_cross_language.py::test_golden_state_lines_validate_against_python_enums`
- **Status.** Partial: verified on host for completeness *within a session*.
  Not verified on QNX.
- **Limits.**
  1. The buffer is in memory and bounded to 4096 events; the oldest are dropped if nobody drains them (realtime mode drains only when a command arrives). The loss is counted in `dropped=` of the `STATE` line, but the dropped events themselves are gone. No test fills the buffer.
  2. On QNX the reply buffer is 64 KiB. The reply always ends with its terminal line; if the `EVT` backlog does not fit, the excess events are replaced by one `EVT ... type=EVENTS_TRUNCATED count=<n>` line and are lost (QNX source only, not compiled or run).
  3. No persistence, no wall-clock timestamp, no actor identity, no tamper evidence (hash chain or signature). The `AuditEvent` contract in [platform.py](../../packages/domain-contracts/src/tazyn_contracts/platform.py) has these fields but the controller trail is not mapped to it.
  4. Lines rejected by `wire::parse()` (for example an unsupported version) produce an `ERR` reply but no `EVT`; they appear only in the client's decision log. The same applies to an `EMERG` with a `group` other than `NS`/`EW`, which the wire layer rejects as `BAD_APPROACH` without an audit event.

### INV-8 — Startup and restart are deterministic

- **Mechanism.** `Controller::start()` always enters `INIT_ALL_RED` in mode
  `FIXED_TIME` and holds it for `startup_all_red_ms` before the first green.
  `operator_reset()` re-enters `INIT_ALL_RED` and repeats the full startup
  clearance. The core never reads a clock; identical inputs give identical
  outputs and audit trails on every platform (header comment in
  [state_machine.hpp](../../edge/qnx-controller/include/tazyn/controller/state_machine.hpp)).
- **Tests.**
  - `state_machine.deterministic_startup_sequence`
  - `state_machine.operator_reset_restarts_with_clearance`
  - `state_machine.reset_refused_when_not_in_fault`
  - `config.invalid_config_latches_fault_on_start`
  - `safety.identical_inputs_produce_identical_audit_trail`
  - `wire.golden_session_matches`
  - Scenario property `deterministic_startup` (all 6 scenarios: the monitor's `INV-8 startup clearance` check, startup all-red at least `startup_all_red_ms` and at most one step longer)
  - `tests/integration/test_scenarios.py::test_runs_are_reproducible`
  - `packages/simulation-core/tests/test_sim.py::test_same_seed_same_trace`
- **Status.** Verified on host. Not verified on QNX.
- **Limits.** Determinism is proven for the simulation clock. In realtime mode
  the sequence of `now` values depends on scheduling. A process restart loses
  replay state and restarts the controller time base at 0.

### INV-9 — Emergency priority is served only through validated transitions

- **Mechanism.** `Controller::request_emergency()` validates version, id,
  fault state, timestamp skew, TTL range (`max_emergency_ttl_ms`), expiry, and
  rejects a request for the conflicting group while one is active
  (`PREEMPT_CONFLICT`). An accepted request only changes green *durations* in
  `green_target()`: a conflicting green ends as soon as its minimum green is
  met; the requested group's green is held up to `emergency_max_hold_ms` and
  never beyond `max_green_ms`. Yellow and all-red are never shortened. The
  request ends on `EMERG_CLEAR`, TTL expiry (`check_emergency_expiry()`) or the
  hold cap.
- **Tests.**
  - `state_machine.emergency_for_conflicting_group_uses_clearance`
  - `state_machine.emergency_received_late_in_green_ends_at_request_time`
  - `state_machine.emergency_hold_never_exceeds_max_green`
  - `state_machine.cleared_emergency_lets_green_finish_its_plan`
  - `state_machine.conflicting_emergency_rejected`
  - `safety.invariants_hold_under_randomised_adversarial_input` (random emergency requests and clears)
  - Scenario property `emergency_served` (s4: three requests per strategy, requested green reached within `2 × (yellow + all-red) + min_green + one step`), together with `clearance_intervals` and `timing_bounds`
- **Status.** Verified on host. Not verified on QNX.
- **Limits.** Requests are unauthenticated and have no sequence number or
  replay protection (a captured request is accepted again while its TTL
  lasts); ids can be reused after a clear. Repeated requests can hold one direction at minimum
  green indefinitely (bounded by min green and clearances, so not a conflict,
  but a service-denial hazard, H-08).

### INV-10 — Simulated sensor failures cannot authorize unsafe phases

- **Mechanism.** Structural: the controller has no sensor input at all. Sensor
  data can influence it only through a recommendation, which passes the INV-3
  and INV-4 validation. The optimizer withholds on missing, stale
  (`max_observation_age_ms`) or low-confidence data
  (`QueueWeightedStrategy.propose()` in
  [strategies.py](../../services/traffic-optimizer/src/tazyn_optimizer/strategies.py));
  silence then leads to fallback (INV-6).
- **Tests.**
  - `services/traffic-optimizer/tests/test_strategies.py::test_withholds_on_failed_stale_or_low_confidence_data`
  - `services/traffic-optimizer/tests/test_strategies.py::test_proposals_always_within_bounds_and_step`
  - Scenario property `no_recommendation_from_failed_sensors` (s5: N sensor failed 1400–1500 s)
  - `safety.no_optimizer_input_runs_fixed_plan`
- **Status.** Verified on host. Not verified on QNX.
- **Limits.** The confidence value is self-reported by the sender and is not a
  security control. The scenario runner always reports observation age 0, so
  the staleness gate is covered only by the unit test.

---

## 5. Summary

| Invariant | Mechanism present | Host | QNX |
|---|---|---|---|
| INV-1 no conflicting greens | Yes | Verified | Not verified |
| INV-2 validated clearance | Yes (one transition per evaluation; limitations in §4) | Verified (audit trail and displayed sequence) | Not verified |
| INV-3 invalid timing rejected | Yes | Verified | Not verified |
| INV-4 expired recommendations rejected | Yes | Verified | Not verified |
| INV-5 unauthenticated requests rejected | **No** | Not implemented | Not implemented |
| INV-6 defined fallback | Yes | Verified | Not verified |
| INV-7 auditable transitions | Partial (in-memory, bounded; loss counted) | Verified within a session | Not verified |
| INV-8 deterministic startup/restart | Yes | Verified | Not verified |
| INV-9 emergency via validated transitions | Yes | Verified | Not verified |
| INV-10 sensor failure cannot authorize unsafe phases | Yes (structural) | Verified | Not verified |

---

## 6. Limitations

1. **Simulation only.** No field equipment, no output driver, no detector
   interface. Never connect the prototype to public signals or to any
   equipment that affects real road users.
2. **QNX evidence is from a virtual target.** The QNX front-end was built with
   `qcc` (SDP 8.0) and run on the QNX 8.0 QEMU quick-start target under WSL2
   (evidence E1–E9 in [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md), 2026-12-06):
   on-target tests, `SCHED_FIFO` loop, native message passing, gateway TCP.
   QEMU timing is not hardware timing, and passing tests are not certification.
3. **No authentication anywhere** (INV-5, T-01, T-03).
4. **No independent hardware safety layer.** No conflict monitor / MMU, no
   hardware watchdog, no flash transfer. If the controller process stops, no
   component forces a safe output. In this project nothing physical depends on
   it, which is the only reason this is acceptable.
5. **Green-to-flash without clearance** (§3, H-13).
6. **Late evaluation is recorded, not acted on.** A late evaluation can no
   longer skip or shorten a displayed clearance (one transition per
   evaluation, INV-2), but it lengthens the current interval. The controller
   records it (`LATE_EVALUATION`, `late=`) and has no further reaction; on
   QNX, `TimingStats` only counts deadline misses (H-07).
7. **Simplified intersection.** Two phases, one lane per approach, no
   pedestrians, no protected turns. Permissive left turns are not modelled as
   conflicts.
8. **Illustrative timing values.** All defaults and the bounds in `validate()`
   are sanity limits for a simulated intersection. Real timings must come from
   a qualified traffic engineer working from local regulations.
9. **Monitors share the controller's self-report.** The C++ trace checker and
   the Python monitor are independent implementations, but both read the
   controller's own `STATE`/`EVT` output; neither observes real outputs. In the
   city twin a second monitor (`DisplayMonitor`) judges the aspects actually
   displayed in SUMO on the simulation clock; it observes the simulated display,
   still not any real output.
10. **City twin display path (ADR-0012).** In the city twin the controller's two
    groups are translated to SUMO link states by a signal-group map validated
    against SUMO's own conflict table and program. The display falls back to all
    red when the controller is lost (no reply, non-`STATE` reply, frozen
    realtime clock) or reports an unknown or conflicting pair; it never repeats
    an old aspect. The abrupt change to red (no yellow) is recorded by the display
    monitor as a *fail-safe cut*, with its cause (controller lost, re-sync after a
    reconnect, controller fault), counted and reported next to the violations and
    never dropped; it is not counted as a violation of the controller's sequence.
    Only a change to all red on a sample the agent marks fail-safe is treated so; a
    fail-safe sample that is not all red is a violation. The controller's own fault
    output (`RF` on both groups, state `FAULT_ALL_RED`) is shown as steady red;
    `RF` in any other combination or state is rejected like an unknown pair.
    Two groups cannot express protected left-turn phases; left turns are
    permissive. Realtime (QNX) controllers pin the city run to 1× with 0.25 s
    steps; a displayed yellow or all-red may be up to one step (250 ms) shorter
    than configured. If SUMO stalls behind real time, pacing re-anchors (no
    fast-forward), the stall is counted in the frame and any shortened clearance
    is recorded by the display monitor; beyond 5 s behind, the run stops. On the simulation clock (host controllers) the display monitor
    tolerates no shortening at all. A crossing movement shown as a yield (`g`)
    next to a priority green is caught only by the program-phase check, not by
    the pairwise conflict check (review N6, defence in depth). A hung host
    controller process can block the city run (no read timeout in
    `SubprocessTransport`; open).
11. **Table-top model (ADR-0013).** An ESP32 mirrors one city crossroad's
    displayed aspects, relayed by the PC (QNX does not drive its pins). It is a
    sampled mirror (4 Hz): intervals on the model can differ from the city
    display by about one sample. The bridge sends flashing red whenever the
    decision cannot be mirrored faithfully (including a sequence that would skip
    yellow or all red), and the node falls back to flashing red after 1 s
    without valid commands. Bench evidence T1/T2 used the host controller build.
12. **Device hub (ADR-0014).** Signal devices (ESP32 by USB, boards polling over
    HTTP, simulated devices) are sampled mirrors of the city display; they never
    decide. For polling devices the relay state lives in the API: it re-syncs
    through all red after 0.75 s of silence or when the device's last applied
    sequence number is not the last one issued. Device status on the dashboard is
    self-reported. Camera counts are displayed only. The Raspberry Pi GPIO driver
    has not run on hardware; its lamps are expected to go dark when the process exits.
13. **Failure cases in the city (E11).** Pausing the optimizer's advice only
    stops recommendations; each controller's own watchdog moves it to FALLBACK.
    A lost QNX link is re-opened in the background; the display stays all red
    until the controller itself shows all red, so it never resumes mid-green or
    mid-yellow, and the outage's audit events are delivered with the first reply
    (events the controller dropped or truncated are violations, INV-7). The
    gateway drops a client silent for 15 s. Simulated ambulances only *request*
    preemption (`EMERG`, TTL 30 s, refreshed every 10 s, cleared after passing);
    the controller decides (INV-9). Requests are sent right after a step's
    TICK/QUERY so the display shows the controller's change at the instant it
    took effect. The link-cut demo blocks the gateway ports on the lab VM only.
13. **Not certification.** Passing these tests says the implementation matches
    its own specification on the host. It says nothing about compliance with
    any standard, which has not been assessed.
