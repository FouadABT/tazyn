# Engineering progress log

Concise, chronological. Newest last. Times are approximate (UTC dates).

## 2026-12-05 — Phase 0: discovery
- Audited the machine ([ENVIRONMENT_AUDIT](ENVIRONMENT_AUDIT.md)): Windows 11, Docker, clang 22, MSVC 14.51, Python 3.12,
  Node 22, uv. **No QNX SDP, no QEMU, no Ubuntu host, no CMake/Ninja on PATH, no gh.**
- Read official QNX pages (getqnx, SDP 8.0 quick start, QSTI-QEMU, library reference for every API used, qcc).
  Devpost pages returned HTTP 403 → hackathon rules unverified.
- Read current Claude Code docs (sub-agents, skills, hooks, settings, permissions, MCP, memory).

## 2026-12-05/06 — Phase 1–3: foundation and vertical slice
- `git init -b main`; Apache-2.0 licence fetched from apache.org.
- Portable C++20 controller core (FSM, validation, watchdog, emergency preemption, audit, wire protocol v1) with host
  front-end; QNX front-end (SCHED_FIFO loop, `name_attach`/`MsgReceive` server, TCP gateway, CLI) written against docs.
- uv workspace (contracts, simulator, wire adapters, optimizer, orchestrator, API); CMake + Ninja installed into `.venv`.
- Cross-language golden session for the wire protocol. **It caught a real bug:** the controller emitted values containing
  `=`, which its own grammar forbids → fixed, plus a grammar self-check on every outbound line.
- Six scenarios, independent Python safety monitor, benchmark runner. First results: adaptive strongly better under
  imbalance, slightly **worse** under balanced demand (recorded, not tuned away).
- Dashboard (React/TS/Vite/Tailwind/Radix): Overview, Digital Twin, Optimization, Safety & Diagnostics, Benchmarks;
  always-visible provenance banner. Verified visually with headless Edge screenshots.
- Screenshot review exposed an optimizer startup artefact (rate estimate from a few seconds of data → 47 s green):
  fixed by ramping observation confidence with detector coverage.

## 2026-12-06 — Phase 2: Claude Code workspace
- `CLAUDE.md` (imports `AGENTS.md`), 8 agents, 8 skills, `PreToolUse`/`PostToolUse` hooks (tested: force-push blocked,
  planted fake token detected), permission rules (commit/push ask; `.env`/keys unreadable).
- CI (hygiene, C++ matrix gcc/clang/msvc, QNX preflight, Python, dashboard), security workflow (gitleaks, pip-audit,
  npm audit), manual self-hosted `qnx-build` workflow, Dependabot, templates. Docker multi-stage build + compose.

## 2026-12-06 — Phase 4: verification and independent review
- Three documentation agents wrote architecture/ADR, safety/product and QNX/developer docs **from the code** and
  reported discrepancies. Findings fixed in code:
  - **Safety:** a late evaluation could replay transitions in the past, so a yellow/all-red appeared in the audit log
    but was never displayed. Fixed: at most one transition per evaluation, effective when displayed;
    `LATE_EVALUATION` audit event; displayed-sequence checks added to the C++ fuzz test and Python monitor.
  - **Safety:** mode stayed `ADAPTIVE` after plan expiry while heartbeats continued → now FALLBACK.
  - **Security:** gateway `QUIT` filter bypassable with a leading space → filter on the parsed verb.
  - Gateway string literal broken (would not compile) → fixed; QNX preflight (stub-header syntax check) added to CI.
  - QNX reply could drop its terminal line on large backlogs → always terminal + `EVENTS_TRUNCATED`.
  - Empty `reason` produced an invalid wire line; duplicate config keys accepted; event loss silent → all fixed.
  - API could not reach a QNX controller → `TAZYN_QNX_GATEWAY` + realtime runner fixes (unverified on real QNX).
- Encoding lesson: Python `read_text()` defaults to cp1252 on Windows; always pass `encoding="utf-8"` (now in CLAUDE.md).

## 2026-12-06 — Phase 5: environment completion
- Ran the checks that were still NOT RUN: Docker compose images (build + healthy + live session), pip-audit and npm audit
  (no known vulnerabilities).
- Prepared a Linux QNX lab host in WSL2 (Ubuntu 24.04): KVM works nested; QEMU 10.1.2 built with the official flags;
  libvirt `virbr0` + `bridge.conf`. Scripted in `infrastructure/scripts/setup_qnx_lab_host.sh` (idempotent). Graphics
  extras from the official page (Vulkan SDK repo, mesa PPA) skipped on purpose.
- Full suite passes on the Linux userland too. `qnx-build` correctly BLOCKED: the SDP needs the maintainer's licence.
- Lesson: Git Bash rewrites `/mnt/c/...` arguments to `wsl.exe`; prefix with `MSYS_NO_PATHCONV=1`. WSL appended the Windows
  PATH, so Windows `node`/`uv` could shadow Linux tools → `appendWindowsPath=false`.

## 2026-12-06 — Phase 6: first real QNX build
- Maintainer obtained the free QNX SDP 8.0 non-commercial licence and installed QNX Software Center + SDP 8.0 in the
  WSL2 lab host. `doctor` QNX section: all OK.
- First `qcc` build failed in ways the stub-header preflight could not catch: QNX headers hide POSIX declarations under
  strict `-std=c++20` (fix: `_QNX_SOURCE` on the QNX executables), and a GCC 12 `-Warray-bounds` false positive inside
  QNX libc++ (fix: `append()` in two front-end lines; test-only `-Wno-error`). Second build: PASS, evidence E1/E2.
- Independent safety review of the fix: OK (byte-identical output, core untouched); one pre-existing low-severity
  reply-path note recorded in QUALITY_STATUS.

## 2026-12-06 — Phase 7: first QNX on-target run
- QEMU quick-start image (20260902) unpacked (48 GB raw disk → 4.9 GB with `fallocate --dig-holes`), booted under
  QEMU 10.1.2 + KVM in WSL2. Fixed a stale libvirt network (no dnsmasq) and applied QNX's `net.sh` (setuid bridge helper).
- `qnxuser` login (root/root refused). On-target suite PASS twice: 38/38 tests, SCHED_FIFO 30 as non-root, IPC
  55–319 µs, 0 deadline misses in 60 s. Gateway TCP verified incl. the leading-space QUIT bypass. Live dashboard
  driven by the QNX controller (E9).
- Found by the real target: the Python safety monitor assumed a fresh controller → false violation when attaching to a
  running QNX controller. Fixed (sync from STATE, `deterministic_startup` NOT OBSERVED instead of a claimed PASS), 6
  tests, independent review OK (3 low findings applied). `tazyn-ctl` stdout/stderr interleaving fixed.

## 2026-12-06/07 — Phase 8: city twin (direction change by the maintainer)
- Scope widened from one intersection to the whole urban commune of Taza: real OSM street network in Eclipse SUMO
  (ADR-0010), live 2.5D dashboard tab, lanes/capacity and speed views, six vehicle types, parking with guidance,
  estimated population layer, rule-based sign suggestions. Everything not real is labelled assumed/simulated.
- AI agents (ADR-0011): TAZYN MCP server (8 tools, read-only + advisory board) and a Claude agent loop using
  client-side MCP. MCP layer verified over stdio; no Claude call verified yet (no API key in the process).
- The maintainer pasted an API key into the chat; it was not written anywhere by the assistant (the project's
  `.env` deny rule blocked it, correctly). Recommendation recorded: rotate that key.
- Found and fixed: one-way streets missing from the map; SUMO rejecting duplicate vType definitions across hourly
  route files; vitest failing on lowercase drive-letter paths (Windows).
- Not done yet from the city plan: TAZYN/QNX controllers driving the five smart junctions (signals still run SUMO
  placeholder programs), incidents, sensor network.

## 2026-12-08 — Phase 9: city crossroads decided by TAZYN controllers (ADR-0012)
- Maintainer decisions: no hardware for the hackathon (sensing-ready software instead, SENSING_AND_SCALE_PLAN);
  rules verified; repository `FouadABT/tazyn` created (private) and pushed.
- The 5 Taza smart crossroads are now decided by one TAZYN controller each (host build); SUMO only displays
  through signal-group maps validated against SUMO's own conflict table and program. Virtual approach detectors
  feed the advisory optimizer. Dashboard: per-crossroad controller state, advice verdicts, monitor counts.
- Safety review: **BLOCK** first (F1: a gateway `ERR` reply kept showing the last green; F2: QNX city runs were not
  pinned to 1×). Fixed: fail-safe all-red + controller lost on any non-STATE reply / frozen clock / bad aspects;
  a second independent monitor judges the displayed aspects on the simulation clock; realtime runs pinned to 1×
  at 0.25 s steps; maps validated before every use; start/stop serialised; honest "gateway-reported" QNX label;
  threat T-19. Re-review: approve with fixes; N1–N5 fixed. A flaky end-to-end test turned out to be a race
  (`finished` reported before cleanup) and was fixed, not retried away.
- Modeled comparison 07:00–09:00 (assumed demand): waiting at the smart crossroads −46 % (TAZYN fixed plan) and
  −69 % (adaptive) versus SUMO's programs, mostly from a shorter cycle under light assumed demand; trips completed
  −0.5 % with adaptive (regression, reported).

## 2026-12-09 — Phase 10: table-top crossroad (ESP32) and signal heads on the map (ADR-0013)
- **Board:** the maintainer's ESP32 starter kit (ESP-WROOM-32, MicroPython 1.29.0) drives six LEDs and an SG90
  barrier servo. A PC bridge mirrors one Taza smart crossroad's displayed aspects onto it. Neither the bridge
  nor the ESP32 decides; QNX does not drive its pins.
- **Safety review: APPROVE WITH FIXES.** Main finding: a host city run catching up after a lag could make the
  model skip a yellow. Fixed with tests:
  - frozen or jumping city clock → flashing red, plus a display-sequence guard;
  - 2 s all-red re-sync;
  - `FAULT_ALL_RED` → flashing red;
  - firmware leaves the reds on if its program stops;
  - bounded input on the node;
  - loopback-only API.
- **Bench evidence:**
  - T1: 7/7 on the real board (watchdog 1.16 s).
  - T2: live mirror timings, with an API restart handled as flashing red → all red → re-sync.
- **Dashboard map:**
  - Street level: one signal head and a coloured stop line per incoming road.
  - City level: NS and EW heads per crossroad.
  - Lamps come from the displayed link states.

## 2026-12-10 — Phase 11: map polish, device hub and cameras (ADR-0014)
- **Map:** drawn at screen pixel density with rounded street corners, pavement edges and lane markings
  (illustrative, from lane counts); panning reuses the cached layer; new vehicle models; restyled dashboard.
- **Device hub:** every smart crossroad has a signal-device slot and a camera slot (not connected / simulated /
  real). Links: USB bridge (ESP32, verified), HTTP pull (`tazyn_tabletop.http_node`, verified on a PC with the
  console driver; Raspberry Pi GPIO driver not run on hardware), simulated devices with a "cut cable" demo.
- **Cameras:** counts-only observation contract; simulated cameras count vehicles near their crossroad; real
  camera nodes can push counts. Display only, not an optimizer input.
- **Footage demo:** a CC0 roundabout clip from Wikimedia Commons with in-browser motion detection (no trained
  model). Checked offline on the clip's frames: at 12.5 s, 8 boxes, all on moving cars; 2 slow or stopped cars
  missed. The live overlay in a real browser was not verified by screenshot (headless video does not advance).
- **Behind plan:** the city crossroads on the QNX target (E10) are still not run.

## 2026-12-11 — Phase 12: the five city crossroads on the QNX target (E10)
- **Front-ends:** `tazyn-controller --name tazyn_<slug>`, `tazyn-gateway --target`, `tazyn-ctl --name`; names
  limited to `tazyn_[a-z0-9_]+`. Core, transition table and wire protocol unchanged.
- **Tooling:** `python tools/tazyn.py qnx-city <ip> start|status|stop` (5 controller + gateway pairs, ports
  7301–7305) and `edge/qnx-tests/record_city_run.py` (evidence recorder with strict pass rules).
- **Result:** E10 PASS on the QNX 8.0 QEMU target: 11 min at 1×, all 5 crossroads `platform=qnx`, 0 monitor
  violations, 0 fallbacks; deadline misses 0–1 per controller in ~14 000 loop samples (virtualised).
- **Reported, not hidden:** the first attempt had a 14 s host stall (controllers fell back safely; display
  monitor flagged shortened greens); `status` during a run takes events from the monitor
  ([QNX_VALIDATION](../qnx/QNX_VALIDATION.md)).
- **Safety review:** APPROVE WITH FIXES, fixes applied; threat model T-01/T-06/T-16 updated.

## 2026-12-11 — Phase 13: failure cases on the QNX city (E11 a–c)
- **Bridge:** advice can be paused (the controllers' own watchdog falls back); a lost QNX link reconnects in the
  background and the display resumes only at the controller's next clearance; simulated ambulances request
  preemption (the controller decides); the controller's `RF` fault output is displayed as steady all red.
  Fail-safe cuts to red are counted separately from violations, never dropped.
- **Target side:** gateway idle timeout (15 s); `qnx-city status` is now non-draining (`STATS`); `link-cut` /
  `link-restore` block the gateway ports with pf for the demo. Dashboard: **Pause advice** and **Ambulance**.
- **Result:** E11 a–c PASS on the QNX 8.0 QEMU target, 0 new violations; (d) accident / closed street not done.
- **Found on the way (fixed):** a clock race in the QNX front-end latched `clock_regression` on one controller
  (fail-safe, all red); ambulance requests one step late on the simulation clock (caught by the display
  monitor); `pfctl -f` exit code on this image. Details in [QNX_VALIDATION](../qnx/QNX_VALIDATION.md).

## Next
See the continuation plan in [QUALITY_STATUS](QUALITY_STATUS.md#next-actions).
