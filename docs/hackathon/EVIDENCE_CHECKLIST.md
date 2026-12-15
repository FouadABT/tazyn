# Evidence checklist

What to capture to back up the claim "TAZYN runs on QNX 8.0". This list is for the
hackathon submission and the demo video. The technical record of results is
[../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md).

**Never fabricate, edit or "clean up" measured values.** Never present host results
(Windows/Linux `tazyn-controller-host`, ctest, pytest, benchmarks) as QNX evidence.
If something has not run, say `NOT RUN` or `BLOCKED`.

**Status on December 13.** The [QNX record](../qnx/QNX_VALIDATION.md) contains
the QNX 8.0 build, target identity, FIFO scheduling, IPC, single-controller dashboard,
five-controller city and fault demonstrations. The [latest target run](../qnx/evidence/2026-12-13_qnx-check/on_target.log)
has 39 passing tests. The host-only syntax preflight provides no target evidence.
Record fresh footage of the release before submission.

## What to capture

| # | Evidence | Source | Must show |
|---|---|---|---|
| V1 | QNX build log | `python tools/tazyn.py qnx-build 2>&1 \| tee ...` | Toolchain file in use, `qcc`/`q++` invocations, all four targets linked, no errors |
| V2 | Binary type | `host.txt` from `deploy_and_test.sh` (`file build/qnx-x86_64/tazyn-controller`) | x86-64 ELF for QNX (not a Windows/Linux host binary) |
| V3 | Target identity | `on_target.log` ("target identity") | `uname -a` reporting QNX, `x86_64`; date; `pidin info` |
| V4 | On-target test output | `on_target.log` step 1 | Each `[ OK ] suite.name` line and `RESULT unit_tests=PASS` |
| V5 | Real-time scheduling | `controller.log` (printed in step 2 and 6) | `HELLO v=1 impl=tazyn-controller platform=qnx sysname=<uname sysname> ...` and `INFO control_thread policy=SCHED_FIFO priority=30 period_ms=50`, with **no** `WARN pthread_setschedparam` |
| V6 | Native IPC round trip | `on_target.log` step 3 | `STATE v=1 ...` reply and `INFO ipc_round_trip_us=<n>`; the two invalid `REC` lines rejected |
| V7 | Timing stats (≥ 60 s) | `on_target.log` step 4 + shutdown line | Full `STATS v=1 available=true platform=qnx period_us=50000 budget_us=25000 samples=... misses=... late_min_us=... late_max_us=... late_mean_us=... hist=...` line, unedited |
| V8 | Overall result | `on_target.log` last line | `RESULT overall=PASS` (or `FAIL`: report it as is) |
| V9 | Gateway from host | Terminal transcript of `nc <guest-ip> 7300` | `HELLO v=1 impl=tazyn-gateway platform=qnx clock=realtime transport=tcp`, a `QUERY v=1` → `STATE` exchange |
| V10 | Screen recording | Capture the QEMU console and dashboard side by side | Show the guest identity, `SCHED_FIFO`, the dashboard source for the actual session, simulated traffic label and clock. Follow the procedure below. |

## Choosing the recording source

- For a single junction set `TAZYN_QNX_GATEWAY=<guest-ip>:7300` and capture
  `/api/health` during the live session. This is the [E9 path](../qnx/QNX_VALIDATION.md).
- For the Taza city set `TAZYN_CITY_QNX` to the five printed mappings.
  Capture [the QEMU start log and STATS](../qnx/QNX_QEMU.md#9-the-taza-city-on-the-qnx-target)
  and `/api/city/state?lite=true` showing all five sources, the simulation clock,
  realtime mode, ×1 and both monitors. The single-session health flag does not
  describe the city session. A platform string in a gateway greeting alone cannot
  prove where the controller executes.
- Follow the [four-role recording plan](DEMO_VIDEO_PLAN.md). Keep the request,
  junction, mode, outcome and staff view visible across each handoff. For the
  planner, save both simulation inputs and outputs, the backend used and evidence
  that the chosen offline method worked without cloud access.
- Preserve the revision, binary hashes, unedited recordings, log timestamps and
  notes of any stalls, lost links or fail-safe cuts for each take.

## Naming and storage

- `deploy_and_test.sh` writes to `artifacts/evidence/qnx-<UTC yyyymmddThhmmssZ>/`
  (`host.txt`, `on_target.log`). Keep that folder as is.
- Put manual captures in the same run folder with plain names:
  - `build.log` (V1)
  - `gateway-nc.txt` (V9)
  - `screen-<what>.png` / `recording-<what>.mp4` (V10)
- One folder per run. Never merge logs from different runs into one file.
- `artifacts/` is git-ignored. Large video files stay out of git; upload them to the
  video host and link them.
- Reviewed, redacted text logs that should be kept go to `docs/qnx/evidence/<date>/`.
  That folder is an explicit exception in `.gitignore`.

## Redaction before publishing

Before any evidence leaves your machine (commit, Devpost, video):

- [ ] No myQNX credentials, license keys, license file paths or serials (including in
      `qcc` error output or QSC screenshots).
- [ ] No passwords or SSH keys. If the image uses `root`/`root`, do not show it being typed.
- [ ] No personal email, home directory names or hostnames you do not want public. Replace
      them with `<redacted>` and say that you did.
- [ ] Private IP addresses are fine to show for a local QEMU bridge. Remove anything else.
- [ ] Measured values, timestamps and `RESULT` lines are **never** redacted or changed.
- [ ] Desktop notifications, browser tabs and other windows are hidden in recordings.

## After capture

1. Review every file completely.
2. Update the results table in [../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) with
   status and file path.
3. Copy only reviewed, redacted text logs to `docs/qnx/evidence/<date>/` and commit them
   only with maintainer approval. Do not commit anything from `artifacts/`.
4. Update [SUBMISSION_CHECKLIST.md](SUBMISSION_CHECKLIST.md) rows 5, 6 and 14.
