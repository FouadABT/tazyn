# Testing

One command runs everything that can run on this machine:

```bash
python tools/tazyn.py test          # host build -> ctest -> pytest -rs -> vitest -> summary
python tools/tazyn.py test -k wire  # extra args go to pytest
```

`test` always runs pytest with `-rs`, so the reason of every skipped test (`BLOCKED: ...`)
is printed.

The summary prints one line per suite with `PASS`, `FAIL` or `BLOCKED: <reason>`. The
command exits 1 only if a suite **failed**.

## Suites

| Suite | Location | Command | Needs |
|---|---|---|---|
| C++ controller (host) | `edge/qnx-controller/tests/` (38 cases in ctest tests `controller.config`, `controller.state_machine`, `controller.safety`, `controller.wire`) | `ctest --test-dir build/host --output-on-failure` | `build` |
| C++ controller, Linux GCC (host) | same, built with GCC on Ubuntu 24.04 | `docker build -f infrastructure/docker/Dockerfile --target controller .` | Docker |
| QNX preflight (**not a QNX build**) | `edge/qnx-tests/preflight/syntax_check.sh`: host `g++ -fsyntax-only` of the three QNX sources against stub headers | `sh edge/qnx-tests/preflight/syntax_check.sh` (CI job `qnx-preflight`) | POSIX shell + GCC/Clang |
| Domain contracts | `packages/domain-contracts/tests/` | `uv run pytest packages/domain-contracts/tests` | — |
| Simulator | `packages/simulation-core/tests/` | `uv run pytest packages/simulation-core/tests` | — |
| Wire codec + golden | `edge/protocol-adapters/tests/test_codec.py`, `test_golden.py` | `uv run pytest edge/protocol-adapters/tests` | — |
| Host controller over stdin/stdout | `edge/protocol-adapters/tests/test_host_controller.py` | (same) | host binary (`needs_controller`) |
| Optimizer strategies | `services/traffic-optimizer/tests/` | `uv run pytest services/traffic-optimizer/tests` | — |
| Orchestrator | `services/simulation-orchestrator/tests/test_runner_modes.py`: config parsing, and the runner against the host binary in `--realtime` mode (controller clock, elapsed-time decisions). The safety monitor and benchmark are also exercised through `tests/integration` and `tests/fault-injection`. | `uv run pytest services/simulation-orchestrator/tests` | host binary for the realtime test (`needs_controller`) |
| City API | `services/city-api/tests/` | `uv run pytest services/city-api/tests` | host binary for the live-session test (`needs_controller`) |
| Cross-language contract | `tests/contracts/` | `uv run pytest tests/contracts` | — |
| Fault injection | `tests/fault-injection/` | `uv run pytest tests/fault-injection` | host binary (`needs_controller`) |
| Scenario integration (all scenarios × declared strategies + reproducibility) | `tests/integration/test_scenarios.py` | `uv run pytest tests/integration` | host binary (`needs_controller`) |
| Dashboard | `apps/command-center/src/*.test.tsx` (vitest, jsdom) | `cd apps/command-center && npm test` | `bootstrap` |
| Lint / types / schema freshness | — | `python tools/tazyn.py lint` | `bootstrap` |
| QNX on target | `edge/qnx-tests/on_target.sh` | `python tools/tazyn.py qnx-deploy <ip>` | SDP + QNX target ([../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md)) |

## Runtime

- **Full pytest: about 3 minutes** on the dev machine. Most of that is the integration
  suite, which runs 10 full scenarios (s1–s4 × 2 strategies, s5 and s6 × 1), plus a
  repeated s6 run for the reproducibility check.
- Fast loop without the controller-dependent tests:

  ```bash
  uv run pytest -m "not needs_controller"
  ```

- Other suites have not been timed separately. Do not quote figures for them.

## BLOCKED vs FAIL vs SKIP

| Result | Meaning | Example |
|---|---|---|
| `PASS` | Ran and met every assertion. | ctest all OK |
| `FAIL` | Ran and found a defect. Must be fixed or reported. Never relabelled. | golden mismatch |
| `BLOCKED` | **Could not run** because an environment prerequisite is missing. Not a pass and not a failure. Report it with the missing prerequisite. | no QNX SDK → `qnx-build` exits 3; host binary missing → pytest skip reason starts with `BLOCKED` |
| `SKIP` | pytest's mechanism. In this repo every skip must carry a `BLOCKED: ...` reason. A skip without a reason is a bug. | `conftest.py` `controller_bin` fixture |

Rules:

- A missing QNX SDK or target is always `BLOCKED`, never a passing QNX test.
- `tazyn.py test` labels pytest `PASS` when its exit code is 0, **even if some
  `needs_controller` tests were skipped**. It runs pytest with `-rs`, so the skip reasons
  are in the output: report every skipped test as `BLOCKED`.
- The QNX preflight (`PREFLIGHT-OK`) is a host syntax check against stub headers. It is
  not a QNX build and never counts as QNX evidence.
- Host results (ctest, pytest, benchmarks) are never QNX evidence.
- Do not mark tests `xfail` or delete assertions to get a green run.

## Reporting test evidence

Every test claim in a PR, doc or submission gives:

1. **Command**: exactly what was run, e.g. `python tools/tazyn.py test`.
2. **Environment**: OS and version, CPU arch, Python, Node, compiler, and for QNX the
   SDP version and target (`uname -a`). Note anything unusual.
3. **Result**: the summary block as printed (`PASS` / `FAIL` / `BLOCKED` per suite,
   counts, skip reasons).
4. **Log location**: path of the saved log, e.g. `artifacts/test-<date>.log`, or
   `artifacts/evidence/qnx-<stamp>/on_target.log` for QNX. `artifacts/` is git-ignored;
   commit a log only after reviewing it ([../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md#where-evidence-goes)).

Example:

```bash
python tools/tazyn.py test 2>&1 | tee artifacts/test-$(date -u +%Y%m%dT%H%M%SZ).log
```
