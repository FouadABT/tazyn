# Building TAZYN for QNX 8.0 (x86_64)

> **Status (2026-12-06): compiled with `qcc` — not yet run on a QNX target.** First real
> build with QNX SDP 8.0 (qcc 12.2.0, `gcc_ntox86_64`, LLVM libc++) on the WSL2 Ubuntu 24.04
> lab host: all 17 build steps pass with `-Werror`; evidence E1/E2 in
> [QNX_VALIDATION.md](QNX_VALIDATION.md). The first attempt failed and needed two fixes
> (section 4). Run-time statements below marked *verify* (scheduling, abilities, IPC) still
> need a QNX target.

## 0. Preflight without the SDP (not a QNX build)

`edge/qnx-tests/preflight/syntax_check.sh` compiles `controller_qnx.cpp`, `gateway_qnx.cpp`
and `ctl_qnx.cpp` with a host compiler (`CXX`, default `g++`) using `-std=c++20 -fsyntax-only`,
the project warning flags and `-Werror`, with `-D__QNX__` and hand-written stub declarations of
the documented QNX APIs in `edge/qnx-tests/preflight/stubs/sys/` (`dispatch.h`, `iomsg.h`,
`neutrino.h`). It catches ordinary C++ errors before a real `qcc` build.

```bash
sh edge/qnx-tests/preflight/syntax_check.sh    # from the repository root; POSIX shell
```

Each file prints `PREFLIGHT-OK (stub headers; NOT a QNX build): <file>` or `PREFLIGHT-FAIL`.
CI runs it as job `qnx-preflight`. Result on 2026-12-06 (Ubuntu 24.04 GCC in Docker): all three
`PREFLIGHT-OK`.

What it does **not** show: that the real SDP headers declare these APIs the same way, that
`qcc`/`q++` accept the code, that it links, or anything about run-time behaviour. It is not
evidence for any row in [QNX_VALIDATION.md](QNX_VALIDATION.md).

Prerequisite: SDP 8.0 installed and its environment active in this shell
([QNX_SETUP.md](QNX_SETUP.md)).

## 1. Build

### With the task runner (recommended)

```bash
source ~/qnx800/qnxsdp-env.sh       # Linux; on Windows run <base>\qnxsdp-env.bat first
python tools/tazyn.py bootstrap     # once: installs cmake + ninja into .venv
python tools/tazyn.py qnx-build
```

`qnx-build` checks `QNX_HOST`, `QNX_TARGET` and `qcc`. If any is missing it exits with
code 3 (`BLOCKED`). It then runs the two commands below and puts the output in
`build/qnx-x86_64/`.

### Raw CMake commands

Run from the repository root. Give the toolchain file as an **absolute** path: CMake
resolves a relative `CMAKE_TOOLCHAIN_FILE` against the build tree first, so the relative
form in the comment at the top of `edge/qnx-controller/CMakeLists.txt` may not resolve
(*verify*).

```bash
cmake -S edge/qnx-controller -B build/qnx-x86_64 -G Ninja \
      -DCMAKE_BUILD_TYPE=Release \
      -DCMAKE_TOOLCHAIN_FILE="$PWD/edge/qnx-controller/cmake/qnx-x86_64.cmake"
cmake --build build/qnx-x86_64 2>&1 | tee build/qnx-x86_64-build.log
```

Keep the build log. It is evidence item E1 in [QNX_VALIDATION.md](QNX_VALIDATION.md).

The toolchain file (`edge/qnx-controller/cmake/qnx-x86_64.cmake`) stops with a
`FATAL_ERROR` if `QNX_HOST`/`QNX_TARGET` are unset. It sets:

| Setting | Value |
|---|---|
| `CMAKE_SYSTEM_NAME` / `CMAKE_SYSTEM_PROCESSOR` | `QNX` / `x86_64` |
| C compiler / target | `qcc` / `gcc_ntox86_64` |
| C++ compiler / target | `q++` / `gcc_ntox86_64` |
| `CMAKE_SYSROOT` | `$QNX_TARGET` |
| Find-root modes | programs `NEVER`, libraries and includes `ONLY` |

## 2. What gets built

`CMakeLists.txt` sets `TAZYN_IS_QNX=ON` when `CMAKE_SYSTEM_NAME` is `QNX`. In that case:

| Target | Source | Purpose |
|---|---|---|
| `tazyn_controller_core` (static lib) | `src/*.cpp` | Portable state machine, config, wire protocol. Same code as the host build. |
| `tazyn-controller` | `qnx/controller_qnx.cpp` | Real-time controller: `SCHED_FIFO` periodic control thread plus a native message-passing server (`name_attach` as `tazyn_controller`). Opens no network socket. |
| `tazyn-gateway` | `qnx/gateway_qnx.cpp` | TCP to native-IPC bridge. One TCP client at a time, default `127.0.0.1:7300`. Checks each line with `wire::parse()` (errors answered locally), answers `QUIT` itself (parsed verb), forwards the rest with `MsgSend`. Linked with `tazyn_controller_core` and `socket`. **No authentication**: lab network only. |
| `tazyn-ctl` | `qnx/ctl_qnx.cpp` | Local CLI: sends one wire line with `name_open` + `MsgSend`, prints the reply and `INFO ipc_round_trip_us=<n>` on stderr. |
| `tazyn_controller_tests` | `tests/*.cpp` | The portable unit/property test suite, cross-compiled to run on the target. Needs `TAZYN_GOLDEN=<path to golden_session.txt>` on QNX. |

With `install`, the binaries go to `bin/` and `golden_session.txt` goes to `share/tazyn/`.
The host-only `tazyn-controller-host` is **not** built for QNX.

Compiler flags for the core (from `CMakeLists.txt`): C++20 (`CMAKE_CXX_STANDARD 20`,
extensions off), `-Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wno-sign-conversion`,
and `-Werror` unless you configure with `-DTAZYN_WARNINGS_AS_ERRORS=OFF`.

## 3. Real-time design choices

These choices are in `qnx/controller_qnx.cpp`. None has been measured on QNX yet.

| Choice | Value in code | Notes |
|---|---|---|
| Control thread policy | `SCHED_FIFO` via `pthread_setschedparam` | Logged at start: `INFO control_thread policy=<...> priority=<n> period_ms=<n>`. If the call fails, the thread keeps running and logs `WARN pthread_setschedparam(...) failed`. Timing data from that state is **not representative**. |
| Control thread priority | `--priority 30` (default) | Going above the unprivileged maximum needs the `PROCMGR_AID_PRIORITY` ability. The valid numeric `SCHED_FIFO` range on SDP 8.0 is **not confirmed** (*verify* with `sched_get_priority_max(SCHED_FIFO)` on the target). |
| Period | `--period-ms 50` (default, allowed 10–1000) | Absolute-deadline sleeps: `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, ...)`. Restarts after `EINTR`. If more than one period behind, it resynchronises instead of bursting. Each wake-up is one controller evaluation: at most one transition, effective at that time; a gap above `max_evaluation_gap_ms` (config, default 1000) is audited as `LATE_EVALUATION`. |
| Deadline budget | Half the period (25 ms at 50 ms) | `TimingStats(period_us, period_us/2)`. A wake-up later than the budget counts as a **miss**. |
| Lateness histogram | Buckets `<10, <50, <100, <500, <1000, <5000, ≥5000` µs | Reported by `STATS v=1` (`samples`, `misses`, `late_min_us`, `late_max_us`, `late_mean_us`, `hist=a:b:c:d:e:f:g`). |
| Message thread | Main thread, default priority | `MsgReceive` loop. Pulses (`rcvid == 0`) are never replied to; `_PULSE_CODE_DISCONNECT` causes `ConnectDetach`. `_IO_CONNECT` from `name_open` gets `EOK`. Other `_IO_*` messages get `ENOSYS`. Unknown or oversize messages get `EINVAL`. Any local process can connect and send any verb. |
| Reply | At most 64 KiB (`kMaxReplyBytes`) | Always ends with the terminal line. If the `EVT` backlog does not fit, the excess events are replaced by one `EVT ... type=EVENTS_TRUNCATED count=<n>`. |
| Shared state | One `pthread_mutex_t` (`PTHREAD_MUTEX_INITIALIZER`) | The code comment says QNX mutexes use priority inheritance by default. **To verify** against the SDP 8.0 `pthread_mutex*` documentation. The message thread parses and formats lines while holding it, which can delay the control thread (not measured). |
| Isolation | Network only in `tazyn-gateway` | If the gateway dies, the controller keeps running. When recommendations stop, its watchdog moves it to `FALLBACK`. |
| Private message type | `_IO_MAX + 0x40`, subtype 1 | Requires `_IO_MAX` from `<sys/iomsg.h>` (*verify*). |

Permissions to check on the target (QNX 8.0 library reference):

- `name_attach` needs `PROCMGR_AID_PUBLIC_CHANNEL` for public channels.
- `ConnectAttach` fails with `EPERM` without `PROCMGR_AID_CHANNEL_CONNECT`.
- Running as `root` on the QEMU image should avoid both. This is unverified, and a
  non-root deployment would need these abilities granted.

## 4. First-build checklist

Tick each item only after it has been observed on a real SDP 8.0 build. Record the output
in [QNX_VALIDATION.md](QNX_VALIDATION.md).

Results of the first real build, 2026-12-06 (Linux host = WSL2 Ubuntu 24.04; evidence
[`evidence/2026-12-06_qnx-build/`](evidence/2026-12-06_qnx-build/)):

- [x] `qcc -V` lists `12.2.0,gcc_ntox86_64` (default) plus `_cxx`/`_gpp` and aarch64 variants.
      The plain `gcc_ntox86_64` target with `q++` links **LLVM libc++** (`NEEDED libc++.so.2`),
      so the toolchain file is kept as is.
- [x] CMake accepts `qcc`/`q++` with `CMAKE_<LANG>_COMPILER_TARGET` and `CMAKE_SYSROOT`
      ("The CXX compiler identification is QCC 12.2.0"). Windows host: not tried.
- [x] C++20 is passed: every compile line has `-std=c++20`.
- [x] `-lsocket` resolves for `tazyn-gateway` (`NEEDED libsocket.so.4`).
- [x] `_IO_MAX`, `_IO_BASE`, `_IO_CONNECT`, `_PULSE_CODE_DISCONNECT`, `rcvid_t` and `struct _pulse`
      are declared by the included headers (the front-ends compile).
- [x] The build passes with `-Werror` — **after two fixes found by the first attempt**:
  1. Strict `-std=c++20` defines no feature-test macro, and the QNX headers then hide POSIX/QNX
     declarations (`clock_gettime`, `clock_nanosleep`, `CLOCK_MONOTONIC`, `close`, `inet_pton`;
     gated in `<sys/platform.h>`). Fix: `_QNX_SOURCE` on the three QNX executables only.
  2. GCC 12 reports a false-positive `-Warray-bounds` inside QNX libc++ (`constexpr_c_functions.h`)
     for `"literal" + std::string`. Front-ends: the two affected lines now use `append()`, so the
     core and front-ends stay warning-free under `-Werror`. Tests only: `-Wno-error=array-bounds`
     on QNX (8 warnings remain visible in the log).
- [x] `file build/qnx-x86_64/tazyn-controller` → `ELF 64-bit LSB pie executable, x86-64 ...
      interpreter /usr/lib/ldqnx-64.so.2`.

The stub-header preflight (section 0) caught neither failure: it is no substitute for `qcc`.

## 5. Host build vs QNX build

`python tools/tazyn.py build` produces `build/host/tazyn-controller-host`, the same core
with a stdin/stdout front-end and `std::chrono` timing. It is used by the simulator,
dashboard and tests. It is **not** a QNX build, and its timing says nothing about QNX
real-time behaviour.
