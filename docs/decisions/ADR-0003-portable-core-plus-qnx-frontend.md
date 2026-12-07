# ADR-0003: Portable C++20 core plus OS front-ends

- **Status:** Accepted (QNX front-end written; not yet compiled with `qcc` or run)
- **Date:** 2026-12-06

## Context

The controller's target is QNX OS 8.0 for its real-time scheduling and native message passing.
QNX SDP 8.0 is not installed on the development machine, and day-to-day development, CI-style
testing and the simulation demo happen on Windows/Linux/macOS hosts. The controller logic must be
identical on both, and its tests must be able to run on the QNX target itself.

## Decision

1. **Portable core**: `include/tazyn/controller/` and `src/` (`types`, `config`, `state_machine`,
   `wire`) form the static library `tazyn_controller_core`. It uses only the C++20 standard library,
   no OS headers, and never reads a clock (time is passed in as `now`). It builds with warnings as
   errors (`-Wall -Wextra -Wpedantic -Wshadow -Wconversion -Werror`, or `/W4 /WX` on MSVC).
2. **OS front-ends** supply time and I/O around the same `wire::CommandProcessor`:
   - `host/main_host.cpp` -> `tazyn-controller-host`: stdin/stdout, `--sim` (time via `TICK`) or
     `--realtime` (`std::chrono::steady_clock` loop). Explicitly not real-time.
   - `qnx/controller_qnx.cpp` -> `tazyn-controller`: `SCHED_FIFO` control thread with
     `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)`, native message-passing server.
   CMake selects the front-end by `CMAKE_SYSTEM_NAME` (QNX vs other). QNX-only headers refuse to
   compile elsewhere (`#error` in `qnx_ipc.hpp`).
3. **Dependency-free test harness**: tests use `tests/test_framework.hpp` (a minimal registry and
   `CHECK` macros) instead of GoogleTest or Catch2, so the same `tazyn_controller_tests` binary can
   be cross-compiled with `qcc` and run on the target (`edge/qnx-tests/on_target.sh`). On QNX the
   binary and the golden session are installed, and the golden path is passed via `TAZYN_GOLDEN`.
4. **Toolchain**: `cmake/qnx-x86_64.cmake` targets `gcc_ntox86_64` and fails fast with a
   "environment blocker" message when `QNX_HOST`/`QNX_TARGET` are not set.

## Consequences

- All controller logic, including the golden-session test and randomised safety property tests, is
  verified today on hosts: clang 22 on Windows (builds, all host tests pass) and GCC on Ubuntu 24.04
  in Docker (builds, `ctest` 4 of 4 pass).
- Host results are **not** evidence of QNX behaviour. Timing statistics from the host are labelled
  `platform=host`, and tooling reports QNX steps as BLOCKED rather than passed.
- The QNX front-end, gateway and CLI have not been compiled with `qcc`. A preflight
  (`edge/qnx-tests/preflight/syntax_check.sh`, CI job `qnx-preflight`) compiles them with host GCC
  `-fsyntax-only` against hand-written stub declarations of the QNX APIs; on 2026-12-06 (Ubuntu
  24.04 GCC in Docker) all three passed (`PREFLIGHT-OK`), and the string-literal defect found earlier
  by inspection in `gateway_qnx.cpp` is fixed. The preflight is **not** a QNX build and not QNX
  evidence: errors that depend on the real QNX headers, libraries or `qcc` can still surface on the
  first real build (see
  [DEPLOYMENT_MODEL.md](../architecture/DEPLOYMENT_MODEL.md#23-known-gaps-before-b-can-work)).
- The minimal harness lacks features of mainstream frameworks (fixtures, parameterised tests,
  rich reporting); tests compensate with plain loops.

## Alternatives considered

- **QNX-only codebase**: development and testing would be blocked on SDP availability; the
  simulation demo could not run on ordinary hosts.
- **Abstraction layer with OS calls inside the core** (clock, threads): makes the core
  non-deterministic and harder to test; passing `now` explicitly keeps it pure.
- **GoogleTest / Catch2**: would need to be ported and cross-compiled for QNX and adds a third-party
  dependency to the safety-critical test path.
