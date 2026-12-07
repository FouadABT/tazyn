---
name: qnx-build-check
description: Check whether a genuine QNX 8.0 build and on-target test can run here, run it if possible, and record evidence. Use before claiming anything about QNX execution, or when asked to build/test for QNX.
argument-hint: "[target-ip (optional)]"
allowed-tools: Read Grep Glob Bash
---
# QNX build check

**Trigger:** any QNX build/test request or any statement about QNX execution. **Scope:** edge/qnx-controller and edge/qnx-tests only.

## Inputs
- Optional QNX target IP in `$ARGUMENTS` (from `mkqnximage --getip`).

## Steps
1. Run `python tools/tazyn.py doctor` and read the "QNX 8.0 environment" section.
2. If QNX_HOST, QNX_TARGET or qcc is missing: STOP. Report `BLOCKED: QNX SDP 8.0 environment not active` with the doctor output and the setup pointer (docs/qnx/QNX_SETUP.md). Do not build with a host compiler and call it QNX. Do not create mock outputs.
3. Otherwise run `python tools/tazyn.py qnx-build` and keep the full log (artifacts/evidence/qnx-build-<UTC>.log).
4. Verify the binaries are QNX executables (`file build/qnx-x86_64/tazyn-controller`).
5. If a target IP was given, first check reachability (`ssh root@<ip> uname -a`), then `sh edge/qnx-tests/deploy_and_test.sh <ip>`.
6. Extract: target `uname -a`, `RESULT` lines, `policy=SCHED_FIFO` line, STATS line, `ipc_round_trip_us`.

## Output
A status table (build / binary type / on-target tests / scheduling / IPC / timing) with PASS, FAIL, BLOCKED or NOT RUN and the evidence path for each, ready to paste into docs/qnx/QNX_VALIDATION.md. Never report a step as PASS without its log.
