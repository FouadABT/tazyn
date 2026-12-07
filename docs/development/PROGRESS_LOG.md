# Engineering progress log

Concise, chronological. Newest last. Times are approximate (UTC dates).

## 2026-12-05 — Phase 0: discovery
- Audited the machine ([ENVIRONMENT_AUDIT](ENVIRONMENT_AUDIT.md)): Windows 11, Docker, clang 22, MSVC 14.51, Python 3.12,
  Node 22, uv. **No QNX SDP, no QEMU, no Ubuntu host, no CMake/Ninja on PATH, no gh.**
- Read official QNX pages (getqnx, SDP 8.0 quick start, QSTI-QEMU, library reference for every API used, qcc).
  Devpost pages returned HTTP 403 → hackathon rules unverified.
- Read current Claude Code docs (sub-agents, skills, hooks, settings, permissions, MCP, memory).

## 2026-12-05/06 — Phase 1–3: foundation and vertical slice
- `git init -b main`; Apache-2.0 licence fetched from apache.org.
- Portable C++20 controller core (FSM, validation, watchdog, emergency preemption, audit, wire protocol v1) with host
  front-end; QNX front-end (SCHED_FIFO loop, `name_attach`/`MsgReceive` server, TCP gateway, CLI) written against docs.
- uv workspace (contracts, simulator, wire adapters, optimizer, orchestrator, API); CMake + Ninja installed into `.venv`.
- Cross-language golden session for the wire protocol. **It caught a real bug:** the controller emitted values containing
  `=`, which its own grammar forbids → fixed, plus a grammar self-check on every outbound line.
- Six scenarios, independent Python safety monitor, benchmark runner. First results: adaptive strongly better under
  imbalance, slightly **worse** under balanced demand (recorded, not tuned away).
- Dashboard (React/TS/Vite/Tailwind/Radix): Overview, Digital Twin, Optimization, Safety & Diagnostics, Benchmarks;
  always-visible provenance banner. Verified visually with headless Edge screenshots.
- Screenshot review exposed an optimizer startup artefact (rate estimate from a few seconds of data → 47 s green):
  fixed by ramping observation confidence with detector coverage.

## 2026-12-06 — Phase 2: Claude Code workspace
- `CLAUDE.md` (imports `AGENTS.md`), 8 agents, 8 skills, `PreToolUse`/`PostToolUse` hooks (tested: force-push blocked,
  planted fake token detected), permission rules (commit/push ask; `.env`/keys unreadable).
- CI (hygiene, C++ matrix gcc/clang/msvc, QNX preflight, Python, dashboard), security workflow (gitleaks, pip-audit,
  npm audit), manual self-hosted `qnx-build` workflow, Dependabot, templates. Docker multi-stage build + compose.

## 2026-12-06 — Phase 4: verification and independent review
- Three documentation agents wrote architecture/ADR, safety/product and QNX/developer docs **from the code** and
  reported discrepancies. Findings fixed in code:
  - **Safety:** a late evaluation could replay transitions in the past, so a yellow/all-red appeared in the audit log
    but was never displayed. Fixed: at most one transition per evaluation, effective when displayed;
    `LATE_EVALUATION` audit event; displayed-sequence checks added to the C++ fuzz test and Python monitor.
  - **Safety:** mode stayed `ADAPTIVE` after plan expiry while heartbeats continued → now FALLBACK.
  - **Security:** gateway `QUIT` filter bypassable with a leading space → filter on the parsed verb.
  - Gateway string literal broken (would not compile) → fixed; QNX preflight (stub-header syntax check) added to CI.
  - QNX reply could drop its terminal line on large backlogs → always terminal + `EVENTS_TRUNCATED`.
  - Empty `reason` produced an invalid wire line; duplicate config keys accepted; event loss silent → all fixed.
  - API could not reach a QNX controller → `TAZYN_QNX_GATEWAY` + realtime runner fixes (unverified on real QNX).
- Encoding lesson: Python `read_text()` defaults to cp1252 on Windows; always pass `encoding="utf-8"` (now in CLAUDE.md).

## Next
See the continuation plan in [QUALITY_STATUS](QUALITY_STATUS.md#next-actions).
