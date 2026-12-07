# Module boundaries

The repository is a modular monorepo ([ADR-0001](../decisions/ADR-0001-modular-monorepo.md)).
This document lists every module, its owner role, what it may depend on, and whether it is
safety-critical.

Owner roles correspond to the agent definitions in `.claude/agents/`. The **Security & Safety
Reviewer** reviews every change to a safety-critical or security-relevant module and does not own
code. The **Technical Documentation Engineer** owns `docs/`.

## 1. Dependency rules

1. **Only the controller decides aspects.** `edge/qnx-controller` (`tazyn_controller_core`) is the
   single place where signal states and aspects are computed. Every other module reads aspects from
   the controller's `STATE` line.
2. **Nothing depends on the API.** No package imports `tazyn_api`. The API is a leaf that composes
   other modules; the dashboard reaches it only over HTTP/WebSocket.
3. **The optimizer never imports controller internals.** `tazyn_optimizer` imports only the Python
   standard library. It knows controller limits only as numbers (`Bounds`) read from the same
   configuration file, and its output reaches the controller only as a wire-protocol `REC` line sent
   by the orchestrator.
4. **The portable controller core is OS-free.** `include/` and `src/` use only the C++20 standard
   library. OS-specific code lives in `host/` or `qnx/`.
5. **Cross-language contracts are shared as data, not code.** C++ and Python meet at the wire
   protocol (golden session) and, for Python consumers, at the JSON Schemas generated from
   `tazyn_contracts`.
6. **The dashboard has no build-time dependency on Python code.** Its frame type
   (`apps/command-center/src/lib/types.ts`) is a hand-maintained mirror of `Runner.frame()` and must
   be changed together with it.

Enforcement today: rules 2-4 hold in the current code (verified by reading the imports) but are
**not** enforced by tooling; there is no import-linter or equivalent. Rule 4 is enforced
structurally by CMake (core library sources are listed explicitly) and by the `#error` guard in
`qnx/qnx_ipc.hpp`.

## 2. Actual dependency graph

Edges are real imports / link dependencies found in the code.

```mermaid
flowchart BT
  subgraph cpp["C++ (CMake)"]
    CORE["tazyn_controller_core<br/>include/ + src/"]
    HOSTFE["tazyn-controller-host<br/>host/"]
    QNXFE["tazyn-controller, tazyn-gateway, tazyn-ctl<br/>qnx/"]
    CTESTS["tazyn_controller_tests<br/>tests/"]
  end
  subgraph py["Python (uv workspace)"]
    CONTRACTS["tazyn_contracts<br/>packages/domain-contracts"]
    SIM["tazyn_sim<br/>packages/simulation-core"]
    WIRE["tazyn_wire<br/>edge/protocol-adapters"]
    OPT["tazyn_optimizer<br/>services/traffic-optimizer"]
    ORCH["tazyn_orchestrator<br/>services/simulation-orchestrator"]
    API["tazyn_api<br/>services/city-api"]
  end
  subgraph data["Data artifacts"]
    SCHEMAS["packages/event-schemas/json"]
    GOLDEN["packages/event-schemas/wire/v1"]
    SCEN["simulations/scenarios"]
    CONF["edge/qnx-controller/config"]
  end
  DASH["apps/command-center"]

  HOSTFE --> CORE
  QNXFE --> CORE
  CTESTS --> CORE
  CTESTS -.->|"reads"| GOLDEN
  ORCH --> CONTRACTS
  ORCH --> SIM
  ORCH --> OPT
  ORCH --> WIRE
  API --> ORCH
  API --> SIM
  CONTRACTS -.->|"generates"| SCHEMAS
  WIRE -.->|"tested against"| GOLDEN
  SIM -.->|"reads"| SCEN
  ORCH -.->|"reads"| CONF
  HOSTFE -.->|"reads"| CONF
  DASH -.->|"HTTP / WebSocket only"| API
```

Declared but unused: `tazyn-sim` and `tazyn-optimizer` list `tazyn-contracts` as a dependency in
their `pyproject.toml` but do not import it.

## 3. Module table

Classification:

- **Safety-critical**: a defect can produce an unsafe signal state (conflicting aspects, skipped or
  shortened clearance, green outside bounds) or defeat the fail-safe.
- **Safety-relevant**: does not decide aspects, but a defect can hide a safety problem, weaken the
  safety evidence, or widen the attack surface toward the controller.
- **Non-safety-critical**: any output is validated downstream or is presentation only.

| Module | Path | Artifact / import name | Owner role | May depend on | Classification |
|---|---|---|---|---|---|
| Controller core | `edge/qnx-controller/include/`, `src/` | `tazyn_controller_core` (static lib) | QNX Engineer | C++20 standard library only | **Safety-critical** |
| Controller config | `edge/qnx-controller/config/` | `demo_intersection.conf` | QNX Engineer (values: illustrative; real values need a traffic engineer) | n/a | **Safety-critical** (bounds checked by `validate()`) |
| Host front-end | `edge/qnx-controller/host/` | `tazyn-controller-host` | QNX Engineer | core, `Threads::Threads` | Safety-relevant (dev/test only, not a deployment target) |
| QNX controller front-end | `edge/qnx-controller/qnx/controller_qnx.cpp`, `qnx_ipc.hpp` | `tazyn-controller` | QNX Engineer | core, QNX libc (`sys/neutrino.h`, `sys/dispatch.h`, pthreads) | **Safety-critical** (real-time loop that calls `tick`) |
| QNX gateway | `edge/qnx-controller/qnx/gateway_qnx.cpp` | `tazyn-gateway` | QNX Engineer | core (`wire::parse()` and wire limits; links `tazyn_controller_core`), `qnx_ipc.hpp`, `socket` | Safety-relevant (untrusted network boundary; syntax check only, holds no control logic) |
| QNX CLI | `edge/qnx-controller/qnx/ctl_qnx.cpp` | `tazyn-ctl` | QNX Engineer | core headers, `qnx_ipc.hpp` | Safety-relevant (can send `QUIT`/`RESET` locally) |
| Controller tests | `edge/qnx-controller/tests/` | `tazyn_controller_tests` | Test Engineer | core, own harness (`test_framework.hpp`), golden file | Safety-relevant (safety evidence) |
| On-target scripts | `edge/qnx-tests/` | `deploy_and_test.sh`, `on_target.sh` | QNX Engineer | POSIX sh, ssh/scp | Safety-relevant (QNX evidence) |
| QNX preflight | `edge/qnx-tests/preflight/` | `syntax_check.sh`, hand-written stub headers `stubs/sys/*.h` | QNX Engineer | POSIX sh, host C++ compiler | Safety-relevant (early error detection; **not** a QNX build and not QNX evidence) |
| Wire adapters | `edge/protocol-adapters/` | `tazyn_wire` | QNX Engineer (protocol owner), reviewed by Security & Safety Reviewer | Python stdlib only | Non-safety-critical (controller re-validates everything) |
| Domain contracts | `packages/domain-contracts/` | `tazyn_contracts` | System Architect | `pydantic` | Non-safety-critical |
| Event schemas | `packages/event-schemas/json/` | `*.schema.json` (generated) | System Architect | generated from `tazyn_contracts` | Non-safety-critical |
| Wire golden session | `packages/event-schemas/wire/v1/` | `golden_inputs.txt`, `golden_session.txt` | Test Engineer (regeneration reviewed by System Architect and Security & Safety Reviewer) | n/a | Safety-relevant (cross-language contract fixture) |
| Simulator | `packages/simulation-core/` | `tazyn_sim` | Traffic Simulation Engineer | Python stdlib (`tomllib`, `random`) | Non-safety-critical |
| Scenarios | `simulations/scenarios/` | `s1`..`s6` TOML | Traffic Simulation Engineer | n/a | Non-safety-critical |
| Optimizer | `services/traffic-optimizer/` | `tazyn_optimizer` | AI Optimization Engineer | Python stdlib only | Non-safety-critical (advisory) |
| Orchestrator: runner, benchmark, CLI | `services/simulation-orchestrator/src/tazyn_orchestrator/{runner,benchmark,paths,__main__}.py` | `tazyn_orchestrator` | Traffic Simulation Engineer | `tazyn_contracts`, `tazyn_sim`, `tazyn_optimizer`, `tazyn_wire` | Non-safety-critical |
| Orchestrator: safety monitor | `services/simulation-orchestrator/src/tazyn_orchestrator/safety_monitor.py` | `SafetyMonitor` | Test Engineer | Python stdlib only | Safety-relevant (independent check; never influences control) |
| City API | `services/city-api/` | `tazyn_api` | System Architect | `tazyn_orchestrator`, `tazyn_sim`, `fastapi`, `uvicorn` | Safety-relevant (no auth; can inject faults and emergencies into the connected controller: the host controller, or a QNX controller through `tazyn-gateway` when `TAZYN_QNX_GATEWAY` is set) |
| Dashboard | `apps/command-center/` | `@tazyn/command-center` | Frontend Engineer | `react`, `react-dom`, `@radix-ui/react-tabs`; HTTP/WS to the API only | Non-safety-critical (must keep provenance visible) |
| Cross-module tests | `tests/` (`contracts/`, `fault-injection/`, `integration/`) | pytest | Test Engineer | any Python package, host controller binary | Safety-relevant (safety evidence) |
| Tooling | `tools/tazyn.py`, `tools/regen_golden.py` | scripts | System Architect (`regen_golden.py`: Test Engineer) | Python stdlib | Non-safety-critical |
| Container build | `infrastructure/docker/` | `Dockerfile` (stages `controller`, `api`, `dashboard-build`, `dashboard`), `compose.yaml`, `nginx.conf` | System Architect | public base images; builds the modules above | Safety-relevant (decides published ports; must keep loopback-only publishing) |
| Documentation | `docs/` | Markdown | Technical Documentation Engineer | n/a | Non-safety-critical |

## 4. Change rules by classification

| Classification | Required for a change |
|---|---|
| Safety-critical | Targeted test and property test (C++), independent monitor still passing, golden session unchanged or regenerated with a reviewed diff, review by the Security & Safety Reviewer. |
| Safety-relevant | Review by the Security & Safety Reviewer when it widens exposure (new port, non-loopback bind, new inbound command) or touches safety evidence. |
| Non-safety-critical | Normal review. Contract changes follow [EVENT_CONTRACTS.md section 8](EVENT_CONTRACTS.md#8-compatibility-policy). |
