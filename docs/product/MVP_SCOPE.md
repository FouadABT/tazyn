# MVP Scope — TAZYN Flow

**Hackathon deliverable: "TAZYN Flow — Real-Time Adaptive Traffic Intelligence Powered by QNX"**

Submission deadline: 15 December 2026. Status as of 2026-12-06.

Goal: **one convincing real-time controller.** A single simulated four-way
intersection whose signals are decided by a deterministic controller intended
to run on QNX, with an advisory optimizer that can propose timing changes and
a controller that can reject them, fall back safely, serve emergency priority
through proper clearance, and show its reasoning.

> Wording note: the title says "Powered by QNX" because QNX SDP 8.0 is the
> intended target for the controller. As of the date above, nothing has been
> built or run on QNX (the SDK is not installed in the development
> environment). Until the QNX items below are done, any demo runs the same
> controller core as a **host build**, and must be labelled that way.

---

## 1. In scope

- Deterministic two-phase signal controller (C++20, portable core) with a
  complete transition table, mandatory yellow and all-red clearance, timing
  bounds, recommendation validation, watchdog fallback, emergency priority and
  a latched fail-safe state.
- Host front-end (stdin/stdout, simulation clock and best-effort realtime).
- QNX front-end: `SCHED_FIFO` periodic control thread, native message-passing
  server, TCP gateway in a separate process, local CLI (`tazyn-ctl`).
- Wire protocol v1 shared by C++ and Python, with a golden cross-language
  session.
- Advisory optimizer (`queue-weighted`) and a fixed-time baseline.
- Point-queue traffic simulator and six scenarios: balanced, unequal demand,
  sudden congestion, emergency priority, communication failure, invalid
  recommendations.
- Independent Python safety monitor and scenario safety properties.
- Benchmarks comparing fixed-time and adaptive control in simulation.
- Local API and operator dashboard with provenance labelling and
  fault-injection controls.
- Safety documentation: boundaries, hazards, threats, failure modes, test plan.

## 2. Out of scope

- Any connection to real signal equipment, detectors or city networks.
- Multiple intersections, corridor coordination, pedestrian phases, protected
  turns.
- Authentication, authorisation, encryption (documented as open threats
  T-01 and T-03).
- Machine-learning or LLM-based strategies (the `Strategy` interface allows
  them later; none is implemented).
- Certification or any claim of compliance with traffic-signal or
  functional-safety standards.
- Cloud deployment, multi-tenancy, persistence.
- The future modules in [FUTURE_MODULES.md](FUTURE_MODULES.md).

## 3. Acceptance criteria and current status

Status values: **Done (host)** = implemented and verified on the development
host; **Not done**; **Partial**.

| # | Acceptance criterion | Status | Evidence / note |
|---|---|---|---|
| AC-1 | Controller never presents conflicting permissive aspects and uses only table-listed transitions with full clearance | Done (host) | `safety.*` and `state_machine.*` C++ tests; scenario properties `no_conflicting_aspects`, `clearance_intervals` |
| AC-2 | Invalid, expired, replayed, future-dated, low-confidence and out-of-bounds recommendations are rejected with a specific code | Done (host) | `state_machine.rejects_each_invalid_recommendation_class`; scenario s6 |
| AC-3 | Loss of optimizer input leads to fixed-plan fallback within the configured timeout, and recovery on valid input | Done (host) | `state_machine.watchdog_moves_to_fallback_and_recovers`; scenario s5 |
| AC-4 | Emergency priority reaches the requested green only through yellow, all-red and minimum green | Done (host) | `state_machine.emergency_*`; scenario s4 `emergency_served` |
| AC-5 | Faults latch a red-flash state until an operator reset | Done (host) | `state_machine.clock_regression_latches_fault`, `state_machine.operator_reset_restarts_with_clearance`; fault-injection tests. Known limitation: green → flash has no clearance (H-13) |
| AC-6 | All C++ controller tests pass | Done (host) | 38 of 38 cases (Windows, clang 22); `ctest` 4 of 4 with Linux GCC on Ubuntu 24.04 in Docker |
| AC-7 | All six scenarios pass every declared safety property | Done (host) | 59 of 59 properties, host controller, simulation clock |
| AC-8 | Fixed-time vs adaptive benchmark for every scenario, labelled as modeled | Done (host) | `artifacts/benchmarks/*.{json,md,csv}`; results are simulator output, not field measurements |
| AC-9 | Dashboard shows live state, decisions and safety events, and never presents simulation as real or a host build as QNX | Done (host) | `apps/command-center`; `App.test.tsx`; screenshots in `artifacts/screenshots/` |
| AC-10 | Controller, gateway, CLI and test binary cross-compile for QNX 8.0 (x86_64) | **Not done** | QNX SDP not installed. The former gateway compile defect is fixed, and all three QNX sources pass the host-GCC preflight syntax check against stub headers, which is **not** a QNX build |
| AC-11 | Controller test binary passes on a QNX 8.0 target (QEMU or hardware) | **Not done** | `edge/qnx-tests/on_target.sh` ready, never executed |
| AC-12 | Real-time evidence from QNX: control-loop lateness and deadline misses (`STATS`), IPC round-trip time | **Not done** | No measurements exist; none may be quoted |
| AC-13 | End-to-end demo with the optimizer driving the QNX controller through the gateway | **Not done** | Code path exists in the API (`TAZYN_QNX_GATEWAY=host:port` → `open_qnx_gateway()` → `TcpTransport`; realtime runs at speed 1, elapsed-time decisions tested against the realtime host binary). Not wired into the CLI; never run against a real QNX target |
| AC-14 | Safety documentation set complete and consistent with code | Done | `docs/safety/` |
| AC-15 | Reproducible setup: one command to check prerequisites, build, test | Done (host) | `python tools/tazyn.py doctor`, `build`, `test` |

## 4. Remaining work before the deadline, in priority order

1. Install QNX SDP 8.0 and run `python tools/tazyn.py qnx-build` (AC-10).
2. Run `qnx-deploy` against a QNX QEMU image and archive the evidence
   (AC-11, AC-12). Report whatever the measurements show, including misses.
3. Run the live API session against the gateway on the target
   (`TAZYN_QNX_GATEWAY`) and record it (AC-13).
4. Remaining review findings that are still open: no replay protection or
   sequence numbers for emergency requests; any local QNX process can send any
   command (`QUIT`, `RESET`, `FAULT`) to `tazyn_controller`; fault injection
   enabled by default in the demo config and API; no authentication (T-01,
   T-03); `BAD_VERSION` unreachable over the wire; `BAD_APPROACH` has no audit
   event; the IPC server thread does string work under the controller mutex;
   the golden session lacks several reject codes; the orchestrator never sends
   `HB`; the telemetry frame has no version field; Python/TypeScript files lack
   SPDX headers.

Closed since the first review (host-verified where a test exists; QNX parts
in source only): gateway `QUIT` filter bypass (T-05), mode label after plan
expiry (now `FALLBACK`), skipped displayed clearance after a late evaluation
(one transition per evaluation; the `transition_storm` path was removed),
invalid `reason=` audit line, duplicate config keys, QNX reply losing its
terminal line, uncounted audit-buffer loss, `t % 2500` decision timing, local
API log time, missing root `.gitignore`.

If QNX items cannot be completed in time, the submission must say so plainly
and present the host build as a host build.
