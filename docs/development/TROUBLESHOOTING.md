# Troubleshooting

Run `python tools/tazyn.py doctor` first. Most problems show up there.

## Port 5310 already in use

The dashboard's Vite config uses `port: 5310` with `strictPort: true`, so Vite **exits**
instead of picking another port. `dev` reports "started", but `artifacts/run/dashboard.log`
shows the error.

```bash
python tools/tazyn.py stop                     # stops processes started by `dev`
```

```powershell
# Windows: find what holds the port
Get-NetTCPConnection -LocalPort 5310 | Select-Object OwningProcess
```

```bash
# Linux
ss -ltnp | grep 5310
```

Port 8000 (API) works the same way; see `artifacts/run/api.log`.

## Dashboard does not load / no live data

- Open <http://127.0.0.1:5310>, not `http://localhost:5310`. Vite binds to `127.0.0.1`
  only, and `localhost` may resolve to IPv6 `::1`.
- Use a current Edge or Chrome. Other browsers have not been checked.
- `/api` and `/ws` are proxied to `127.0.0.1:8000`. If the API is down, run
  `python tools/tazyn.py health` and check `artifacts/run/api.log`.
- Starting a session returns HTTP 503 if the host controller binary is missing (next section).

## Host controller binary not found

Message: `host controller binary not found (.../build/host/tazyn-controller-host[.exe]). Build it with: python tools/tazyn.py build`.

- Run `python tools/tazyn.py build`.
- The binary is looked for in `build/host/` and `build/host/Release/`. To use a binary
  elsewhere, set `TAZYN_CONTROLLER_BIN=<path>`.
- pytest skips `needs_controller` tests with reason `BLOCKED (environment): ...`. Those
  are not passes.

## `cmake` / `ninja` not found

`build` says `BLOCKED: cmake not found — run python tools/tazyn.py bootstrap first`.
`bootstrap` installs both into `.venv` (dev dependency group). The task runner looks in
`.venv/Scripts` (Windows) or `.venv/bin` before `PATH`.

If CMake cannot find a C++ compiler: on Windows install LLVM clang (the build uses
`clang++` when present) with the MSVC build tools/libraries, or set `CXX`. If you change
the compiler, delete `build/host/CMakeCache.txt`. The compiler is only passed on the
first configure.

## Windows line endings (CRLF)

`.gitattributes` normalises text to LF (`* text=auto eol=lf`, `.bat`/`.cmd` stay CRLF).
CRLF matters because:

- the golden fixture `golden_session.txt` is **byte-compared**, and
- `edge/qnx-tests/*.sh` run under `sh` on the QNX target, where a CRLF script fails.

If files were checked out before `.gitattributes` existed, or an editor wrote CRLF:

```bash
git add --renormalize .
git status          # review, then re-checkout the affected files if needed
```

`.editorconfig` also sets `end_of_line = lf`.

## uv uses the wrong Python

The repo pins Python **3.12** in `.python-version`, and `pyproject.toml` requires `>=3.12`.

```bash
uv python install 3.12
uv run python --version        # must print 3.12.x
```

If `.venv` was created with another interpreter, delete `.venv` and run
`python tools/tazyn.py bootstrap` again.

## QNX environment not sourced (exit code 3)

`qnx-build` / `qnx-deploy` print
`BLOCKED: QNX SDP 8.0 environment not active (missing: QNX_HOST, QNX_TARGET, qcc on PATH)`
and exit **3**. This is an environment blocker, **not** a QNX build result.

```bash
source ~/qnx800/qnxsdp-env.sh      # Linux (or <base>\qnxsdp-env.bat on Windows)
python tools/tazyn.py doctor       # "QNX 8.0 environment" must show OK
```

The CMake toolchain file stops with a `FATAL_ERROR` for the same reason if
`QNX_HOST`/`QNX_TARGET` are unset. `qnx-deploy` is always `BLOCKED` on Windows because it
needs a POSIX shell with `ssh`/`scp`. More: [../qnx/QNX_SETUP.md](../qnx/QNX_SETUP.md),
[../qnx/QNX_QEMU.md](../qnx/QNX_QEMU.md#8-troubleshooting).

## Golden mismatch

`test_golden.py` or ctest `controller.wire` (`golden_session_matches`) fails.

1. Did you mean to change the protocol or controller behaviour? If **not**, the code has
   a regression. Fix it.
2. If yes, regenerate and review:
   `python tools/tazyn.py build && python tools/regen_golden.py`, then
   `git diff packages/event-schemas/wire/v1/golden_session.txt` line by line
   ([DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md#golden-wire-protocol-fixture)).
3. Also check line endings (CRLF section above).

## Schemas stale

`lint` fails at `python -m tazyn_contracts.schemas --check`. A contract in
`packages/domain-contracts` changed without regenerating:

```bash
uv run python -m tazyn_contracts.schemas
git diff packages/event-schemas/json/
```

Commit the regenerated schemas with the contract change.

## Vitest: "Vitest failed to find the current suite" / "reading 'config'" (Windows)

Every test file fails before running, even a trivial one. Cause (seen 2026-12-06): the shell's working directory
uses a lowercase drive letter (`c:\...`, e.g. from an editor terminal), so Vitest loads its own runner twice
under two path spellings. Run from an uppercase path, or through the task runner:

```powershell
Set-Location 'C:\Users\<you>\...\Tazyn\apps\command-center'; npx vitest run
python tools/tazyn.py test
```

## City twin (SUMO)

- First `uv sync` downloads Eclipse SUMO (~430 MB installed); later runs reuse it.
- `python tools/tazyn.py city build taza` rebuilds `artifacts/city/taza/` (≈ 15 s). The dashboard City tab
  builds it on first use if missing.
- Generated trips are cached per run window in `artifacts/city/taza/run-hAA-BB/`; delete that folder to
  regenerate after changing `[demand]` in `simulations/cities/taza/city.toml`.
- `traci.exceptions.FatalTraCIError` in the City tab usually means SUMO exited; see `sumo-baseline.log` /
  the run folder for SUMO's own message.
