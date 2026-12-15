# qnx-controller — TAZYN Edge traffic controller

The only component allowed to decide signal aspects.

| Part | Path | Builds on |
|---|---|---|
| Portable core: FSM, validation, watchdog, emergency, audit, wire protocol | `include/`, `src/` | any C++20 compiler |
| Host front-end (`tazyn-controller-host`, stdin/stdout, `--sim`/`--realtime`) | `host/` | Linux, Windows, macOS — **not QNX** |
| QNX front-end: `tazyn-controller` (SCHED_FIFO loop + native IPC server), `tazyn-gateway` (TCP ↔ MsgSend), `tazyn-ctl` | `qnx/` | [Built with QNX SDP 8.0 and exercised on x86_64 QEMU](../../docs/qnx/QNX_VALIDATION.md) |
| Tests (dependency-free harness; cross-compilable) | `tests/` | |
| Illustrative demo timing config | `config/demo_intersection.conf` | |

```bash
python tools/tazyn.py build && ctest --test-dir build/host     # host
python tools/tazyn.py qnx-build                                 # QNX (needs sourced SDP; else BLOCKED)
sh edge/qnx-tests/preflight/syntax_check.sh                     # stub-header syntax check (NOT a QNX build)
```

Docs: [QNX_BUILD](../../docs/qnx/QNX_BUILD.md), [SAFETY_BOUNDARIES](../../docs/safety/SAFETY_BOUNDARIES.md),
[EVENT_CONTRACTS](../../docs/architecture/EVENT_CONTRACTS.md).
