# TAZYN Threat Model

Status: prototype, simulation only, lab use. Last reviewed against the code on 2026-12-06.

Method: STRIDE (Spoofing, Tampering, Repudiation, Information disclosure,
Denial of service, Elevation of privilege) applied to each trust boundary.
Threat IDs are stable and referenced from code: **T-01** (gateway has no
authentication or encryption) is cited in
[gateway_qnx.cpp](../../edge/qnx-controller/qnx/gateway_qnx.cpp), **T-03**
(API has no authentication) in
[app.py](../../services/city-api/src/tazyn_api/app.py).

**Summary: no authentication or encryption exists on any interface.** The
prototype is safe to run only because (a) every service binds to loopback by
default, (b) it drives a simulated intersection, and (c) the controller
validates the *content* of every command. Content validation limits what a
command can do; it does not establish who sent it.

Related: [SAFETY_BOUNDARIES.md](SAFETY_BOUNDARIES.md) (INV-5),
[HAZARD_REGISTER.md](HAZARD_REGISTER.md) (H-04, H-08, H-09, H-10, H-17, H-18).

---

## 1. Assets

| ID | Asset | Why it matters |
|---|---|---|
| A-1 | Integrity of signal state and aspects | The safety-relevant output. In this project it drives only the simulator. |
| A-2 | Controller configuration (`edge/qnx-controller/config/*.conf`) | Defines every timing bound the controller enforces. |
| A-3 | Command channel: `REC`, `HB` | Can change green allocation within bounds and keep the watchdog satisfied. |
| A-4 | Priority channel: `EMERG`, `EMERG_CLEAR` | Can reorder phases and hold a green up to the hold cap. |
| A-5 | Operator channel: `RESET`, `FAULT`, `QUIT`, `TICK` | Can clear a latched fault, force fail-safe, stop the process, or (simulation clock) drive time. |
| A-6 | Audit trail (`EVT` lines) | Basis for reconstructing incidents. |
| A-7 | Availability of the controller and its inputs | Loss of input must lead to fallback, not to unsafe behaviour. |
| A-8 | Telemetry and benchmark output | All simulated; no personal data is collected or processed. Matters for honest reporting (H-14). |
| A-9 | Source, dependencies, build toolchain, binaries | Supply chain for everything above. |

## 2. Trust boundaries and data flows

```mermaid
flowchart LR
  B["Browser: command-center<br/>(Vite dev server or Docker nginx, 127.0.0.1:5310)"]
  API["city-api (FastAPI)<br/>127.0.0.1:8000<br/>LiveSession + Runner"]
  HC["tazyn-controller-host<br/>(subprocess, stdin/stdout)"]
  CLIENT["Lab client<br/>TcpTransport"]
  GW["tazyn-gateway (QNX)<br/>TCP 7300, bind 127.0.0.1 default"]
  QC["tazyn-controller (QNX)<br/>name_attach 'tazyn_controller'"]
  CTL["tazyn-ctl (QNX, local)"]
  SC["Supply chain<br/>PyPI / npm / QNX SDP / CMake"]

  B -->|"TB-1: HTTP JSON + WebSocket"| API
  API -->|"TB-2: wire v1 over pipes"| HC
  API -.->|"TB-3 when TAZYN_QNX_GATEWAY is set"| CLIENT
  CLIENT -->|"TB-3: wire v1 over TCP"| GW
  GW -->|"TB-4: MsgSend"| QC
  CTL -->|"TB-4: MsgSend"| QC
  SC -.->|"TB-5: build inputs"| API
  SC -.->|"TB-5"| HC
  SC -.->|"TB-5"| QC
```

| Boundary | Between | Transport | Notes from the code |
|---|---|---|---|
| TB-1 | Dashboard ↔ city-api | HTTP JSON, WebSocket `/ws/telemetry` | No authentication. Loopback bind by default; warning logged on other binds. The Docker compose file (`infrastructure/docker/compose.yaml`) publishes the API on `127.0.0.1:8000` and the dashboard (nginx) on `127.0.0.1:5310` only; inside the container the API binds `0.0.0.0`. CORS allow-list `localhost:5310` / `127.0.0.1:5310`, methods GET/POST. WebSocket has no Origin check. Fault-injection endpoint enabled unless `TAZYN_ALLOW_FAULT_INJECTION=0` (compose sets `1`). |
| TB-2 | city-api / orchestrator ↔ host controller subprocess | Wire protocol v1 on stdin/stdout | Whoever writes stdin is fully trusted for that process, including `TICK` (simulation clock) and `QUIT`. By default the API starts the host controller. |
| TB-3 | Host ↔ QNX gateway | TCP, plaintext ASCII lines | No authentication, no encryption (T-01). One client at a time, `listen` backlog 1; a client that sends nothing for 15 s is dropped (since 2026-12-11: a connection cut by the network otherwise blocked every reconnection; it also bounds how long one idle client can hold the port). The live API session connects here when `TAZYN_QNX_GATEWAY=host:port` is set; the city twin opens one connection per listed crossroad when `TAZYN_CITY_QNX=junction:<slug>=host:port,...` is set (up to five, T-19). For the city, `qnx-city start` runs five gateways on ports 7301–7305, bound to the target's lab address (not loopback), each fixed at start to one controller name (`--target`); a client cannot choose or change the target, and the gateway `HELLO` does not name it, so the port-to-crossroad pairing rests on the operator's start script. Verified 2026-12-06 against the QNX 8.0 QEMU target (E8, E9) and 2026-12-11 with five pairs (E10). The `HELLO` line's `platform=qnx` is self-reported and unauthenticated. |
| TB-4 | Gateway / `tazyn-ctl` ↔ controller | QNX native message passing (`name_open` / `MsgSend` / `MsgReceive`) | Any local process that can open the name can send any verb, including `QUIT`, `RESET`, `FAULT`. Message type and length are checked (`kMsgTypeLine`, `kMsgSubtypeV1`, `length <= 512`). Not compiled or run. |
| TB-5 | Supply chain | `uv.lock`, `apps/command-center/package-lock.json`, CMake/Ninja from PyPI, Docker base images (`ubuntu:24.04`, `python:3.12-slim`, `node:22-slim`, `nginx:1.27-alpine`, tag-pinned, not digest-pinned), QNX SDP (licensed, not in repo) | Lockfiles exist. No SBOM, no signature verification. Dependency audit and secret scan run in the `security` workflow (`.github/workflows/security.yml`), not in `tazyn.py test`. |

## 3. STRIDE by boundary

| Boundary | S | T | R | I | D | E |
|---|---|---|---|---|---|---|
| TB-1 Dashboard ↔ API | T-03 | T-03, T-15 | T-10 | T-04 | T-03, T-16 | T-03 |
| TB-2 API ↔ subprocess | — (local pipe) | T-12 | T-10 | — | T-12 | T-12 |
| TB-3 Host ↔ gateway | T-01, T-02, T-09 | T-01, T-02, T-14 | T-10 | T-01 | T-05, T-07, T-16 | T-01 |
| TB-4 Gateway ↔ controller IPC | T-06 | T-06 | T-10 | T-06 | T-05, T-06, T-08 | T-06 |
| TB-5 Supply chain | T-13 | T-13 | — | — | — | T-13 |

## 4. Threats

| ID | STRIDE | Threat | Implemented mitigation | Planned mitigation | Status |
|---|---|---|---|---|---|
| **T-01** | S, T, I, E | **Gateway has no authentication or encryption.** Any peer that reaches TCP 7300 can send every verb and read all state. | Default bind `127.0.0.1`; startup banner `NO AUTH — lab network only`; gateway holds no control logic; every line checked with `wire::parse()` (grammar and length); controller validates content of every command; `QUIT` never forwarded (parsed-verb check, T-05). | Mutual TLS terminating in the gateway with per-device client certificates; HMAC-signed commands verified in the controller (T-02); deployment only on an isolated network segment. | **Open** |
| T-02 | S, T | Forged or replayed recommendations (`REC`) on any channel. | `seq` strictly increasing; `issued_ms` skew check; TTL range and expiry; bounds, step and cycle checks; confidence floor (self-reported, not a security control). | HMAC over the canonical command line (including `seq`, `issued`, `ttl`) with a per-session key, verified in `Controller::submit()` before any state change; replay state persisted across restarts; key provisioning per optimizer. | Partial (freshness only) |
| **T-03** | S, T, D, E | **City API has no authentication.** Any local process (or any host, if bound to a non-loopback address) can start/stop sessions, inject faults, request emergencies, and issue `controller_reset`. | Loopback bind by default with warning otherwise; CORS allow-list; request models validated with pydantic (`StartRequest`, `InjectRequest`, speed bounds); fault injection can be disabled with `TAZYN_ALLOW_FAULT_INJECTION=0`. By default the API drives the simulated host controller; with `TAZYN_QNX_GATEWAY` set it drives whatever controller is behind that gateway, so these unauthenticated endpoints then reach that controller too. | Authentication (for example OIDC or session tokens) and authorisation using the existing `Permission` / `Role` contracts in `packages/domain-contracts/src/tazyn_contracts/platform.py` (`INJECT_FAULTS`, `REQUEST_EMERGENCY_PRIORITY`, `RESET_CONTROLLER_FAULT`, ...), which are defined but **not enforced**; fault injection off by default; audit records with actor identity. | **Open** |
| T-04 | I | WebSocket telemetry readable cross-origin (no Origin check; CORS does not apply to WebSockets); DNS rebinding against a loopback service without Host validation. | Data is simulated; no personal data. | Origin and Host header validation; authenticated WebSocket. | Open (low impact) |
| T-05 | D | **Gateway `QUIT` filter bypass.** The earlier gateway blocked lines with a raw-text prefix match, but `wire::parse()` skips leading spaces, so `" QUIT v=1"` would have been forwarded and stopped the controller process. | The gateway now runs `wire::parse()` on every line, answers parse errors itself, and compares the **parsed** verb with `QUIT`: `" QUIT v=1"` gets `BYE v=1` and is never forwarded; `"QUITX v=1"` is no longer treated as `QUIT` (`edge/qnx-controller/qnx/gateway_qnx.cpp`, main receive loop). | Automated test once the gateway can be built and run on QNX; refuse `QUIT` in `CommandProcessor` unless it arrives on a privileged local channel (see T-06). | **Fixed in source** (not compiled with `qcc` or run; host-GCC preflight syntax check only) |
| T-06 | S, T, I, D, E | Any local QNX process can `name_open()` any controller name (`tazyn_controller`, or `tazyn_<slug>` per city crossroad) and send any verb, including `QUIT`, `RESET`, `FAULT`. **Name squatting:** a local process that attaches a `tazyn_<slug>` name before the controller starts, or after it exits, makes the controller fail visibly (exit 4), but the gateway's `name_open` would connect to the squatter and relay its replies to the API: that spoofs the display, not real aspects. | Message type, subtype and length checked; pulses and I/O messages handled; controller validates content. | Check client credentials (`ConnectClientInfo()`) and restrict verbs per client; in the gateway, check the server's identity (`ConnectServerInfo()` / pid) before forwarding; separate channels for operator and optimizer verbs; QNX security policies to restrict which process types can connect; drop unneeded procmgr abilities after start-up (keep only what `SCHED_FIFO` needs, such as `PROCMGR_AID_PRIORITY`). | Open (not built) |
| T-07 | D | Gateway resource exhaustion: one idle client blocks all others (single client, backlog 1, blocking `recv` with no timeout); command flooding. | Line and buffer limits; loss of input leads to controller fallback (safe direction). | Receive timeouts, per-client rate limits, connection limits, authenticated clients only. | Partial |
| T-08 | D | Timing interference on QNX: server thread holds the shared mutex while parsing and formatting, delaying the `SCHED_FIFO` control thread. | Comment relies on default QNX mutex priority inheritance; `TimingStats` counts deadline misses; the core records evaluations later than `max_evaluation_gap_ms` (`LATE_EVALUATION`). | Measure lock hold times on target; move formatting outside the lock; controller reaction to deadline misses. | Open (not measured) |
| T-09 | S, E | Spoofed emergency priority requests (`EMERG`) to hold a direction or starve another. | Validation, `PREEMPT_CONFLICT`, hold cap, clearances never shortened. | Signed requests from an authenticated priority source; rate limit; sequence numbers; audit with source identity. | Open |
| T-10 | R | Repudiation: commands carry no sender identity; audit trail is in memory, bounded, without wall-clock time or tamper evidence. | Deterministic, sanitized audit events for every decision. | Persist audit to append-only storage; hash-chain entries; record actor and wall-clock time using the `AuditEvent` contract. | Open |
| T-11 | I | Disclosure of configuration or state. | Nothing sensitive is stored; no secrets in the repository by design; root `.gitignore` excludes `.env`, keys and QNX license/SDK/image files; `gitleaks` runs in the `security` CI workflow (optional locally, checked by `tools/tazyn.py doctor`). | — | Accepted (low) |
| T-12 | T, D, E | Control of the subprocess pipe (TB-2) gives full control, including the simulation clock via `TICK`. | Host binary is started by the orchestrator with fixed argv (no shell); realtime mode refuses `TICK`. | None required for simulation; never use the simulation-clock binary to drive anything real. | Accepted (simulation by design) |
| T-13 | S, T, E | Supply-chain compromise (PyPI, npm, CMake/Ninja wheels, QNX SDP, CI). | `uv.lock` and `package-lock.json` pin versions; ruff `S` (bandit) rules; no binaries committed by policy (`.gitignore` and the CI `hygiene` job); `pip-audit` and `npm audit` in the `security` workflow. | SBOM generation; pinned CI actions and Docker base-image digests; signed releases; reproducible builds; verify QNX SDP provenance through the vendor channel. | Partial |
| T-14 | T | Compromised or misbehaving optimizer (or any future AI/LLM) sending valid but adversarial recommendations, e.g. oscillating between bounds. | Bounds, `max_green_step_ms`, cycle limit, plan applies only from the next green. | Rate-of-change limits across consecutive plans; anomaly detection on accepted plans; signed recommendations bound to a known model version. | Partial |
| T-15 | T, E | Compromised dashboard bundle or XSS issuing API calls from the allowed origin. | React escapes rendered text; no HTML injection paths identified. | Content Security Policy; authenticated API (T-03). | Open (low) |
| T-16 | D | Fault injection enabled in demo setups: `allow_fault_injection = true` in `demo_intersection.conf`, API default `TAZYN_ALLOW_FAULT_INJECTION=1` (also set in `compose.yaml`) let any client latch the controller into fault. The five city controllers started by `qnx-city` load the same demo config, so any peer on the lab network can latch any crossroad into fault or send `RESET`. | Fault direction is fail-safe (red flash); flag must be set explicitly in the controller config or command line. | Disabled by default outside demos; authorised role required (T-03). | Accepted for demo |
| T-17 | T, I | Prompt injection into the AI agents (ADR-0011): tool results carry text an outsider can influence (OpenStreetMap street/place names, advisory-board notes posted through the unauthenticated API), which may steer the model's answer or make it post misleading advisories. | Agents have no actuation tool: tools are read-only plus `post_advisory`; signal aspects are decided only by the controller. Every tool call is shown in the UI; advisories are labelled by author; UI renders text, not HTML. | Authenticated API (T-03); mark tool-result text as untrusted in prompts; human review before any advisory is acted on. | Open (accepted for the simulation prototype) |
| T-18 | I, E | AI agent secrets and extensions: the Anthropic API key lives in the local environment; MCP servers listed in `simulations/agents/mcp_servers.toml` run as local processes with the user's rights. A malicious third-party server could read data it is given or misuse the machine. | Key only in git-ignored `.env`/environment, never logged or returned; servers can be added only by editing the file (the API cannot start processes); the bundled server talks to loopback only. | Do not pass the API key to MCP server processes; allow-list per-server environment; sandbox third-party servers. | Open |
| T-19 | S, T, D | City twin connected to QNX gateways (ADR-0012): up to five outbound unauthenticated TCP connections from `TAZYN_CITY_QNX`; any peer at a configured address can claim `platform=qnx` in `HELLO` and feed aspects to the display; a controller lost behind its gateway answers `ERR`. | Addresses come only from the operator's environment; unknown crossroads are refused (409); the platform is labelled "gateway-reported, not verified"; any non-`STATE` reply, a frozen controller clock or an unknown/conflicting aspect pair is shown all red and marked lost; the display is judged independently on the simulation clock; realtime controllers pin the run to 1×; the comparison tool refuses QNX controllers. | Authenticated gateway (T-01); controller identity in `HELLO` signed by the device; isolated lab network only. | Open (accepted for the simulation prototype) |
| T-20 | S, T, D | Table-top model (ADR-0013): the USB serial link to the ESP32 has no authentication; any local process that opens the COM port can send aspect or barrier commands; a very large `seq` locks out the bridge until the board resets; the bridge reads the unauthenticated city API. | The node refuses conflicting, malformed and replayed commands and falls back to flashing red after 1 s without valid commands; the bridge only reads a loopback API by default (no proxies, no redirects, 4 MB cap); it is a model with LEDs and a hobby servo, never field equipment. | Authenticated serial framing if the model ever leaves the bench; operator lock-out of the COM port. | Open (accepted for the bench model) |
| T-21 | S, T, D | Device hub (ADR-0014): `/api/devices/*` is unauthenticated like the rest of the API. Any caller can report a fake "connected · external" device, push fake camera counts, attach or remove simulated devices, or poll another device's `/command`. A networked board needs the API reachable beyond loopback, over plain HTTP: an attacker on that network path can send a node any non-conflicting pair with a higher `seq` (the node checks conflicts and replays, not sequence legality). | Devices and cameras cannot influence the controller, the optimizer or the city display (display and counts only). Every signal link falls back to flashing red. `/command` is POST-only (no plain-link CSRF), rate-limited, and re-syncs through all red after a silence or whenever the caller's `after` is not the last sequence issued, so two pollers of one slot are both held in all red. Occupied slots answer 409. Inputs are validated (`extra=forbid`, bounded values, fixed device ids). The dashboard labels simulated devices, labels external status "self-reported", and shows self-reported conflicting aspects as an alarm. The API binds to loopback by default. | Per-device credentials and an authenticated, integrity-protected transport before any use outside an isolated lab network. | Open (accepted for the simulation prototype) |
| T-22 | S, T, D | E11 failure demos: `POST /api/city/advice` and `POST /api/city/ambulance` are unauthenticated like the rest of the API (T-03). A caller can pause the optimizer's advice (each controller then runs its fixed plan: degraded efficiency, not an unsafe state) or dispatch simulated ambulances, which make the bridge send `EMERG` requests. Bounds: the controller validates every request (TTL ≤ 60 s, one group at a time, hold cap 45 s, never a skipped yellow/all-red), at most 3 ambulances at a time, requests expire on their own. `qnx-city link-cut` uses `sudo pfctl` on the target (lab VM, passwordless sudo for `qnxuser`); it only acts when pf is disabled, loads two rules for ports 7301–7305 and restores itself. Mitigation: API on loopback only; never run these demos on a network shared with real equipment. |

## 5. Mitigations: implemented vs planned

| Control | State |
|---|---|
| Content validation of every command in the controller (INV-3, INV-4, INV-9) | **Implemented**, verified on host |
| Strict wire grammar: ASCII only, 512-byte lines, 128-byte values, no duplicate keys, version check | **Implemented**, verified on host |
| Loopback-only default binds (API, gateway; Docker compose publishes on `127.0.0.1` only) | **Implemented** (gateway not built) |
| Network isolated in a separate gateway process; controller opens no socket | **Implemented in source**, not built or run |
| Gateway validates every line with `wire::parse()` and refuses to forward `QUIT` (parsed verb) | **Implemented in source** (T-05 fixed), not built or run |
| Fault injection behind a flag | **Implemented**, but enabled in demo config and API default |
| Dependency audit (`pip-audit`, `npm audit`) and secret scan (`gitleaks`) in CI | **Implemented** (`security` workflow) |
| HMAC-signed recommendations and emergency requests | Planned, not implemented |
| mTLS on the gateway | Planned, not implemented |
| API authentication and role-based authorisation | Planned; `Permission`/`Role` contracts exist but are unused |
| QNX client credential checks, security policies, procmgr ability restriction | Planned, not implemented |
| Persistent, tamper-evident audit | Planned, not implemented |
| SBOM, signed releases | Planned, not implemented |
| Replay protection (sequence numbers) for emergency requests | Planned, not implemented (T-09) |

## 6. Rules until authentication exists

1. Run the API and gateway on loopback or on an isolated lab network only.
2. Never expose TCP 7300 or 8000 to a shared, municipal or public network.
3. Never connect any TAZYN component to real signal equipment.
4. Treat every number in this repository's benchmarks as modeled output.
