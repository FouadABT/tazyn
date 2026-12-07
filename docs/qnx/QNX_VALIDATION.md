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

Last updated: 2026-12-06. Blocker for every row: **QNX SDP 8.0 not installed; no QNX
target available** (dev machine is Windows 11, no Ubuntu host, no QEMU).

| # | Evidence | How it is produced | Status | Evidence file |
|---|---|---|---|---|
| E1 | QNX build log (configure + build, no errors) | `python tools/tazyn.py qnx-build` ([QNX_BUILD.md](QNX_BUILD.md)) | BLOCKED (no SDK) | — |
| E2 | `file` output of `tazyn-controller` (x86-64 ELF) | `deploy_and_test.sh` → `host.txt` | BLOCKED | — |
| E3 | `uname -a` on target (QNX, x86_64) | `on_target.sh` "target identity" | BLOCKED (no target) | — |
| E4 | Unit/property tests on target | `on_target.sh` step 1 → `RESULT unit_tests=PASS` | BLOCKED | — |
| E5 | `SCHED_FIFO` confirmed | `controller.log` line `INFO control_thread policy=SCHED_FIFO priority=30 period_ms=50` and **no** `WARN pthread_setschedparam` | BLOCKED | — |
| E6 | Native IPC round trip | `tazyn-ctl` prints `INFO ipc_round_trip_us=<n>` (step 3) | BLOCKED | — |
| E7 | Timing stats after 60 s | `STATS v=1 ...` from step 4: `samples`, `misses`, `late_max_us`, `hist` | BLOCKED | — |
| E8 | Gateway reachable from host | `nc <guest-ip> 7300` transcript ([QNX_QEMU.md §7](QNX_QEMU.md#7-verify-host-to-guest-tcp-gateway)) | BLOCKED | — |
| E9 | Live demo run against the QNX controller | API started with `TAZYN_QNX_GATEWAY=<guest-ip>:7300`; screen recording plus `/api/health`; see note below | BLOCKED (no target) | — |

Status values: `NOT RUN`, `BLOCKED (<reason>)`, `PASS`, `FAIL`. Use `PASS` or `FAIL` only
with a linked evidence file.

Note on E9: by default the API starts the **host** controller
(`services/city-api/src/tazyn_api/live.py` → `open_host_controller`). When the environment
variable `TAZYN_QNX_GATEWAY=host:port` is set, the live session instead connects to
`tazyn-gateway` (`tazyn_orchestrator.runner.open_qnx_gateway` → `tazyn_wire.TcpTransport`), runs
at speed 1 because the controller clock is realtime, and `/api/health` reports
`qnx_controller_connected: true` while the connected controller declares `platform=qnx`. The
dashboard banner then reads "QNX 8.0 target controller (lab)". This path is **not yet verified
against a real QNX target**; the provenance names the gateway (`controller_impl=tazyn-gateway`),
because the `HELLO` line comes from the gateway.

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
