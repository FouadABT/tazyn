# Data flow

This document follows one simulation step from the simulator to the dashboard, then shows the
emergency-priority and watchdog-fallback sequences. All names are taken from
`services/simulation-orchestrator/src/tazyn_orchestrator/runner.py` (`Runner`) and
`services/city-api/src/tazyn_api/live.py` (`LiveSession`) unless stated otherwise.

The verified path is the dev-host path: `Runner` drives `tazyn-controller-host --sim` through
`SubprocessTransport`. The runner also works with a realtime controller clock (tested with the host
binary in `--realtime` mode, `services/simulation-orchestrator/tests/test_runner_modes.py`). The QNX
path (`open_qnx_gateway()` -> `TcpTransport` -> `tazyn-gateway` -> `tazyn-controller`) is wired into
the live API session when `TAZYN_QNX_GATEWAY=host:port` is set, but it has **never been executed
against a real QNX target**.

## 1. Constants

| Constant | Value | Defined in |
|---|---|---|
| `step_ms` | Per scenario, one of 100, 250, 500, 1000 (all six scenarios use 500) | `simulations/scenarios/*.toml`, validated in `tazyn_sim/scenario.py` |
| `DECISION_PERIOD_MS` | 2500 | `runner.py` |
| `REC_TTL_MS` | 15000 | `runner.py` |
| `OBS_MAX_AGE_MS` | 3000 | `runner.py` |
| `comm_timeout_ms` | 5000 | `demo_intersection.conf` |
| `max_evaluation_gap_ms` | 1000 (larger gaps emit `LATE_EVALUATION`) | `demo_intersection.conf` |
| Telemetry queue per WebSocket subscriber | 32 frames, oldest dropped when full | `live.py`, `app.py` |

## 2. Per-step data flow

Time is the simulation clock: step `k` ends at `t = k * step_ms`. In `--sim` mode the controller's
time base is exactly this `t`, delivered by `TICK v=1 now=<t>`. With a realtime controller clock
(`HELLO ... clock=realtime`) the runner sends `QUERY v=1` instead of `TICK` and then uses the
controller's `t` from the `STATE` line for the rest of the step; the simulator still advances by
`step_ms`, paced by `LiveSession` at speed 1.

| # | Step | Producer -> consumer | Data |
|---|---|---|---|
| 1 | **Simulator** | `Runner.step()` -> `IntersectionModel.step(t, aspects)` | Aspects `{NS, EW}` from the previous `STATE` line (the aspects shown during `(t - step, t]`). Returns `StepOutput`: arrivals, departures (with arrival/departure times), queue length per approach. Delay samples are appended per departure. |
| 2 | **Controller advance** | `ControllerClient.tick(t)` -> `TICK v=1 now=<t>` (realtime: `query()` -> `QUERY v=1`) | One evaluation at `t`: `LATE_EVALUATION` if the gap exceeds `max_evaluation_gap_ms`, then watchdog and emergency expiry, then at most one transition, effective at `t`. Response: zero or more `EVT` lines, then one `STATE` line. |
| 3 | **Absorb controller output** | `Runner._absorb()` | Each `EVT` goes to `SafetyMonitor.observe_event()` and to the recent-event ring (200). `MODE ... to=FALLBACK` timestamps are recorded. The `STATE` fields replace `Runner.status`. |
| 4 | **Scenario events** | `Runner._apply_events(t)` | Due TOML events: `demand_change` (sets arrival rate), `invalid_recommendation` (sends a deliberately invalid `REC`), `emergency` (sends `EMERG`, schedules `EMERG_CLEAR`). `optimizer_offline` and `sensor_failure` are time windows evaluated in steps 5 and 6. |
| 5 | **Observations** (when at least `DECISION_PERIOD_MS` has elapsed since the last decision) | `Runner._observations(t)` | Per approach: `queue` = simulated queue length, `rate_vph` = detector-window arrival rate, `confidence = round(0.95 * min(1, t / detector_window), 3)`, `age_ms = 0`. A failed sensor yields `queue=None, rate=None, confidence=0`. |
| 6 | **Optimizer** | `Strategy.propose(obs, Context)` | Skipped if the strategy is `fixed-time` or the optimizer is offline. `queue-weighted` returns `Withheld` if any approach is unknown, older than `OBS_MAX_AGE_MS` or below `min_confidence_permille / 1000`; otherwise a `Proposal` (`green_ns_ms`, `green_ew_ms`, `confidence`, `reason`). With the default 120 s detector window the confidence gate holds until roughly t = 76 s. |
| 7 | **Controller boundary** | `ControllerClient.recommend()` -> `REC v=1 id=qu-<seq> seq=<seq> issued=<t> ttl=15000 ns=.. ew=.. conf=<permille> reason=<safe token>` | Controller validates (version, id, fault, replay, future timestamp, TTL range, expiry, confidence, timing bounds, step size, cycle length) and answers `EVT*` + `ACK`. An accepted plan applies from the next green. Result stored as a `DecisionRecord`. Withheld proposals are stored as `WITHHELD` records (consecutive duplicates suppressed). |
| 8 | **State** | `Runner.status` | Authoritative state, mode, aspects, plan, counters: all copied from the controller's `STATE` line. The runner never computes aspects itself. |
| 9 | **Safety monitor** | `SafetyMonitor.observe_aspects(t, ns, ew)`, `SafetyMonitor.observe_state(t, state)` | Independent re-check with the invariant labels used in `safety_monitor.py`: INV-1 (no conflicting `G`/`Y`); `INV-2 displayed sequence` (the displayed state at consecutive steps must be equal or one legal transition apart); plus per-`TRANSITION` checks done in step 3: INV-2 (permitted edges; yellow and all-red at least the configured duration and at most `slack_ms` longer), INV-3 (green within `[min_green, max_green + slack_ms]`), INV-8 (startup clearance, same rule), and trace consistency. `slack_ms` is `step_ms` with the simulation clock and 1000 ms with a realtime clock. Violations are recorded; the monitor never influences control. Invariant definitions: [SAFETY_BOUNDARIES.md](../safety/SAFETY_BOUNDARIES.md). |
| 10 | **Frame** | `Runner.frame()` -> `LiveSession._loop()` | JSON telemetry frame (field list in [EVENT_CONTRACTS.md section 7](EVENT_CONTRACTS.md#7-telemetry-frame-dashboard)). `LiveSession` adds `session` (speed, paused, finished). |
| 11 | **API** | `LiveSession._broadcast()` -> per-subscriber `asyncio.Queue(maxsize=32)` -> `/ws/telemetry` | Latest frame also served by `GET /api/session/state`. Slow clients lose the oldest frames; they never block the session. |
| 12 | **Dashboard** | `useTelemetry()` | Parses the frame, keeps 240 queue-history points and 400 controller events; history resets when `t_ms` goes backwards (new session). Reconnects after 1.5 s on close. |

`LiveSession` paces steps with `sleep(step_ms / 1000 / speed)`; with a realtime controller clock the
speed is forced to 1. `tazyn_orchestrator run/bench` call `Runner.run()` without pacing (host
controller, simulation clock only).

## 3. Sequence: one decision period

With `step_ms = 500`, a decision period is five steps; the optimizer is consulted on the first step
where `t - last decision >= 2500 ms` (elapsed-time based, so it also works with millisecond realtime
timestamps).

```mermaid
sequenceDiagram
  autonumber
  participant LS as LiveSession
  participant R as Runner
  participant M as IntersectionModel
  participant C as ControllerClient
  participant K as tazyn-controller-host
  participant O as QueueWeightedStrategy
  participant S as SafetyMonitor
  participant W as WS /ws/telemetry
  participant D as Command Center

  loop every step, t = k * step_ms
    LS->>R: step() via asyncio.to_thread
    R->>M: step(t, aspects from last STATE)
    M-->>R: StepOutput (arrivals, departures, queues)
    R->>C: tick(t)
    C->>K: TICK v=1 now=t
    K-->>C: EVT lines, then STATE
    R->>S: observe_event() per EVT
    R->>R: _apply_events(t)
    opt t - last decision >= 2500 and optimizer online and strategy sends
      R->>O: propose(observations, Context)
      alt Proposal
        O-->>R: Proposal(green_ns_ms, green_ew_ms, confidence, reason)
        R->>C: recommend(...)
        C->>K: REC v=1 id=qu-n seq=n issued=t ttl=15000 ...
        K-->>C: EVT MODE / REC_ACCEPTED or REC_REJECTED, then ACK
        R->>S: observe_event() per EVT
        R->>R: DecisionRecord(kind=recommendation)
      else Withheld
        O-->>R: Withheld(reason)
        R->>R: DecisionRecord(kind=withheld, verdict=WITHHELD)
      end
    end
    R->>S: observe_aspects(t, ns, ew), observe_state(t, state)
    R-->>LS: frame()
    LS->>W: broadcast to subscriber queues
    W->>D: JSON frame
    LS->>LS: sleep(step_ms / speed)
  end
```

## 4. Sequence: emergency priority

Emergency requests go through the same controller boundary as recommendations. They never force
aspects: the controller shortens the conflicting green to its minimum, then runs the normal yellow
and all-red clearance before serving the requested group. The timestamps below are the exact values
of the golden session
([`golden_session.txt`](../../packages/event-schemas/wire/v1/golden_session.txt)), default
configuration, simulation clock.

```mermaid
sequenceDiagram
  autonumber
  participant R as Runner or operator
  participant K as Controller
  participant S as SafetyMonitor

  Note over K: t=29500 enters EW_GREEN (fixed plan 20000 ms)
  R->>K: EMERG v=1 id=amb-1 group=NS issued=29500 ttl=30000
  K-->>R: EVT EMERG_ACCEPTED id=amb-1 group=NS refresh=false
  K-->>R: ACK cmd=EMERG result=ACCEPTED detail=preemption_scheduled_via_clearance
  R->>K: EMERG v=1 id=amb-2 group=EW ...
  K-->>R: EVT EMERG_REJECTED code=PREEMPT_CONFLICT, ACK REJECTED
  R->>K: TICK now=36500
  Note over K: EW green target becomes min_green_ms (7000)
  K-->>R: EVT TRANSITION EW_GREEN to EW_YELLOW why=preempted_by_emergency
  R->>K: TICK now=40000
  K-->>R: EVT TRANSITION EW_YELLOW to ALL_RED_AFTER_EW (yellow 3500 kept)
  R->>K: TICK now=42000
  K-->>R: EVT TRANSITION ALL_RED_AFTER_EW to NS_GREEN (all-red 2000 kept)
  Note over K: NS green held while the request is active,<br/>at most emergency_max_hold_ms and never beyond max_green_ms
  R->>K: EMERG_CLEAR v=1 id=amb-1
  K-->>R: EVT EMERG_CLEARED id=amb-1 why=cleared, ACK ACCEPTED
  R->>S: TRANSITION events checked for clearance and green bounds
```

The golden session advances time in large `TICK` steps, each more than `max_evaluation_gap_ms`
after the previous one, so it also shows an `EVT LATE_EVALUATION` before each of these transitions
(omitted above). Each step lands exactly where the next interval is due, so every transition is
displayed at its due time.

Other exits of an active emergency: `EMERG_CLEARED why=expired` when `now >= issued + ttl`, and
`EMERG_CLEARED why=hold_cap` when the held green reaches its cap. A second `EMERG` for the same
group refreshes the request (new id and expiry; the hold start is kept), so `EMERG_CLEAR` must use
the latest id.

The runner records `served_ms` as the first step at which the requested group shows `G` and checks
the `emergency_served` property against the bound
`2 * (yellow_ms + all_red_ms) + min_green_ms + step_ms`.

## 5. Sequence: watchdog fallback

The watchdog is evaluated inside the controller at every evaluation (`TICK` in simulation mode, each
control-loop period in realtime mode). It only acts in `ADAPTIVE` mode. It has two triggers, checked
in this order: the accepted plan has expired (`WATCHDOG plan=expired`,
`why=recommendation_plan_expired`), or optimizer contact is older than `comm_timeout_ms` (shown
below).

```mermaid
sequenceDiagram
  autonumber
  participant O as Optimizer path (Runner._optimize)
  participant K as Controller
  participant R as Runner

  O->>K: REC ... (accepted)
  K-->>O: EVT MODE FIXED_TIME to ADAPTIVE, EVT REC_ACCEPTED, ACK
  Note over O: optimizer offline (scenario window or operator injection)<br/>or every proposal withheld (sensor failure, low confidence)
  loop each step, no REC and no HB
    R->>K: TICK v=1 now=t
    K-->>R: STATE mode=ADAPTIVE contact_age=...
  end
  R->>K: TICK v=1 now=t, silence now exceeds comm_timeout_ms
  K-->>R: EVT WATCHDOG silence_ms=... timeout_ms=5000
  K-->>R: EVT MODE ADAPTIVE to FALLBACK why=optimizer_contact_lost
  K-->>R: STATE mode=FALLBACK fallbacks=n+1
  Note over K: adaptive plan discarded, current green keeps its locked duration,<br/>next greens use the fixed plan
  Note over O: optimizer back online, proposal passes data-quality gate
  O->>K: REC ... (validated against the fixed plan as current plan)
  K-->>O: EVT MODE FALLBACK to ADAPTIVE, EVT REC_ACCEPTED, ACK
```

Notes:

- The runner never sends `HB`; contact is refreshed only by accepted recommendations. The `HB` verb
  exists for other clients.
- In simulation mode the detection granularity is the step: the `fallback_on_comm_loss` property
  allows `comm_timeout_ms + DECISION_PERIOD_MS + step_ms` from the start of the offline window.
- If the accepted plan expires (`issued + ttl`) while contact is still fresh (for example a client
  that keeps sending `HB` but no new `REC`), the watchdog moves to `FALLBACK` with
  `EVT WATCHDOG plan=expired` and `why=recommendation_plan_expired`. Heartbeats alone never keep
  `ADAPTIVE` (`state_machine.plan_expiry_forces_fallback_even_with_heartbeats`; the golden session
  shows this path). With `REC_TTL_MS = 15000` and `comm_timeout_ms = 5000`, a silent runner reaches
  the contact-loss path first.

## 6. Provenance (`DataSource`)

`tazyn_contracts.common.DataSource` labels where information came from so that a UI can never
present simulated data as real-world data.

| Value | Meaning | Produced today? |
|---|---|---|
| `simulation` | Produced by the TAZYN simulator | Yes: every frame has `source.data = "simulation"` |
| `host-controller` | Portable controller on a development host (not QNX) | Yes: `source.controller` when the controller's `HELLO` has `platform` other than `qnx` |
| `qnx-controller` | `tazyn-controller` on a QNX 8.0 target | Produced when the controller's `HELLO` says `platform=qnx`, which is the case for a live API session through `tazyn-gateway` (`TAZYN_QNX_GATEWAY`). Never produced so far: no real QNX target has been connected |
| `replay` | Recorded data played back | No. Enum value only |
| `field` | Real field equipment | No. Not supported in the MVP |

How provenance travels:

1. **Controller identity**: the transport reads the first line (`HELLO`). The host binary sends
   `HELLO v=1 impl=tazyn-controller-host platform=host clock=simulation` (or `clock=realtime
   period_ms=N`); the gateway sends `HELLO v=1 impl=tazyn-gateway platform=qnx clock=realtime
   transport=tcp`. `ControllerClient.platform` and `.clock` are read from it.
2. **Frame**: `Runner.frame()["source"]` = `{data, controller, controller_impl, clock,
   field_equipment: "none (simulated outputs only)"}`.
3. **Dashboard**: `ProvenanceBanner` is always rendered and states "SIMULATION", the data source,
   the controller ("Host controller - portable build, NOT QNX, not real-time" for
   `host-controller`, "QNX 8.0 target controller (lab)" for `qnx-controller`), the clock, and
   "Field equipment: none".
4. **API**: `GET /api/meta` returns the data policy and describes both controller sources;
   `GET /api/health` reports `qnx_controller_connected` (`true` only while the live session's
   controller has `platform=qnx`) and `qnx_gateway_configured` (`TAZYN_QNX_GATEWAY` set).
5. **Benchmarks**: each result carries `controller.{impl, platform, clock}`,
   `metrics.measurement = "modeled (internal point-queue simulator); not a real-world measurement"`,
   `metrics.controller_deadline_misses = "not measured (simulation clock; see QNX STATS)"`, and a
   `provenance` block (UTC generation time, git revision, host OS, Python version, simulator
   description).
6. **Contracts**: `TrafficObservation`, `ControllerStatus`, `TelemetryEvent`, `Incident`, `Alert`
   require a `source` field.

Known limitation: through `tazyn-gateway`, the `HELLO` line comes from the gateway, not from the
controller, so `controller_impl` names the gateway (`tazyn-gateway`) and `platform=qnx` is the
gateway's claim. The gateway path has not been verified against a real QNX target.
