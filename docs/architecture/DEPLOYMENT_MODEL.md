# Deployment model

For the public visitor site, see the [static demonstration](../hackathon/PUBLIC_DEMO.md).
It serves recorded data only and has no control-plane connection. The following models describe the separate controller environments.

| Model | Status |
|---|---|
| (a) Development host, all-in-one | **Implemented and verified** on Windows with clang 22 (host build compiles, all host tests pass). The controller also builds and passes `ctest` (4 of 4) with Linux GCC on Ubuntu 24.04 in Docker. A Docker Compose variant exists (section 1.1). |
| (b) Hackathon target: Ubuntu host + QEMU QNX 8.0 guest | **Not verified.** QNX code is written but has never been compiled with `qcc` or run; QNX SDP 8.0 is not installed on the development machine. The host side can now connect to the gateway (`TAZYN_QNX_GATEWAY`), but that path has never run against a real target. Remaining gaps in section 2.3. |
| (c) Future field deployment | **Not implemented, not supported.** Design intent only. |

## 1. (a) Development host, all-in-one

Everything runs on one machine. The controller is the portable C++ core behind the host front-end
(`tazyn-controller-host`), started as a child process for each live session and each benchmark run.
This is **not** a QNX execution and its timing is not real-time.

```mermaid
flowchart LR
  subgraph host["Developer machine (Windows / Linux / macOS)"]
    BROWSER["Browser"]
    VITE["Vite dev server<br/>127.0.0.1:5310<br/>npm run dev"]
    subgraph api["uvicorn 127.0.0.1:8000<br/>uv run python -m tazyn_api"]
      APP["tazyn_api + LiveSession"]
      RUN["tazyn_orchestrator.Runner"]
    end
    CTRL["tazyn-controller-host --sim --config<br/>edge/qnx-controller/config/demo_intersection.conf<br/>(child process, stdin/stdout)"]
    FILES[("simulations/scenarios/*.toml<br/>artifacts/benchmarks/")]
  end
  BROWSER -->|"http://127.0.0.1:5310"| VITE
  VITE -->|"proxy /api, /ws"| APP
  APP --> RUN
  RUN -->|"wire protocol v1 over pipes"| CTRL
  RUN --> FILES
```

How it is started (`tools/tazyn.py`):

| Command | Effect |
|---|---|
| `python tools/tazyn.py bootstrap` | `uv sync --all-packages`; `npm ci` in `apps/command-center` |
| `python tools/tazyn.py build` | CMake + Ninja host build into `build/host` (prints "portable build - NOT a QNX build") |
| `python tools/tazyn.py test` | Host ctest, pytest (with `-rs`, so `BLOCKED` skip reasons are printed), vitest; reports "QNX on-target tests: BLOCKED" when no QNX environment |
| `python tools/tazyn.py dev` | Starts the API and the dashboard in the background; logs and PIDs in `artifacts/run/` |
| `python tools/tazyn.py sim <scenario>` / `bench <scenario>` / `bench --all` | Headless runs via `python -m tazyn_orchestrator` |
| `python tools/tazyn.py stop` | Stops processes started by `dev` |

Binding: the API binds `127.0.0.1` by default and logs a warning for any non-loopback address,
because it has no authentication. The Vite server binds `127.0.0.1:5310` with `strictPort`.

### 1.1 Docker Compose variant (host services only)

`infrastructure/docker/compose.yaml` runs the same host-side services in containers; it contains no
QNX component.

```bash
docker compose -f infrastructure/docker/compose.yaml up --build
```

| Service | Image stage (`infrastructure/docker/Dockerfile`) | Published port |
|---|---|---|
| `api` | `api` (Python 3.12; includes the host controller built by the `controller` stage) | `127.0.0.1:8000` |
| `dashboard` | `dashboard` (nginx serving the built dashboard, proxying `/api` and `/ws` to `api`) | `127.0.0.1:5310` |

Ports are published on loopback only because there is no authentication. Inside its container the
API binds `0.0.0.0`, so it logs the non-loopback warning. `TAZYN_ALLOW_FAULT_INJECTION` is `1` in the
compose file. The `controller` stage builds the portable controller with GCC on Ubuntu 24.04 and runs
`ctest` during the image build (4 of 4 passed); this is a Linux host build, **not** a QNX build.

## 2. (b) Hackathon target: Ubuntu host + QEMU QNX 8.0 guest

Intended topology: the Ubuntu host keeps the simulator, orchestrator, API and dashboard. The QNX 8.0
guest under QEMU runs the real-time controller and the network gateway. The host reaches the guest
over TCP port 7300.

```mermaid
flowchart LR
  subgraph ubuntu["Ubuntu host"]
    BROWSER["Browser"]
    VITE["Vite 127.0.0.1:5310"]
    API["tazyn_api 127.0.0.1:8000<br/>Runner + tazyn_sim + tazyn_optimizer"]
    TCPT["tazyn_wire.TcpTransport<br/>(selected by TAZYN_QNX_GATEWAY; never run against a target)"]
    QEMU["qemu-system-x86_64<br/>bridged / TAP network"]
  end

  subgraph guest["QNX 8.0 guest (x86_64), NOT built or run yet"]
    GW["tazyn-gateway<br/>--bind GUEST_IP --port 7300<br/>no auth"]
    subgraph ctrlproc["tazyn-controller --config demo_intersection.conf"]
      MAIN["main thread<br/>name_attach(tazyn_controller)<br/>MsgReceive / MsgReply"]
      LOOP["control thread<br/>SCHED_FIFO prio 30, period 50 ms<br/>clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)"]
      CORE["Controller + CommandProcessor<br/>(tazyn_controller_core, guarded by pthread mutex)"]
    end
    CTL["tazyn-ctl (local CLI)"]
    TESTS["tazyn_controller_tests<br/>(cross-compiled suite)"]
  end

  BROWSER --> VITE --> API --> TCPT
  TCPT -.->|"TCP GUEST_IP:7300<br/>wire protocol v1"| GW
  GW -->|"MsgSend(LineRequest)"| MAIN
  CTL -->|"MsgSend(LineRequest)"| MAIN
  MAIN -->|"handle(line, now_ms)"| CORE
  LOOP -->|"tick(now_ms)"| CORE
  QEMU --- guest
```

### 2.1 What exists for this model

| Item | Location | Status |
|---|---|---|
| CMake toolchain for `qcc`/`q++` `gcc_ntox86_64` | `edge/qnx-controller/cmake/qnx-x86_64.cmake` | Written; fails fast with a clear message if `QNX_HOST`/`QNX_TARGET` are unset. Not yet used with a real SDP. |
| QNX targets `tazyn-controller`, `tazyn-gateway`, `tazyn-ctl`, `tazyn_controller_tests` | `edge/qnx-controller/CMakeLists.txt` | Defined; built only when `CMAKE_SYSTEM_NAME=QNX`. |
| `python tools/tazyn.py qnx-build` | `tools/tazyn.py` | Exits with BLOCKED (code 3) when the SDP environment is missing. |
| `python tools/tazyn.py qnx-deploy <target-ip>` | `edge/qnx-tests/deploy_and_test.sh` | Copies binaries, config and golden session over `scp` (user `root` by default, `TAZYN_QNX_USER` overrides) to `/tmp/tazyn`, runs `on_target.sh`, stores logs under `artifacts/evidence/qnx-<UTC>/`. Refuses to run from Windows. |
| On-target checks | `edge/qnx-tests/on_target.sh` | Runs the unit suite with `TAZYN_GOLDEN`, starts the controller (`--period-ms 50 --priority 30`), sends `QUERY`/`REC` via `tazyn-ctl`, waits 60 s and reads `STATS`, checks `mode=FIXED_TIME` without optimizer input, then `QUIT`. |
| Host-side client | `tazyn_wire.TcpTransport(host, port=7300)`, opened by `tazyn_orchestrator.runner.open_qnx_gateway("host:port")` | Used by the live API session when `TAZYN_QNX_GATEWAY=host:port` is set (realtime clock, speed forced to 1). Never run against a gateway. |
| QNX preflight | `edge/qnx-tests/preflight/syntax_check.sh`, CI job `qnx-preflight` | Host GCC `-fsyntax-only` of the three QNX sources against hand-written stub headers (`preflight/stubs/sys/*.h`). 2026-12-06, Ubuntu 24.04 GCC in Docker: all three `PREFLIGHT-OK`. **Not a QNX build and not QNX evidence.** |

### 2.2 Bring-up order (connectivity first)

Each step must succeed and be recorded before the next one. None of these steps has been performed.

1. Install QNX SDP 8.0 on the Ubuntu host and source `qnxsdp-env.sh`; `python tools/tazyn.py doctor`
   must report `QNX_HOST`, `QNX_TARGET` and `qcc` as OK.
2. Create and boot the QNX 8.0 x86_64 QEMU guest following QNX's own QEMU documentation. Use
   bridged or TAP networking so that the guest has an address the host can route to (user-mode NAT
   without port forwarding will not let the host reach port 7300).
3. **Verify connectivity before deploying anything**: from the host, `ping` the guest and open an
   `ssh` session (required by `deploy_and_test.sh`).
4. `python tools/tazyn.py qnx-build`, then `python tools/tazyn.py qnx-deploy <guest-ip>`; review
   `artifacts/evidence/qnx-<UTC>/on_target.log`.
5. On the guest, start `tazyn-controller`, then `tazyn-gateway --bind <guest-ip> --port 7300`. The
   gateway default bind is `127.0.0.1`, which is only reachable from inside the guest.
6. From the host, open a raw TCP connection to `<guest-ip>:7300` and confirm the line
   `HELLO v=1 impl=tazyn-gateway platform=qnx clock=realtime transport=tcp`, then send `QUERY v=1`
   and expect a `STATE` line.
7. Only then start the API with `TAZYN_QNX_GATEWAY=<guest-ip>:7300` and start a live session. Check
   that `/api/health` reports `qnx_controller_connected: true` and that the dashboard banner reads
   "QNX 8.0 target controller (lab)". This step has never been performed.

The host and guest must be on an isolated lab network. The gateway has no authentication or
encryption.

### 2.3 Known gaps before (b) can work

These are observations from the code. Items fixed since the first review are listed separately.

| Gap (open) | Location |
|---|---|
| Nothing in this model has run: no `qcc` build, no QNX target, no session through a real gateway. The host-GCC preflight only checks C++ syntax against stub headers. | all of section 2 |
| Provenance through the gateway names the gateway (`impl=tazyn-gateway`), not the controller; `platform=qnx` is the gateway's own claim. | `Runner.frame()`, gateway `HELLO` |
| The simulator advances by `step_ms` per step, paced by `LiveSession.sleep()` at speed 1; it is not synchronised to the controller clock beyond that. | `Runner.step()`, `live.py` |
| Only the live API session can use the gateway. `tazyn_orchestrator run/bench`, `run_scenario()` and the integration tests always use the host controller. | `runner.py`, `__main__.py` |
| No authentication or encryption on the gateway; any local QNX process can send any verb to `tazyn_controller` or to a per-crossroad `tazyn_<slug>` controller (city mode: five controllers, five gateways on ports 7301–7305, [QNX_QEMU §9](../qnx/QNX_QEMU.md#9-the-taza-city-on-the-qnx-target)). | `gateway_qnx.cpp`, `controller_qnx.cpp` |
| The orchestrator never sends `HB`. | `runner.py` |

| Fixed (in source; not compiled with `qcc` or run) | Location |
|---|---|
| The broken `"BYE v=1"` string literal in the gateway's `QUIT` branch. | `gateway_qnx.cpp` |
| Gateway `QUIT` check is made on the parsed verb (leading-space bypass T-05 and `QUITX` handled); every line is validated with `wire::parse()`. | `gateway_qnx.cpp` |
| `TcpTransport` is selectable: `open_qnx_gateway()`; `LiveSession.start` uses it when `TAZYN_QNX_GATEWAY` is set. | `runner.py`, `live.py` |
| Optimizer decisions are elapsed-time based (`t - last decision >= DECISION_PERIOD_MS`) instead of `t % 2500 == 0`, so they also work with realtime timestamps; realtime sessions run at speed 1. | `Runner.step()`, `live.py`, `app.py` |
| `/api/health` reports `qnx_controller_connected` from the live session's controller platform and `qnx_gateway_configured`. | `tazyn_api/app.py` |
| QNX reply over 64 KiB keeps its terminal line; excess events are replaced by `EVENTS_TRUNCATED count=N`. | `controller_qnx.cpp` reply loop |

## 3. (c) Future field deployment (not implemented)

Design intent, recorded so that the safety boundary does not erode later. Nothing in this section
exists in code.

- **TAZYN never drives signal outputs directly.** Signal heads are driven by an approved traffic
  signal controller, chosen and configured by the road authority, with its own hardware conflict
  monitoring / interlocks that force a safe state independently of any software, including TAZYN.
- TAZYN's role is advisory: timing proposals and priority requests sent through an interface that
  the approved controller (or the authority's central system) exposes and validates. The interface
  has not been selected or designed.
- TAZYN's own deterministic controller logic would act as an additional validation layer before
  anything is sent, not as a replacement for the approved controller or the interlocks.
- Signal timings come from a qualified traffic engineer, not from `demo_intersection.conf`.
- Prerequisites not met today: authentication and authorisation on every interface, encrypted
  transport, audit persistence, a hazard analysis and the certifications required by the operating
  jurisdiction.

```mermaid
flowchart LR
  subgraph tazyn["TAZYN (advisory, untrusted from the field's point of view)"]
    PLAT["TAZYN platform<br/>optimizer, API, Command"]
    EDGE["TAZYN Edge<br/>validation layer"]
  end
  subgraph field["Road authority equipment (not TAZYN)"]
    APPROVED["Approved traffic signal controller"]
    INTERLOCK["Hardware conflict monitor / interlock"]
    HEADS["Signal heads"]
    DET["Detectors"]
  end
  PLAT --> EDGE
  EDGE -.->|"advisory timing / priority requests<br/>(interface not designed)"| APPROVED
  APPROVED --> INTERLOCK --> HEADS
  DET --> APPROVED
  APPROVED -.->|"status / detector data (read-only)"| EDGE
```
