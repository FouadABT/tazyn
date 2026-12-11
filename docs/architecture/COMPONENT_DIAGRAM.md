# Component diagram

All components below exist in the repository. Components marked *not compiled* are QNX-only
sources that have never been built with `qcc` (QNX SDP 8.0 is not installed on the development
machine). They pass a host-GCC syntax check against stub headers
(`edge/qnx-tests/preflight/syntax_check.sh`), which is not a QNX build.

## 1. Components and interfaces

```mermaid
flowchart TB
  subgraph browser["Browser"]
    CC["apps/command-center<br/>App.tsx + Radix Tabs<br/>useTelemetry() / api.ts"]
  end

  subgraph vite["Vite dev server 127.0.0.1:5310 (Docker: nginx, same port)"]
    PROXY["proxy /api -> http://127.0.0.1:8000<br/>proxy /ws -> ws://127.0.0.1:8000"]
  end

  subgraph apiproc["uvicorn process 127.0.0.1:8000 (tazyn_api)"]
    APP["tazyn_api.app<br/>FastAPI routes"]
    LIVE["tazyn_api.live.LiveSession<br/>step loop + fan-out"]
    subgraph orch["tazyn_orchestrator"]
      RUNNER["Runner"]
      MONITOR["SafetyMonitor"]
      BENCH["benchmark.run_benchmark / write_outputs"]
    end
    OPT["tazyn_optimizer<br/>FixedTimeStrategy / QueueWeightedStrategy"]
    SIM["tazyn_sim<br/>IntersectionModel, load_scenario"]
    CONTRACTS["tazyn_contracts<br/>DataSource, Pydantic contracts"]
    subgraph wire["tazyn_wire"]
      CLIENT["ControllerClient"]
      SUBT["SubprocessTransport"]
      TCPT["TcpTransport"]
    end
  end

  subgraph hostctl["child process (one per session / benchmark run)"]
    HOSTFE["tazyn-controller-host<br/>host/main_host.cpp<br/>--sim | --realtime"]
    CORE1["tazyn_controller_core<br/>wire::CommandProcessor + Controller"]
  end

  subgraph qnx["QNX 8.0 target (not compiled with qcc, not run)"]
    GW["tazyn-gateway<br/>qnx/gateway_qnx.cpp<br/>TCP --bind 127.0.0.1 --port 7300"]
    QCTL["tazyn-controller<br/>qnx/controller_qnx.cpp<br/>main: MsgReceive server<br/>control: SCHED_FIFO loop"]
    CORE2["tazyn_controller_core"]
    CTL["tazyn-ctl<br/>qnx/ctl_qnx.cpp"]
  end

  CC -->|"HTTP GET/POST /api/*"| PROXY
  CC -->|"WebSocket /ws/telemetry"| PROXY
  PROXY --> APP
  APP --> LIVE
  APP --> BENCH
  LIVE --> RUNNER
  BENCH --> RUNNER
  RUNNER --> SIM
  RUNNER --> OPT
  RUNNER --> MONITOR
  RUNNER --> CONTRACTS
  RUNNER --> CLIENT
  CLIENT --> SUBT
  CLIENT -.->|"if TAZYN_QNX_GATEWAY is set"| TCPT
  SUBT -->|"stdin/stdout, wire protocol v1"| HOSTFE
  HOSTFE --> CORE1
  TCPT -.->|"TCP 7300, wire protocol v1 (no auth)"| GW
  GW -->|"name_open(tazyn_controller) + MsgSend(LineRequest)"| QCTL
  CTL -->|"name_open + MsgSend(LineRequest)"| QCTL
  QCTL --> CORE2
```

Notes:

- `CLIENT -.-> TCPT`: `tazyn_orchestrator.runner.open_qnx_gateway("host:port")` builds a
  `ControllerClient` on `TcpTransport`. The live API session uses it when the environment variable
  `TAZYN_QNX_GATEWAY=host:port` is set; otherwise `open_host_controller()` starts the host binary
  through `SubprocessTransport`. The CLI (`sim`, `bench`) and `run_scenario()` always use the host
  controller. The gateway path is dashed because it has **not been verified against a real QNX
  target**.
- The browser never talks to the controller. The dashboard only uses the API.

### Interface summary

| Interface | Provider | Consumer | Transport | Contract | Auth |
|---|---|---|---|---|---|
| Wire protocol v1 over stdio | `tazyn-controller-host` | `tazyn_wire.SubprocessTransport` | Child process stdin/stdout, one line per command | [EVENT_CONTRACTS.md section 5](EVENT_CONTRACTS.md#5-controller-wire-protocol-v1) | n/a (local process) |
| Wire protocol v1 over TCP | `tazyn-gateway` (QNX) | `tazyn_wire.TcpTransport` (via `open_qnx_gateway()`) | TCP, default `127.0.0.1:7300`, one client at a time | Same, plus gateway-local `HELLO`, local `ERR code=PARSE` for lines that fail `wire::parse()`, `ERR code=CONTROLLER_UNREACHABLE`, local `QUIT` handling | **None** (lab network only) |
| QNX native IPC | `tazyn-controller` (`name_attach` name `tazyn_controller`, or `tazyn_<slug>` with `--name` for one controller per city crossroad; local node) | `tazyn-gateway`, `tazyn-ctl` | `MsgSend` / `MsgReceive` / `MsgReply` | `LineRequest` (type `_IO_MAX + 0x40`, subtype 1), reply = newline-separated lines, max 64 KiB | None (local node; process-level only) |
| HTTP API | `tazyn_api` (uvicorn, `127.0.0.1:8000`) | Dashboard, `tools/tazyn.py health` | HTTP/JSON | Routes in section 1.1 | **None** (MVP) |
| Telemetry stream | `tazyn_api` `/ws/telemetry` | Dashboard `useTelemetry()` | WebSocket, JSON text frames | `Runner.frame()` / `apps/command-center/src/lib/types.ts` | **None** |
| Scenario files | `simulations/scenarios/*.toml` | `tazyn_sim.load_scenario` | File | `tazyn_sim/scenario.py` (`parse_scenario`) | n/a |
| Controller configuration | `edge/qnx-controller/config/*.conf` | Controller (`parse_config`), orchestrator (`parse_conf`), optimizer bounds | File, `key = value` | `src/config.cpp` (`validate`) | n/a |

### 1.1 HTTP routes (`services/city-api/src/tazyn_api/app.py`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Host controller binary availability, live-session status, `fault_injection_enabled`. `qnx_controller_connected` is `true` only while the live session's controller reports `platform=qnx` in its `HELLO`; `qnx_gateway_configured` is `true` when `TAZYN_QNX_GATEWAY` is set. |
| GET | `/api/meta` | Product name, data policy text ("All data shown is simulated...") and a description of each controller source (`host-controller`; `qnx-controller` via `tazyn-gateway` with `TAZYN_QNX_GATEWAY=host:port`, lab network only, not yet verified against a real target). |
| GET | `/api/scenarios` | Scenario list parsed from `simulations/scenarios/*.toml`. |
| POST | `/api/session/start` | Start a live session (`scenario_id`, `strategy` in `fixed-time`/`queue-weighted`, `speed` 0.25..50). Connects to the host controller, or to `tazyn-gateway` when `TAZYN_QNX_GATEWAY` is set. A realtime controller clock forces speed 1. |
| POST | `/api/session/stop` | Stop the live session and close the controller connection. |
| POST | `/api/session/speed` | Change speed / pause. Speed stays 1 for a realtime controller clock. |
| GET | `/api/session/state` | Latest telemetry frame (404 if no session). |
| POST | `/api/session/inject` | Fault/scenario injection: `optimizer_offline`, `optimizer_online`, `sensor_fail`, `sensor_restore`, `invalid_recommendation`, `emergency`, `controller_fault`, `controller_reset`. Disabled (403) when `TAZYN_ALLOW_FAULT_INJECTION=0`; default is enabled. |
| POST | `/api/benchmarks/run` | Run `fixed-time` and `queue-weighted` on one scenario; writes JSON/MD/CSV under `artifacts/benchmarks/`. |
| GET | `/api/benchmarks/latest` | Last benchmark of this API process. |
| WS | `/ws/telemetry` | Sends the latest frame on connect, then one frame per simulation step. |

CORS allows only `http://localhost:5310` and `http://127.0.0.1:5310`.

### 1.2 Controller processes

| Binary | Source | Built when | Clock | I/O |
|---|---|---|---|---|
| `tazyn-controller-host` | `host/main_host.cpp` | Non-QNX CMake builds | `--sim` (default): time advances only via `TICK`. `--realtime [--period-ms 10..1000]`: internal loop on `std::chrono::steady_clock`, default 100 ms. | stdin/stdout |
| `tazyn-controller` | `qnx/controller_qnx.cpp` | `CMAKE_SYSTEM_NAME=QNX` only | Realtime only: `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)`; `--period-ms` default 50, `--priority` default 30 (`SCHED_FIFO`) | QNX native IPC; `HELLO`/`INFO` lines go to its own stdout (log), not to clients |
| `tazyn-gateway` | `qnx/gateway_qnx.cpp` | QNX only | n/a (holds no controller state) | TCP <-> `MsgSend`; each line checked with `wire::parse()` first; `QUIT` (parsed verb) answered locally |
| `tazyn-ctl` | `qnx/ctl_qnx.cpp` | QNX only | n/a | One line via `MsgSend`, prints reply and `ipc_round_trip_us` on stderr |
| `tazyn_controller_tests` | `tests/*.cpp` | Always (unless `TAZYN_BUILD_TESTS=OFF`); installed on QNX for on-target runs | n/a | ctest suites `controller.config`, `controller.state_machine`, `controller.safety`, `controller.wire` |

## 2. Controller state machine

Source of truth: `State` in
[`types.hpp`](../../edge/qnx-controller/include/tazyn/controller/types.hpp), names from
`to_string(State)` in [`types.cpp`](../../edge/qnx-controller/src/types.cpp), transition table
`kAllowedTransitions` in [`state_machine.cpp`](../../edge/qnx-controller/src/state_machine.cpp).
Any state may move to `FAULT_ALL_RED` (the fail-safe direction); every other edge is listed
explicitly. There is no green-to-green edge and no edge that skips a yellow or all-red interval.

```mermaid
stateDiagram-v2
  [*] --> INIT_ALL_RED: start(now)
  INIT_ALL_RED --> NS_GREEN: startup_all_red_ms elapsed
  NS_GREEN --> NS_YELLOW: green target elapsed
  NS_YELLOW --> ALL_RED_AFTER_NS: yellow_ms elapsed
  ALL_RED_AFTER_NS --> EW_GREEN: all_red_ms elapsed
  EW_GREEN --> EW_YELLOW: green target elapsed
  EW_YELLOW --> ALL_RED_AFTER_EW: yellow_ms elapsed
  ALL_RED_AFTER_EW --> NS_GREEN: all_red_ms elapsed

  INIT_ALL_RED --> FAULT_ALL_RED: fault
  NS_GREEN --> FAULT_ALL_RED: fault
  NS_YELLOW --> FAULT_ALL_RED: fault
  ALL_RED_AFTER_NS --> FAULT_ALL_RED: fault
  EW_GREEN --> FAULT_ALL_RED: fault
  EW_YELLOW --> FAULT_ALL_RED: fault
  ALL_RED_AFTER_EW --> FAULT_ALL_RED: fault
  FAULT_ALL_RED --> INIT_ALL_RED: operator RESET
```

### State outputs and durations

| State | `ns` / `ew` aspect (`outputs_for`) | Leaves after | `why` on exit (`TRANSITION` event) |
|---|---|---|---|
| `INIT_ALL_RED` | `R` / `R` | `startup_all_red_ms` (default 4000) | `startup_clearance_done` |
| `NS_GREEN` | `G` / `R` | Green target (see below) | `green_complete`, `preempted_by_emergency`, `emergency_hold_cap` |
| `NS_YELLOW` | `Y` / `R` | `yellow_ms` (3500) | `yellow_complete` |
| `ALL_RED_AFTER_NS` | `R` / `R` | `all_red_ms` (2000) | `clearance_complete` |
| `EW_GREEN` | `R` / `G` | Green target | as `NS_GREEN` |
| `EW_YELLOW` | `R` / `Y` | `yellow_ms` | `yellow_complete` |
| `ALL_RED_AFTER_EW` | `R` / `R` | `all_red_ms` | `clearance_complete` |
| `FAULT_ALL_RED` | `RF` / `RF` (red flash) | Only on accepted `RESET` | `operator_reset` |

"Leaves after" is a minimum. Each evaluation (`tick`, or the advance at the start of every command)
performs **at most one** transition, and the new state is entered at the evaluation time `now`, when
its aspects are presented. A state is therefore displayed for at least its duration and at most one
evaluation period longer. A gap between evaluations larger than `max_evaluation_gap_ms` (default
1000) is recorded as `LATE_EVALUATION`; nothing is replayed in the past.

Green target (`Controller::green_target`):

- Normal: the green duration locked when the green was entered (`active_green_ms`), taken from the
  effective plan (adaptive plan if mode is `ADAPTIVE` and the plan is unexpired, otherwise the fixed
  plan) and clamped to `[min_green_ms, max_green_ms]`. A newly accepted recommendation therefore
  applies **from the next green**.
- Emergency for the *same* group: held up to `emergency_max_hold_ms` after the hold started, never
  beyond `max_green_ms` from green entry.
- Emergency for the *conflicting* group: `min_green_ms`, so the green ends as soon as the minimum
  green is satisfied.

Fault causes (`latch_fault` reasons): `invalid_config`, `clock_regression`,
`illegal_transition_<FROM>_to_<TO>`, `conflicting_outputs`, and `injected_<reason>` via the `FAULT`
command (only when `allow_fault_injection = true`). A late evaluation is not a fault.

## 3. Operating mode (orthogonal to state)

`Mode` is tracked separately from `State` and reported in every `STATE` line.

```mermaid
stateDiagram-v2
  [*] --> FIXED_TIME: start(now)
  FIXED_TIME --> ADAPTIVE: REC accepted
  ADAPTIVE --> FALLBACK: watchdog, plan expired or silence exceeds comm_timeout_ms
  FALLBACK --> ADAPTIVE: REC accepted
  FIXED_TIME --> FAULT: fault latched
  ADAPTIVE --> FAULT: fault latched
  FALLBACK --> FAULT: fault latched
  FAULT --> FIXED_TIME: operator RESET
```

- The watchdog only runs in `ADAPTIVE` after at least one accepted recommendation. Without optimizer
  input the controller stays in `FIXED_TIME` indefinitely.
- In `ADAPTIVE` the watchdog first checks the accepted plan: if it has expired (`issued + ttl`) or
  none is held, it emits `WATCHDOG plan=expired` and moves to `FALLBACK`
  (`why=recommendation_plan_expired`). Heartbeats alone never keep `ADAPTIVE`. Otherwise it moves
  to `FALLBACK` (`why=optimizer_contact_lost`) when contact is older than `comm_timeout_ms`.
- Optimizer contact is refreshed by an accepted `REC` or by `HB`. A rejected `REC` does not refresh
  contact.
- In `FALLBACK` and `FIXED_TIME` the next greens use `fixed_green_ns_ms` / `fixed_green_ew_ms`.
