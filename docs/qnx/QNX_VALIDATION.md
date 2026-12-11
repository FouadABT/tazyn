# QNX validation: evidence checklist and results

This file is the single record of what has actually run on QNX. Every row needs evidence
from a real QNX 8.0 target or a real SDP 8.0 build.

**Host results are never QNX evidence.** `tazyn-controller-host`, ctest on Windows or
Linux, pytest, the dashboard and benchmarks all run the portable build on a
general-purpose OS. They show that the logic is correct. They say nothing about QNX
compilation, QNX execution or real-time timing.

**The QNX preflight is not QNX evidence either.** `edge/qnx-tests/preflight/syntax_check.sh`
(CI job `qnx-preflight`) compiles the three QNX sources with host GCC `-fsyntax-only` against
hand-written stub headers. Result 2026-12-06 (Ubuntu 24.04 GCC in Docker): all three
`PREFLIGHT-OK`. That only shows the sources are valid C++ against our own stub declarations;
it is not a `qcc` build and fills no row below ([QNX_BUILD.md §0](QNX_BUILD.md#0-preflight-without-the-sdp-not-a-qnx-build)).

## Results

Last updated: 2026-12-11. Target: QNX SDP 8.0 **QEMU quick-start image** (`com.qnx.qnx800.quickstart.qemu`,
labelled *Experimental (8.0 Build 50)* by QNX) under QEMU 10.1.2 + KVM, inside WSL2 Ubuntu 24.04 on Windows 11
([audit §8](../development/ENVIRONMENT_AUDIT.md#8-update-2026-12-06--linux-lab-host-in-wsl2)). All rows E1–E10 have
evidence. This is a **virtual lab target**: it demonstrates QNX compilation, execution, scheduling and IPC, not
real-time performance on production hardware, and passing tests are not certification.

| # | Evidence | How it is produced | Status | Evidence file |
|---|---|---|---|---|
| E1 | QNX build log (configure + build, no errors) | `python tools/tazyn.py qnx-build` ([QNX_BUILD.md](QNX_BUILD.md)) | **PASS** 2026-12-06 — qcc 12.2.0, 17/17 steps, `-Werror`; 8 test-only false-positive warnings ([QNX_BUILD §4](QNX_BUILD.md#4-first-build-checklist)) | [E1_qnx_build.log](evidence/2026-12-06_qnx-build/E1_qnx_build.log) |
| E2 | `file` output of `tazyn-controller` (x86-64 ELF) | `file` + `ntox86_64-readelf` on the build output | **PASS** 2026-12-06 — x86-64 PIE, interpreter `/usr/lib/ldqnx-64.so.2`, sha256 recorded | [E2_file.txt](evidence/2026-12-06_qnx-build/E2_file.txt) |
| E3 | `uname -a` on target (QNX, x86_64) | `on_target.sh` "target identity" | **PASS** — `QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64` | [run1](evidence/2026-12-06_qnx-target/E3-E7_on_target_run1.log), [run2](evidence/2026-12-06_qnx-target/E3-E7_on_target_run2.log) |
| E4 | Unit/property tests on target | `on_target.sh` step 1 → `RESULT unit_tests=PASS` | **PASS** — 38 tests, 0 failed checks (incl. golden session), both runs | same |
| E5 | `SCHED_FIFO` confirmed | `controller.log` line `INFO control_thread policy=SCHED_FIFO priority=30 period_ms=50` and **no** `WARN pthread_setschedparam` | **PASS** — line present, no WARN; `pidin` shows thread at `30f`; as **non-root** `qnxuser` | same |
| E6 | Native IPC round trip | `tazyn-ctl` prints `INFO ipc_round_trip_us=<n>` (step 3) | **PASS** — 55–319 µs (run1), 56–184 µs (run2) | same |
| E7 | Timing stats after 60 s | `STATS v=1 ...` from step 4: `samples`, `misses`, `late_max_us`, `hist` | **PASS** — 1244 samples, **0 misses** (25 ms budget); lateness mean/max 783 µs / 3.59 ms (run1), 1256 µs / 5.44 ms (run2). *Virtualised* (QEMU/KVM in WSL2 on Hyper-V): not a hardware real-time figure | same |
| E8 | Gateway reachable from host | `nc <guest-ip> 7300` transcript ([QNX_QEMU.md §7](QNX_QEMU.md#7-verify-host-to-guest-tcp-gateway)) | **PASS** — HELLO/STATE over TCP; `" QUIT v=1"` (leading-space bypass attempt) ends only the TCP session, controller keeps running; malformed line → `ERR code=PARSE` | [E8](evidence/2026-12-06_qnx-target/E8_gateway_tcp.txt) |
| E9 | Live demo run against the QNX controller | API started with `TAZYN_QNX_GATEWAY=<guest-ip>:7300`; screen recording plus `/api/health`; see note below | **PASS** (screenshots; video not yet recorded) — `qnx_controller_connected: true`, banner "QNX 8.0 target controller (lab)", clock realtime, ADAPTIVE; 360 s run: 113 recommendations accepted, 0 fallbacks, monitor 709 checks / 0 violations | [JSON](evidence/2026-12-06_qnx-target/E9_api_health_and_state.json), [overview](evidence/2026-12-06_qnx-target/E9_dashboard_overview.png), [safety](evidence/2026-12-06_qnx-target/E9_dashboard_safety.png) |
| E10 | The 5 Taza smart crossroads decided by 5 controllers on the target | `qnx-city <ip> start`, API with `TAZYN_CITY_QNX`, run at ×1, `edge/qnx-tests/record_city_run.py --minutes 11` ([QNX_QEMU §9](QNX_QEMU.md#9-the-taza-city-on-the-qnx-target)) | **PASS** 2026-12-11 — 5 `tazyn-controller` processes, each with its own `name_attach` name and a `SCHED_FIFO` 30 control thread (`pidin`: `30f`), 5 gateways on 7301–7305, as non-root `qnxuser`. 11 min, 660 samples: every crossroad `platform=qnx`, 0 lost, 2717 controller checks and 2717 display checks each, **0 violations**, 221–223 recommendations accepted, 0 rejected, 0 fallbacks. On-target `STATS` after the run: ~14 000 loop samples per controller, deadline misses 0, 1, 0, 0, 0 (25 ms budget), worst wake-up lateness 7.8–31.5 ms. *Virtualised* (QEMU/KVM in WSL2): not a hardware real-time figure, not certification | [start log](evidence/2026-12-11_qnx-city/E10_city_start_on_target.log), [summary](evidence/2026-12-11_qnx-city/E10_summary.txt), [samples](evidence/2026-12-11_qnx-city/E10_samples.jsonl), [STATS after](evidence/2026-12-11_qnx-city/E10_target_status_after.txt), [screenshot](evidence/2026-12-11_qnx-city/E10_dashboard_city.png) |

**Findings from the city run on the target (2026-12-11):**
- **First attempt, not clean (kept as evidence).** A screenshot tool made the API build the city map for the
  first time during the run; the API and the VM stalled for about 14 s (laptop under load). The controllers
  stopped receiving advice, went to FALLBACK and kept their safe plan (1–2 fallbacks each); their own `STATS`
  show 65–74 missed deadlines and wake-ups up to 2.3 s late in that period, so on this laptop the virtual
  target does stall when the host is starved. The display monitor reported 3 "displayed green too short"
  per crossroad (the frozen display missed part of a green); the controller-rule monitors reported 0.
  [samples](evidence/2026-12-11_qnx-city/attempt1_host_stall_samples.jsonl),
  [target counters](evidence/2026-12-11_qnx-city/attempt1_host_stall_target_status.txt).
- **`qnx-city status` during a run disturbs the monitor.** A controller hands its event backlog to whichever
  client asks next. The `status` query taken 5 s **after** the recording ended landed 21 ms after a
  green→yellow change on one crossroad and took that event; the bridge's monitor then reported
  "trace consistency" and "INV-2 yellow interval 10500 ms" for that crossroad (visible in the screenshot,
  taken later still). The controller's own counters show no late loop (0 misses, 7.8 ms worst lateness) and
  the display monitor saw a legal sequence. Use `status` only before or after a monitored run. Open item: a
  query that does not drain events (a wire-protocol change).
- Safety review of the `--name` / `--target` flags and scripts: APPROVE WITH FIXES, all fixes applied
  (exact `policy=SCHED_FIFO` check, gateway start verified, pid checked before kill, stop verified, failures
  propagate, strict numeric arguments, IPv4-only target). Not done: a host test for the name check (QNX-only
  header) and on-target negative tests for the gateway.

**Findings from the first on-target runs (2026-12-06):**
- The first live session attached to a controller that was already running; the Python monitor assumed a fresh
  start and raised a false "trace consistency" violation. Fixed: the monitor now syncs from the first `STATE`,
  never assumes a state, and reports `deterministic_startup` as **NOT OBSERVED** when `START` was not seen
  (tests in `tests/fault-injection`, independent review OK).
- `tazyn-ctl` output interleaved with its stderr `INFO` lines over ssh (run1 log); fixed with `fflush` (run2 clean).
- Root SSH login with `root`/`root` is **refused** on this image; `qnxuser`/`qnxuser` works and is in `sudo`.
  The controller needs no root for E5 (priority 30) or `name_attach`.

Status values: `NOT RUN`, `BLOCKED (<reason>)`, `PASS`, `FAIL`. Use `PASS` or `FAIL` only
with a linked evidence file.

Note on E9: by default the API starts the **host** controller
(`services/city-api/src/tazyn_api/live.py` → `open_host_controller`). When the environment
variable `TAZYN_QNX_GATEWAY=host:port` is set, the live session instead connects to
`tazyn-gateway` (`tazyn_orchestrator.runner.open_qnx_gateway` → `tazyn_wire.TcpTransport`), runs
at speed 1 because the controller clock is realtime, and `/api/health` reports
`qnx_controller_connected: true` while the connected controller declares `platform=qnx`. The
dashboard banner then reads "QNX 8.0 target controller (lab)". Verified on the QEMU target on
2026-12-06 (E9). The provenance names the gateway (`controller_impl=tazyn-gateway`), because the
`HELLO` line comes from the gateway. For the demo, start the controller fresh right before the
session so the session observes `START` (otherwise `deterministic_startup` reads NOT OBSERVED).

## How to run the on-target checks

Requirements: Linux host with SDP sourced, QEMU target booted, SSH/SCP as root
([QNX_QEMU.md](QNX_QEMU.md)).

```bash
python tools/tazyn.py qnx-build 2>&1 | tee build/qnx-build.log
IP=$(mkqnximage --getip)
python tools/tazyn.py qnx-deploy "$IP"
# equivalent: sh edge/qnx-tests/deploy_and_test.sh "$IP" build/qnx-x86_64   (run from repo root)
```

`deploy_and_test.sh`:

1. Stops with `BLOCKED` (exit 3) if any of `tazyn-controller`, `tazyn-gateway`,
   `tazyn-ctl` or `tazyn_controller_tests` is missing from the build directory.
2. Writes host info (`date -u`, `uname -a`, `file tazyn-controller`) to `host.txt`.
3. Copies the binaries, `demo_intersection.conf`, `golden_session.txt` and
   `on_target.sh` to `/tmp/tazyn` on the target (user `root`, override with
   `TAZYN_QNX_USER`).
4. Runs `on_target.sh` over SSH and saves everything it prints in `on_target.log`.

`on_target.sh` steps (exit non-zero on failure, last line `RESULT overall=PASS|FAIL`):

| Step | What it does |
|---|---|
| identity | `uname -a`, UTC date, `pidin info` |
| 1 | `tazyn_controller_tests` with `TAZYN_GOLDEN` set → `RESULT unit_tests=...` |
| 2 | Starts `tazyn-controller --period-ms 50 --priority 30` in the background, prints `controller.log` and `pidin -p <pid>` |
| 3 | `tazyn-ctl "QUERY v=1"` and two invalid `REC` lines (expected to be rejected; see the script comments) |
| 4 | Waits 60 s, then `STATS v=1` and `QUERY v=1` |
| 5 | Without optimizer input the mode must be `FIXED_TIME` → `RESULT fixed_time_without_input=...` |
| 6 | `QUIT v=1`, prints `controller.log` (with the shutdown `STATS` line) |

E8 (gateway from host) is not covered by the script. Run it by hand
([QNX_QEMU.md §7](QNX_QEMU.md#7-verify-host-to-guest-tcp-gateway)).

## Where evidence goes

- The script writes to `artifacts/evidence/qnx-<UTC timestamp>/` (`host.txt`,
  `on_target.log`).
- `artifacts/` is in `.gitignore`, so raw logs are never committed from there.
- **Commit only reviewed logs.** Read the whole file, remove credentials, license
  details, private IPs you do not want public and usernames, then copy the logs worth
  keeping to `docs/qnx/evidence/<date>/` (an explicit exception in `.gitignore`;
  `deploy_and_test.sh` prints the same instruction). Then update the table above with the
  status and a link to that file.
- Never edit measured values. If a run is bad, run it again and keep both logs.

Full capture list for the hackathon: [../hackathon/EVIDENCE_CHECKLIST.md](../hackathon/EVIDENCE_CHECKLIST.md).
