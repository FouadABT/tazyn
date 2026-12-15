# QNX validation: evidence checklist and results

This file is the single record of what has actually run on QNX. Every row needs evidence
from a real QNX 8.0 target or a real SDP 8.0 build.

## December 15 · RN29 tabletop exercise

[Target tests, gateway status, USB evidence and findings](evidence/2026-12-15_tabletop/README.md)
cover a simulated ambulance, approved closure and reopening at 1×. The QNX 8.0 guest ran the existing
controller test executable with its golden fixture. The ESP32 mirrored RN29. The wider run recorded
three controller and seven display findings. Timing reliability remains open.

**Host results are never QNX evidence.** `tazyn-controller-host`, ctest on Windows or
Linux, pytest, the dashboard and benchmarks all run the portable build on a
general-purpose OS. They show that the logic is correct. They say nothing about QNX
compilation, QNX execution or real-time timing.

**The QNX preflight is not QNX evidence either.** `edge/qnx-tests/preflight/syntax_check.sh`
(CI job `qnx-preflight`) compiles the three QNX sources with host GCC `-fsyntax-only` against
hand-written stub headers. Result 2026-12-06 (Ubuntu 24.04 GCC in Docker): all three
`PREFLIGHT-OK`. That only shows the sources are valid C++ against our own stub declarations;
it is not a `qcc` build and fills no row below ([QNX_BUILD.md §0](QNX_BUILD.md#0-preflight-without-the-sdp-not-a-qnx-build)).

## December 14 timing follow-up

The [three trials and source hashes](evidence/2026-12-14_qnx-timing/README.md) cover the
[real-time city changes](../decisions/ADR-0020-realtime-city-polling.md). Two earlier trials failed
with 14 and five display violations respectively. In the last four-minute interval the
[city recorder](evidence/2026-12-14_qnx-timing/reserve-city.txt) saw zero violations and zero simulator
stalls. Both the [RN29 ambulance](evidence/2026-12-14_qnx-timing/reserve-ambulance.txt) and
[watchdog fallback](evidence/2026-12-14_qnx-timing/reserve-advice.txt) checks passed. Independent
guest counters still recorded 53 wake-up budget misses in 23,669 samples. The run makes no hard
real-time guarantee.

## December 14 live 3D city run

The [session record and commands](evidence/2026-12-14_qnx-city/README.md) cover an incremental SDP 8.0 build,
[39 passing native tests](evidence/2026-12-14_qnx-city/on_target.log) and [five QNX 8.0.0 controller and gateway
pairs](evidence/2026-12-14_qnx-city/city-start.log) running under QEMU/KVM. SUMO, the optimizer and the 3D view
ran on the host. The lab ran on simulated traffic only.

**Mixed result.** The first session [aborted after a 6.7 s delay](evidence/2026-12-14_qnx-city/aborted-state.json).
On the next session, the short fixed-time observation and [advice drill](evidence/2026-12-14_qnx-city/advice-2_summary.txt)
passed. The [first ambulance drill](evidence/2026-12-14_qnx-city/ambulance-2_summary.txt) failed on four
display violations. A repeat exposed stale-trip selection in the recorder. After fixing the recorder,
the [new trip](evidence/2026-12-14_qnx-city/ambulance-2c_summary.txt) passed with no new violations.
The [single-junction panel test](evidence/2026-12-14_qnx-city/rn29-switch.csv) then showed RN29 switching to
fallback and back while the other four stayed adaptive. The [cumulative counters](evidence/2026-12-14_qnx-city/terrain-handoff.json)
include two controller and 13 display violations at 08:18:45 simulation time. Native wake-up budget misses also occurred.
This session provides no clean sustained timing result or certification. Historical E10 and E11 rows below
refer to their original runs.

## December 13 regression run

On 2026-12-13 the working tree built with QNX SDP 8.0 on Ubuntu 24.04 in WSL2
(Linux x86_64, QCC 12.2.0 `gcc_ntox86_64`, CMake 3.28.3, Python 3.12.3, Node 22.23.5).
The guest was QNX 8.0.0 x86_64 on QEMU/KVM. The commands were
`python3 tools/tazyn.py qnx-build` and `TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-deploy "$IP"`.

| Check | Observation | Evidence |
|---|---|---|
| Cross-build | 17/17 steps. The compiler still reports the deprecated language option and eight test-only array-bounds warnings. | [Build excerpts, file output and host SHA-256 values](evidence/2026-12-13_qnx-check/build_and_hashes.txt) |
| Target execution | 39 tests, zero failed checks, including the shared IPC request bounds test and v1 golden session. FIFO priority 30 at 50 ms. The controller rejected expired and out-of-bounds recommendations, remained in fixed-time mode and shut down cleanly. | [Complete target transcript](evidence/2026-12-13_qnx-check/on_target.log) |
| Wake-up timing | After the 60 s wait, 1,254 samples with zero misses of the 25 ms wake-up budget. Shutdown counters include five later samples. The budget excludes mutex wait and tick execution. | Same transcript, `STATS` before shutdown |

The UTC start time comes from the deployment host because this guest returned an empty
`date -u` field. The saved build excerpt omits compiler traces and source excerpts and redacts
host paths. The target transcript drops trailing whitespace. The target used an isolated
`tazyn_check_<pid>` service. The check measures the controller and CLI on a virtual target.
It provides no hardware timing guarantee or certification.

**Review of the IPC bounds change.** A second reviewer checked the shared request layout,
the guard before copying, both callers and the regression test. The request reserves a NUL
after the 512-byte payload and rejects oversized input before the parser can normalize it.
The test covers zero length, exactly 512 bytes, overlong input and preservation of the prior
request after rejection. Signal decisions and wire v1 remain unchanged.

### City rehearsal on the December 13 build

The lab already had a five-controller session. Each rehearsal used five additional
controllers and gateways in the check directory, separate IPC names and distinct lab
ports. The earlier session stayed in place. SUMO 1.29.0 and the API ran on the Ubuntu
host, using simulated Taza demand. The local orchestration used the same binaries as
the single-controller check and separate snapshots of the host working tree.
The route geometry and street names derive from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
under the ODbL. See the [city data provenance](../../simulations/cities/README.md).

**First attempt.** The [ambulance test failed](evidence/2026-12-13_qnx-check/attempt1_ambulance_summary.txt).
The controller accepted an east-west request, but the host simulation stopped at
the clearance step with a missing Python import in an intermediate version of
`emergency.py`. The [error and guest counters](evidence/2026-12-13_qnx-check/attempt1_target_status.txt)
show the host exception and 12–18 wake-up misses per controller. The recorder now
rejects an errored or stopped run and missing junctions, even when the last known
monitor counters remain unchanged. A later launch timed out before the API was
ready. The retry used a longer startup window.

**Retry on the updated city code.** On this guest the five preview IPC names were
`tazyn_preview_12986_7411` through `tazyn_preview_12986_7415`, one per gateway,
using ports 7411–7415 in the normal [city order](../../edge/qnx-tests/deploy_city.sh).
The API listened on host loopback port 18002. Use the [standard lab procedure](QNX_QEMU.md#9-the-taza-city-on-the-qnx-target)
on a dedicated guest to reproduce the tests with the default names and ports. The preview
used a snapshot of the working tree during development. Repeat on the release revision.

| Recorded exercise | What the logs show |
|---|---|
| [30-second baseline](evidence/2026-12-13_qnx-check/preview_summary.txt) | All five controllers adaptive at ×1 in 30 samples, no lost samples or recorded monitor violations. This is a short rehearsal. The longer E10 run below is separate. |
| [Pause and restore advice](evidence/2026-12-13_qnx-check/advice_summary.txt) | All five in FALLBACK after 5.5 s and ADAPTIVE after 2.0 s. These are polling observations measured from the host requests. |
| [Simulated ambulance](evidence/2026-12-13_qnx-check/ambulance_summary.txt) | RN29 / Anoual accepted east-west preemption and the clear request. The recorder observed arrival after 75.6 s. The host reported one 0.78 s pacing stall. There were zero new monitor violations or displayed conflicting pairs in the recorded case. No trip-time saving can be inferred from this single run. |
| [Incident trail](evidence/2026-12-13_qnx-check/junction_events.jsonl) | Selected API history events for the ambulance and RN29 / Anoual signal changes. Request `03dd27a17b88-ambulance-1-v1-1` can be traced to crossing, accepted cancellation and arrival. The output preserves the original event fields and ordering. |

The target [before](evidence/2026-12-13_qnx-check/before.log) and [after](evidence/2026-12-13_qnx-check/after.log)
snapshots show **87 wake-ups over the 25 ms budget in 26,982 additional samples**.
The counts increased from 1 / 482 to 88 / 27,464 on the shared virtual guest.
Worst recorded wake-up lateness reached 113,493 µs. Each gateway log also shows
an idle disconnect and reconnection. Functional checks passed despite the timing misses.
The isolated API had no host controller executable. Its single-junction health probe
reported degraded at startup. The city then used five explicitly configured QNX connections.
The [preview shutdown](evidence/2026-12-13_qnx-check/stop.log) ended all five test services.
The network-cut case was not repeated on this shared guest.

The WSL host used the following recorder commands from the repository root. The
evidence names link to the corresponding summaries above. The raw measurements stay
in the local rehearsal folder.

```bash
API=http://127.0.0.1:18002
OUT="artifacts/evidence/rehearsal-$(date -u +%Y%m%dT%H%M%SZ)"
python3 edge/qnx-tests/record_city_run.py --minutes 0.5 --api "$API" --out "$OUT/preview"
python3 edge/qnx-tests/record_fault_demo.py --case advice --api "$API" --out "$OUT/advice"
python3 edge/qnx-tests/record_fault_demo.py --case ambulance --junction junction:rn29-anoual --api "$API" --out "$OUT/ambulance"
```

## Results

Historical runs through 2026-12-12. Target: QNX SDP 8.0 **QEMU quick-start image** (`com.qnx.qnx800.quickstart.qemu`,
labelled *Experimental (8.0 Build 50)* by QNX) under QEMU 10.1.2 + KVM, inside WSL2 Ubuntu 24.04 on Windows 11
([audit §8](../development/ENVIRONMENT_AUDIT.md#8-update-2026-12-06--linux-lab-host-in-wsl2)). All rows E1–E11 have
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
| E11 | Failure cases on the city run, each from one command: (a) optimizer advice paused, (b) network link to the target cut and restored, (c) ambulance preemption | City as for E10 (ADAPTIVE), then `edge/qnx-tests/record_fault_demo.py --case advice \| link \| ambulance`; the link case blocks TCP 7301–7305 on the target with pf (`qnx-city <ip> link-cut`) and restores it | **PASS** 2026-12-12 on the final build (clock fix and safety-review fixes; run 1 on 2026-12-11 also passed). **(a)** advice paused → all 5 controllers in FALLBACK by their own watchdog after 5.0 s (`comm_timeout_ms`); advice back → ADAPTIVE after 2.0 s. **(b)** ports blocked 30 s → all 5 reported lost after 3.0 s and displayed all red for the whole cut; reopened → all 5 reconnected and re-synchronised at the controller's next clearance after 5.5 s, then ADAPTIVE. Each controller fell back once on its own during the cut; on-target `STATS` across the cut: ~835 more loop samples each, **0 deadline misses**. All 5 were showing a green at the cut: 2 recorded *fail-safe cuts* each (green ended by the all-red display, no yellow; reported, not hidden). One pacing stall of 2.3 s while the 5 reply timeouts (0.5 s each) ran. **(c)** ambulance sent to RN29 / Anoual from the west: the controller ACCEPTED, reported `preempt=EW`, request cleared once it was past, ambulance arrived after 75 s. All cases: **0 new controller-rule or display violations, 0 displayed conflicting pairs**; outside the link case also 0 fail-safe cuts and 0 link losses. **Soak** of 30 min after the cases: PASS, no fault (see the findings below). Not covered: (d) accident / closed street. *Virtualised target, not certification* | [advice](evidence/2026-12-11_qnx-e11/E11a_advice_summary.txt), [link](evidence/2026-12-11_qnx-e11/E11b_link_summary.txt), [ambulance](evidence/2026-12-11_qnx-e11/E11c_ambulance_summary.txt), samples (`*_samples.jsonl`) and run 1 (`run1_*`) in the same folder |

**Findings from the failure cases (2026-12-11):**
- **Soak on the final build (2026-12-12), backing the clock fix.** Right after the three cases, a 30-minute
  recording of the same run (`record_city_run.py --minutes 30`): `RESULT e10=PASS`, 1800 samples, all 5
  crossroads ADAPTIVE throughout, **no fault**, 0 violations on both monitors (~8000 checks each), 722–727
  recommendations accepted and 0 rejected per crossroad. Between the two on-target `STATS` snapshots,
  **3 of 179,693 wake-ups exceeded 25 ms** (1, 1, 0, 0, 1 in file order).
  Cumulative worst wake-up lateness per controller ranged from 11.9 to 51.9 ms
  (virtualised). [summary](evidence/2026-12-11_qnx-e11/soak30_summary.txt),
  [STATS before](evidence/2026-12-11_qnx-e11/soak_stats_before.txt),
  [after](evidence/2026-12-11_qnx-e11/soak_stats_after.txt)
- **Safety review of E11: APPROVE WITH FIXES**, findings 1–11 fixed: `RF` treated as fault only in the fault
  state; outside the link case the recorder also fails on any fail-safe cut or link loss; the gateway ignores
  `SIGPIPE`; the reconnect thread is restarted while a crossroad is lost; each fail-safe cut names its cause;
  dropped or truncated audit events are explicit `INV-7` violations; `link-cut` refuses when pf has rules and each
  automatic restore only ends its own cut; the command queue is bounded (HTTP 429); the ambulance light does not
  flash with reduced motion; failure modes FM-28, FM-36, FM-37, FM-84–87 documented. Not tested: the gateway's
  `SIGPIPE` path (no test where a client abandons a request).
- **Clock race in the QNX front-end (fixed).** In the first E11 setup run one of the 5 controllers latched
  `fault=clock_regression` about 75 s after start and stayed in its fail-safe state (flashing red, all red
  displayed). Cause: the control thread read the clock *before* taking the mutex; a command evaluated on another
  CPU in between moved the controller to a later time, so the next tick went backwards. E10 (11 min) did not hit
  it. Fix in `qnx/controller_qnx.cpp`: the tick time is read inside the lock (the wake-up lateness statistic still
  uses the wake-up time). E11 ran on the fixed build. [finding](evidence/2026-12-11_qnx-e11/finding_clock_regression.txt)
- **The fault output was counted as display violations (fixed).** The controller's latched fault aspect is `RF`
  (flashing red) on both groups; the bridge treated it as unknown and logged a violation at every step (214).
  SUMO cannot flash, so `RF/RF` is now displayed as steady red on both groups (same meaning: stop) and a green it
  cuts short is a recorded fail-safe cut; `RF` with anything else is still rejected.
- **Ambulance requests were one step late on the simulation clock (fixed, host tests).** A command sent between
  two TICKs is evaluated at the last tick's time, an instant already displayed; the end of a green for the
  ambulance was then shown one step late and its yellow one step short. The display monitor caught it in the
  end-to-end test. The bridge now queues emergency requests, sends them right after the step's TICK/QUERY and
  reads the state again before displaying.
- **First link-cut attempt did not cut** (kept): `pfctl -f` exits 1 on this image (no `/etc/pf.os`) although it
  loaded the rules; the script stopped, nothing was blocked, the run was unaffected. Now `pfctl -o none -R -f`
  and a check that both rules are loaded. [attempt 1](evidence/2026-12-11_qnx-e11/attempt1_pfctl_E11b_link_summary.txt)
- `qnx-city <ip> status` now sends only `STATS` (it never takes the controller's events, so it is safe during a
  monitored run); `status-full` adds `QUERY` and must only be used before or after a run.
- The gateway drops a client that sends nothing for 15 s; without this, a connection cut by the network was never
  closed and the gateway (one client at a time) would not accept the reconnection.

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

Requirements: Linux host with SDP sourced, QEMU target booted, SSH/SCP as `qnxuser`
([QNX_QEMU.md](QNX_QEMU.md)).

```bash
set -o pipefail
mkdir -p build
python3 tools/tazyn.py qnx-build 2>&1 | tee build/qnx-build.log
# Set IP from the verified isolated QEMU guest lease (see QNX_QEMU.md).
TAZYN_QNX_USER=qnxuser python3 tools/tazyn.py qnx-deploy "$IP"
# equivalent: sh edge/qnx-tests/deploy_and_test.sh "$IP" build/qnx-x86_64   (run from repo root)
```

`deploy_and_test.sh`:

1. Stops with `BLOCKED` (exit 3) if any of `tazyn-controller`, `tazyn-gateway`,
   `tazyn-ctl` or `tazyn_controller_tests` is missing from the build directory.
2. Writes host info, controller binary details and the four binary hashes to `host.txt`.
3. Copies the binaries, `demo_intersection.conf`, `golden_session.txt` and
   `on_target.sh` to a private `/tmp/tazyn-check-<timestamp>-<pid>` on the target (user `qnxuser`, override with
   `TAZYN_QNX_USER`).
4. Runs `on_target.sh` over SSH and saves everything it prints in `on_target.log`.
   The command fails on any nonzero SSH exit or a missing final `RESULT overall=PASS`.

`on_target.sh` steps (exit non-zero on failure, last line `RESULT overall=PASS|FAIL`):

| Step | What it does |
|---|---|
| identity | `uname -a`, UTC date, `pidin info` |
| 1 | `tazyn_controller_tests` with `TAZYN_GOLDEN` set → `RESULT unit_tests=...` |
| 2 | Starts `tazyn-controller --period-ms 50 --priority 30` in the background, prints `controller.log` and `pidin -p <pid>` |
| 3 | `tazyn-ctl "QUERY v=1"` and two invalid `REC` lines (expected to be rejected; see the script comments) |
| 4 | Waits 60 s, then checks that `STATS v=1` has QNX samples and a miss count |
| 5 | Checks `QUERY v=1` for `FIXED_TIME`, no fault, zero accepted and two rejected recommendations |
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
