# qnx-tests — on-target verification

- `deploy_and_test.sh <target-ip>` — copies QNX binaries to a QNX 8.0 target and runs `on_target.sh`, collecting
  evidence into `artifacts/evidence/qnx-<UTC>/` (git-ignored; copy reviewed logs into `docs/qnx/evidence/`).
- `on_target.sh` — runs ON the target: unit tests, controller start (SCHED_FIFO), native IPC round trips via
  `tazyn-ctl`, 60 s timing statistics, shutdown.
- `preflight/syntax_check.sh` — compiles the QNX sources with a host compiler against hand-written API stubs.
  Catches C++ errors early. **Not a QNX build and not QNX evidence.**

The [QNX validation record](../../docs/qnx/QNX_VALIDATION.md) links the lab results.
Each single-controller run uses its own directory and IPC name on the guest.
The host requires both successful SSH completion and a final PASS from the target.
Run `python3 -m unittest discover -s edge/qnx-tests/tests -v` on Linux to exercise
failure handling offline. These local stand-ins supply no QNX execution evidence.

For the five-controller city and the failure recorders, see the
[isolated QEMU lab procedure](../../docs/qnx/QNX_QEMU.md#9-the-taza-city-on-the-qnx-target).
