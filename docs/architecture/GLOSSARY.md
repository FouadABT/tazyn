# Glossary

Terms are defined as they are used in TAZYN. Where a term maps to code, the identifier is given.
Traffic-engineering definitions are simplified to what the MVP implements; they are not a substitute
for the governing traffic manual of a jurisdiction.

## Traffic signal control

| Term | Definition | In TAZYN |
|---|---|---|
| **Approach** | A road arm entering the intersection, named by the direction traffic comes from. | `N`, `S`, `E`, `W`; one lane each in the simulator (`tazyn_sim.APPROACHES`, `Approach` contract). |
| **Signal group** | A set of signal heads that always show the same aspect. | Two groups: `NS` (north and south approaches) and `EW` (east and west). `SignalGroup` enum (C++), `SignalGroupId` (Python). |
| **Conflict / conflict matrix** | Pairs of signal groups whose movements cross and must never be permissive at the same time. | `NS` conflicts with `EW` (`ConflictMatrix` in `demo.py`); enforced at runtime by `outputs_conflict()`. |
| **Aspect** | The indication a signal group shows. | `R` red, `Y` yellow, `G` green, `RF` red flashing (only in `FAULT_ALL_RED`). Permissive aspects: `G` and `Y`. |
| **Phase** | A period during which a defined set of non-conflicting movements is served. | Two service phases: NS served (`NS_GREEN`, `NS_YELLOW`) and EW served (`EW_GREEN`, `EW_YELLOW`). The `SignalPhase` contract pairs a controller state with its aspects. TAZYN has no separate phase object in the controller. |
| **State** | One node of the controller's finite-state machine. | 8 states, see [COMPONENT_DIAGRAM.md](COMPONENT_DIAGRAM.md#2-controller-state-machine). |
| **Yellow change interval** | Yellow shown after a green, before red, to warn approaching traffic. | `yellow_ms` (demo 3500). Never shortened, including during emergency preemption; displayed for at least `yellow_ms`, up to one evaluation period longer. |
| **All-red clearance** | Interval in which all groups show red, letting vehicles already in the intersection clear before a conflicting green. | `ALL_RED_AFTER_NS`, `ALL_RED_AFTER_EW`, duration `all_red_ms` (demo 2000). Never skipped or shortened, also after a late evaluation. |
| **Startup clearance** | All-red interval at startup and after an operator reset. | `INIT_ALL_RED`, `startup_all_red_ms` (demo 4000). |
| **Minimum green** | Shortest green the controller will run. | `min_green_ms` (demo 7000). Also the target for a conflicting green during preemption. |
| **Maximum green** | Longest green the controller will run, including during an emergency hold. | `max_green_ms` (demo 60000). |
| **Cycle** | One complete sequence serving every phase once. | `green_ns + green_ew + 2 * (yellow_ms + all_red_ms)`; bounded by `max_cycle_ms`. The `cycle` counter in `STATE` counts `NS_GREEN` entries. |
| **Split** | The share of the cycle given to each phase. | Expressed as the pair of green durations `green_ns_ms` / `green_ew_ms` (`plan_ns`, `plan_ew`). There is no separate split field. |
| **Timing plan** | A set of signal timings. | Fixed plan: `fixed_green_ns_ms`, `fixed_green_ew_ms`. Adaptive plan: the last accepted recommendation, valid until `issued + ttl`. `TimingPlan` contract mirrors the config. |
| **Fixed-time control** | Running a pre-set plan regardless of demand. | Mode `FIXED_TIME`; optimizer strategy `fixed-time` (sends nothing). |
| **Adaptive control** | Adjusting timings to measured demand. | Mode `ADAPTIVE`, entered when a recommendation is accepted. Strategy `queue-weighted`. |
| **Preemption / emergency priority** | Changing normal operation to serve an emergency vehicle's movement. | `EMERG` command. The conflicting green ends at `min_green_ms`, then yellow and all-red run in full; the requested green is held up to `emergency_max_hold_ms`, never beyond `max_green_ms`. |
| **Detector** | Sensor that registers vehicles. | Simulated only: arrival counts over a sliding `detector_window_s` (default 120 s). |
| **Saturation headway** | Time between successive vehicles discharging from a queue once flow is established. | `saturation_headway_s` (scenarios use 2.0 s; allowed 1..4). One vehicle per headway leaves on green. |
| **Start-up lost time** | Time at the start of a green during which the queue is not yet discharging at the saturation rate. | `startup_lost_time_s` (scenarios use 2.0 s). No discharge during this time in the simulator. |
| **Point queue** | Queue model in which vehicles have no physical length or position; they wait at the stop line in FIFO order. | `IntersectionModel` ("store-and-forward"). No travel time, no acceleration, no turning conflicts, no pedestrians. |
| **Delay** | Time a vehicle loses at the intersection. | Stop-line delay only: departure time minus arrival time (`Departure.delay_s`). Reported as `avg_delay_s`, `max_delay_s`. |
| **Throughput** | Vehicles served per hour. | `throughput_vph` = departures * 3600 / scenario duration. |
| **Stops** | Vehicles that had to wait. | A vehicle that was not discharged in the step in which it arrived. |
| **Unserved** | Vehicles still queued at the end of a run. | `unserved_at_end`, `max_wait_unserved_s`. |
| **Modeled** | Result produced by the simulator, not measured in the real world. | All benchmark numbers. `metrics.measurement` says so explicitly. |

## TAZYN control concepts

| Term | Definition |
|---|---|
| **Recommendation** | Advisory timing proposal from the optimizer: a pair of green durations with `seq`, `issued`, `ttl` and `conf`. Sent as `REC`. Never authoritative; the controller may reject it. Applies from the next green. |
| **Proposal / Withheld** | Python results of `Strategy.propose()`. `Withheld(reason)` means the optimizer sends nothing (data-quality gate: unknown, stale or low-confidence input). |
| **Data-quality gate** | Rule in `QueueWeightedStrategy`: if any approach lacks data, is older than `max_observation_age_ms` or is below the confidence floor, withhold. |
| **Confidence** | Optimizer's trust in its inputs. Python: 0..1. Wire: permille 0..1000 (`conf`). Minimum accepted: `min_confidence_permille` (demo 600). |
| **TTL** | Time to live of a recommendation or emergency request on the controller time base. Expired commands are rejected (`EXPIRED`). |
| **Sequence number / replay** | `seq` must strictly increase. A `REC` with `seq` not greater than the last accepted one is rejected as `REPLAY`. |
| **Reject code** | Stable identifier of why the controller refused a command (`RejectCode`, e.g. `TIMING_OUT_OF_BOUNDS`). |
| **Watchdog** | Controller check that, in `ADAPTIVE` mode, moves to `FALLBACK` when the accepted plan has expired (`WATCHDOG plan=expired`) or when no accepted recommendation or heartbeat arrived for longer than `comm_timeout_ms` (demo 5000). Heartbeats alone never keep `ADAPTIVE`. |
| **Heartbeat** | `HB` command; refreshes optimizer contact without changing or extending the plan. Not used by the current orchestrator. |
| **Fallback** | Mode `FALLBACK`: optimizer contact lost or plan expired; the fixed plan is used until a recommendation is accepted again. |
| **Fault / fault latch / fail-safe** | On an internal inconsistency (clock regression, illegal transition, conflicting outputs, invalid config) or an injected fault, the controller enters `FAULT_ALL_RED` (all red flashing, mode `FAULT`) and stays there until an operator `RESET`. |
| **Decision period** | Minimum elapsed time between two optimizer consultations by the orchestrator: `DECISION_PERIOD_MS` = 2500. |
| **Evaluation** | One call that advances the controller to `now` (`tick`, or the advance at the start of any command). It performs at most one state transition, effective at `now`. Watchdog and emergency expiry are checked at evaluation times only. |
| **Late evaluation** | An evaluation more than `max_evaluation_gap_ms` (demo 1000) after the previous one, for example a stalled loop or a large simulation step. Recorded as `EVT LATE_EVALUATION` and counted in `late=` of `STATE`; the current interval simply lasts longer, nothing is replayed. |
| **Controller time base** | Integer milliseconds used by the controller: the simulation clock in `--sim` mode, `CLOCK_MONOTONIC` / `steady_clock` since start in realtime mode. All `*_ms` fields use it. |
| **Safety monitor** | `SafetyMonitor`, an independent Python re-implementation of the aspect, displayed-sequence and transition checks, fed with controller output. It records violations and never influences control. |
| **QNX preflight** | `edge/qnx-tests/preflight/syntax_check.sh`: host GCC `-fsyntax-only` of the QNX sources against hand-written stub headers. Catches ordinary C++ errors. **Not a QNX build and not QNX evidence.** |
| **Provenance** | Where data came from (`DataSource`: `simulation`, `host-controller`, `qnx-controller`, `replay`, `field`). Displayed on every dashboard view. |
| **Golden session** | Byte-exact recorded wire exchange (`golden_session.txt`) that both the C++ controller and the Python codec must reproduce. |
| **Host controller** | The portable controller core running under `tazyn-controller-host` on a development OS. Not QNX, not real-time. |
| **Gateway** | `tazyn-gateway`: QNX process that bridges one TCP client to the controller over native message passing. Checks each line's syntax with `wire::parse()` and answers `QUIT` itself; holds no control logic. |

## QNX and real-time terms

| Term | Definition | In TAZYN |
|---|---|---|
| **QNX Neutrino / QNX OS 8.0** | Microkernel real-time operating system from QNX. | Target OS of the QNX front-end. Not yet used: code not compiled with `qcc` or run. |
| **SDP** (Software Development Platform) | QNX's toolchain, headers, libraries and target images. | QNX SDP 8.0 is required for `qnx-build`; not installed on the development machine. Never committed to the repository. |
| **`qcc` / `q++`** | QNX compiler drivers (GCC-based); `-V` selects the target variant such as `gcc_ntox86_64`. | Configured in `cmake/qnx-x86_64.cmake`. |
| **`QNX_HOST` / `QNX_TARGET`** | Environment variables set by `qnxsdp-env.sh` / `.bat`, pointing at host tools and the target sysroot. | Checked by the toolchain file and `tools/tazyn.py`. |
| **QEMU** | Open-source machine emulator and virtualiser. | Intended to host the QNX 8.0 x86_64 guest for the hackathon target ([DEPLOYMENT_MODEL.md](DEPLOYMENT_MODEL.md)). |
| **Native message passing** | QNX's synchronous IPC: the client calls `MsgSend` and blocks until the server, blocked in `MsgReceive`, answers with `MsgReply` (or `MsgError`). | Gateway and `tazyn-ctl` send one `LineRequest`; the controller replies with the response lines. |
| **`name_attach` / `name_open`** | QNX functions to register a named channel and to connect to it by name. | Name `tazyn_controller`, local node. |
| **Channel / connection (`chid`, `coid`)** | Server receive endpoint / client handle to it. | `attach->chid` in the controller; `coid` in the gateway. |
| **Pulse** | Small, non-blocking QNX message carrying only a code and a value; never replied to. | The controller handles `_PULSE_CODE_DISCONNECT` by calling `ConnectDetach` and ignores other pulses. |
| **`_IO_CONNECT`, `_IO_BASE`..`_IO_MAX`** | Message types reserved for the QNX resource-manager I/O protocol. | `_IO_CONNECT` answered with `EOK`; other I/O types get `ENOSYS`; TAZYN's private type is `_IO_MAX + 0x40`. |
| **`SCHED_FIFO`** | POSIX fixed-priority, first-in-first-out scheduling policy. | Control thread at priority 30 (default `--priority`). If setting it fails (e.g. missing privilege), the controller logs a warning and continues; timing evidence from that run is not representative. |
| **`CLOCK_MONOTONIC`** | Clock that never jumps backwards with wall-clock changes. | Realtime time base on QNX. |
| **`clock_nanosleep(..., TIMER_ABSTIME, ...)`** | Sleep until an absolute time, avoiding cumulative drift of relative sleeps. | Periodic control loop (default 50 ms). Resynchronises if more than one period late. |
| **Lateness / deadline miss** | Actual wake-up minus scheduled wake-up; a miss is lateness above the budget. | `TimingStats`; budget = half the period; reported by `STATS`. No QNX figures exist yet. |
| **Priority inheritance** | A mutex owner temporarily runs at the priority of the highest waiting thread. | The QNX controller relies on the default QNX mutex behaviour for its `pthread_mutex_t` (comment in `controller_qnx.cpp`); not verified on target. |

## Architecture and process terms

| Term | Definition |
|---|---|
| **ADR** | Architecture decision record, in [`docs/decisions/`](../decisions/README.md). |
| **Modular monolith** | One deployable API process composed of internal modules with explicit boundaries, instead of separate services. |
| **Portable core** | `tazyn_controller_core`: OS-free C++20 code shared by all front-ends. |
| **Front-end** | OS-specific executable around the core that supplies time and I/O (host stdin/stdout, QNX native IPC). |
| **BLOCKED** | Status reported by tools and tests when an environment prerequisite is missing (for example no QNX SDP). Neither a pass nor a failure. |
