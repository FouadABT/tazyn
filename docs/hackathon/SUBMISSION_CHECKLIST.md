# Hackathon submission checklist

**Entry:** "TAZYN Flow — Real-Time Adaptive Traffic Intelligence Powered by QNX"
**Category:** Automotive & Mobility
**Deadline:** December 15, 2026, 2:00 PM EST

> **Rules not verified.** <https://qnx.devpost.com/> and <https://qnx.devpost.com/rules>
> returned HTTP 403 to automated fetches. The requirements below come from the **project
> brief**. **Verify every one against the official rules** before submitting. A human
> must read the rules page in a browser.

Status values: `DONE`, `IN PROGRESS`, `BLOCKED (<reason>)`, `NOT STARTED`.
Last updated: 2026-12-06.

| # | Requirement (per project brief; verify against official rules) | Status | Evidence | Owner |
|---|---|---|---|---|
| 1 | Devpost rules read and checked by a human | BLOCKED (403 for automated fetch; must be read manually) | — | Maintainer |
| 2 | Public open-source repository | NOT STARTED (needs maintainer approval; local repo has no commits and no remote) | — | Maintainer |
| 3 | Open-source license | DONE: Apache-2.0 | [LICENSE](../../LICENSE), [NOTICE](../../NOTICE), `license` in `pyproject.toml` and `apps/command-center/package.json` | Maintainer |
| 4 | Reproducible QNX build instructions | IN PROGRESS (written, never run on a real SDP) | [QNX_SETUP.md](../qnx/QNX_SETUP.md), [QNX_BUILD.md](../qnx/QNX_BUILD.md), [QNX_QEMU.md](../qnx/QNX_QEMU.md) | `qnx-engineer` + Maintainer |
| 5 | QNX build succeeds | BLOCKED (QNX SDP 8.0 not installed). The host-GCC preflight syntax check passes for all three QNX sources, but it is **not** a QNX build | [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) E1–E2 | Maintainer (install SDP) |
| 6 | Genuine QNX execution evidence | BLOCKED (no SDK, no QNX target; needs an Ubuntu x86_64 host for QEMU) | [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) E3–E8 | Maintainer + `qnx-engineer` |
| 7 | Working prototype | DONE **on host only**: portable controller, simulator, optimizer, API and dashboard run on Windows; the controller also builds and passes `ctest` with Linux GCC in Docker. QNX prototype BLOCKED (see 5–6). | `python tools/tazyn.py test`; [../development/GETTING_STARTED.md](../development/GETTING_STARTED.md) | `test-engineer` |
| 8 | Dashboard connected to the QNX controller | IN PROGRESS (code path exists: the live API session connects to `tazyn-gateway` when `TAZYN_QNX_GATEWAY=host:port` is set; **not yet verified against a real QNX target**, BLOCKED on 5–6) | `services/city-api/src/tazyn_api/live.py`, `tazyn_orchestrator.runner.open_qnx_gateway` | `system-architect` + `frontend-engineer` |
| 9 | Architecture explanation | IN PROGRESS | [../architecture/SYSTEM_OVERVIEW.md](../architecture/SYSTEM_OVERVIEW.md) and `docs/architecture/` | `technical-documentation-engineer` |
| 10 | Reproducible demo scenarios | DONE (six seeded scenarios with declared safety properties) | [DEMO_SCENARIOS.md](DEMO_SCENARIOS.md), `simulations/scenarios/*.toml`, `tests/integration/test_scenarios.py` | `traffic-simulation-engineer` |
| 11 | Safety demonstrations (invalid recommendation rejected, optimizer loss → FALLBACK, emergency priority) | DONE on host (scenarios s4–s6 and fault-injection tests); not yet shown on QNX | [DEMO_SCENARIOS.md](DEMO_SCENARIOS.md), [../safety/SAFETY_BOUNDARIES.md](../safety/SAFETY_BOUNDARIES.md), `tests/fault-injection/` | `security-safety-reviewer` |
| 12 | Benchmarks fixed-time vs adaptive | DONE, **modeled** (internal point-queue simulator; not real-world data) | `python tools/tazyn.py bench --all` → `artifacts/benchmarks/` (git-ignored) | `ai-optimization-engineer` |
| 13 | Public YouTube demo video, under 3 minutes | NOT STARTED | [DEMO_VIDEO_PLAN.md](DEMO_VIDEO_PLAN.md) | Maintainer |
| 14 | QNX evidence captured for submission/video | BLOCKED (depends on 5–6) | [EVIDENCE_CHECKLIST.md](EVIDENCE_CHECKLIST.md) | Maintainer |
| 15 | All material in English | IN PROGRESS (repository docs are English; Devpost text and video not written yet) | — | `technical-documentation-engineer` |
| 16 | Devpost submission form filled and submitted before the deadline | NOT STARTED | — | Maintainer |
| 17 | No secrets, license keys or QNX SDK files in the public repo | IN PROGRESS (`.gitignore` covers them; run a secret scan before going public) | `.gitignore`; `gitleaks` (optional, see `doctor`) | `security-safety-reviewer` |

## Critical path

1. Read the official rules (row 1). Adjust this table.
2. Get an Ubuntu 22.04/24.04 x86_64 host, install SDP 8.0 and the QEMU image (rows 5–6).
3. `qnx-build` → `qnx-deploy` → review and record evidence (rows 5, 6, 14).
4. If the video is to show the dashboard driven by the QNX controller (row 8), start the
   API with `TAZYN_QNX_GATEWAY=<guest-ip>:7300` and verify that path on the target first.
   Otherwise the video must say clearly that the dashboard runs the host controller.
5. Record the video (row 13), publish the repo (row 2) with maintainer approval, submit (row 16).

Use the `devpost-check` and `release-readiness` skills before submitting.
