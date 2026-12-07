# qnx-tests — on-target verification

- `deploy_and_test.sh <target-ip>` — copies QNX binaries to a QNX 8.0 target and runs `on_target.sh`, collecting
  evidence into `artifacts/evidence/qnx-<UTC>/` (git-ignored; copy reviewed logs into `docs/qnx/evidence/`).
- `on_target.sh` — runs ON the target: unit tests, controller start (SCHED_FIFO), native IPC round trips via
  `tazyn-ctl`, 60 s timing statistics, shutdown.
- `preflight/syntax_check.sh` — compiles the QNX sources with a host compiler against hand-written API stubs.
  Catches C++ errors early. **Not a QNX build and not QNX evidence.**

Status: not yet executed on a QNX target (QNX SDP not installed on the founding machine).
