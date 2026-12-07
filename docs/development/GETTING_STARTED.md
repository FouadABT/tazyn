# Getting started

Everything runs through one stdlib-only task runner: `python tools/tazyn.py <command>`.
It works on Windows, Linux and macOS. A missing prerequisite is reported as `BLOCKED`
(exit code 3) with instructions. It is never reported as a pass.

## Prerequisites

| Tool | Version | Notes |
|---|---|---|
| git | any recent | |
| Python | ≥ 3.12 (repo pins `3.12` in `.python-version`) | |
| [uv](https://docs.astral.sh/uv/) | dev machine: 0.9.8 | Manages the Python workspace and `.venv`. |
| Node.js + npm | Node 22 LTS (dev machine: 22.21.0 / npm 11.1.0) | Dashboard (`apps/command-center`). |
| C++20 compiler | dev machine: clang 22.1.8 (MSVC target) on Windows | `build` prefers `clang++` on Windows. `CXX` overrides it. |
| CMake + Ninja | installed into `.venv` by `bootstrap` (dev group in `pyproject.toml`) | No system-wide install needed. |
| Docker, gitleaks | optional | `doctor` only warns. Docker runs the Compose variant below and the Linux GCC controller build. |
| QNX SDP 8.0 | optional for host work | Required only for `qnx-build` / `qnx-deploy`. See [../qnx/QNX_SETUP.md](../qnx/QNX_SETUP.md). |

## First run

```bash
python tools/tazyn.py doctor      # what is installed / missing / BLOCKED (QNX reported separately)
python tools/tazyn.py bootstrap   # uv sync --all-packages + npm ci in apps/command-center
python tools/tazyn.py build       # host C++ controller -> build/host/tazyn-controller-host(.exe)
python tools/tazyn.py test        # ctest + pytest (-rs) + vitest, with a summary
```

`build` is a **host** build (portable core + stdin/stdout front-end). It is **not** a QNX
build. Extra arguments go to the CMake configure step, for example
`python tools/tazyn.py build -DTAZYN_WARNINGS_AS_ERRORS=OFF`.

## Run the live demo

```bash
python tools/tazyn.py dev      # API on 127.0.0.1:8000, dashboard on 127.0.0.1:5310 (background)
python tools/tazyn.py health   # GET /api/health
python tools/tazyn.py stop     # stops what `dev` started
```

- Dashboard: <http://127.0.0.1:5310>. Use `127.0.0.1`, not `localhost`: Vite binds to
  IPv4 loopback only.
- API docs: <http://127.0.0.1:8000/docs>.
- Logs and PID files: `artifacts/run/api.log`, `artifacts/run/dashboard.log`, `*.pid`.
- `dev` builds the host controller first if needed. It is `BLOCKED` if the dashboard
  packages are not installed.

The banner at the top of the dashboard shows the data source. With the default setup it
reads "Host controller — portable build, NOT QNX, not real-time". Only if the API was
started with `TAZYN_QNX_GATEWAY=<host>:<port>` and the gateway answers with
`platform=qnx` does it read "QNX 8.0 target controller (lab)". That path has not yet been
verified against a real QNX target ([../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md)).

### Alternative: Docker Compose

```bash
docker compose -f infrastructure/docker/compose.yaml up --build
```

This builds the host controller with GCC on Ubuntu 24.04 (and runs its `ctest` during the
image build), then serves the API on `127.0.0.1:8000` and the dashboard through nginx on
<http://127.0.0.1:5310>. Ports are published on loopback only. It contains no QNX
component. Details: [../architecture/DEPLOYMENT_MODEL.md](../architecture/DEPLOYMENT_MODEL.md).

## Scenarios and benchmarks

```bash
python tools/tazyn.py sim                                        # list scenarios
python tools/tazyn.py sim s2-unequal-demand                      # default strategy: queue-weighted
python tools/tazyn.py sim s2-unequal-demand --strategy fixed-time
python tools/tazyn.py sim s6-invalid-recommendation --json       # full result as JSON
python tools/tazyn.py bench s2-unequal-demand                    # all strategies declared by the scenario
python tools/tazyn.py bench --all                                # every scenario
```

`sim` exits 1 if any declared safety property fails. `bench` writes
`artifacts/benchmarks/<scenario>-seed<seed>.{json,md,csv}` (git-ignored). All results are
**modeled** (internal point-queue simulator), not real-world measurements. Scenario and
metric definitions: [../hackathon/DEMO_SCENARIOS.md](../hackathon/DEMO_SCENARIOS.md).

## All commands

| Command | Does |
|---|---|
| `doctor` | Readiness audit (tools, build state, QNX environment, `/dev/kvm` + QEMU on Linux) |
| `bootstrap` | `uv sync --all-packages`, `npm ci` (or `npm install` without a lockfile) |
| `build` | Host CMake/Ninja build of `edge/qnx-controller` into `build/host` |
| `test` | `build`, `ctest`, `uv run pytest -rs [args]`, `npm test`, plus the QNX on-target status line |
| `lint` | `ruff check`, `ruff format --check`, schema freshness check, `eslint`, `tsc` |
| `sim`, `bench` | Scenario runs / benchmarks (builds the host controller if missing) |
| `dev`, `stop`, `health` | Local API + dashboard |
| `qnx-build`, `qnx-deploy <ip>` | QNX cross-build and on-target tests ([../qnx/QNX_BUILD.md](../qnx/QNX_BUILD.md)) |

Next: [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) · [TESTING.md](TESTING.md) ·
[TROUBLESHOOTING.md](TROUBLESHOOTING.md)
