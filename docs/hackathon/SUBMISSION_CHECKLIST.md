# Hackathon submission checklist

**Entry:** "TAZYN Flow — Real-Time Adaptive Traffic Intelligence Powered by QNX"
**Category:** Automotive & Mobility
**Deadline:** December 15, 2026, 2:00 PM Eastern Time (19:00 UTC). No edits after the deadline.

> **Rules verified 2026-12-07** from the official rules text (<https://qnx.devpost.com/rules>), copied by
> the maintainer from a browser (the page refuses automated fetches). Sponsor: BlackBerry Ltd (QNX).
> Administrator: Devpost. If the rules change, Devpost posts the amended text; re-check before submitting.

### Official rules summary

- **Dates:** submissions Nov 2, 2026 11:00 ET → **Dec 15, 2026 14:00 ET**. Judging and community voting
  Jan 15 → Jan 29, 2027 17:00 ET. Winners announced on or around Feb 4, 2027.
- **Eligibility:** 18+, individuals, teams or organisations; excludes residents of countries where US or
  local law prohibits participation (e.g. Brazil, Russia, Crimea, Cuba, Iran, North Korea, OFAC-sanctioned
  countries), sponsor/administrator staff and families, judges. Projects built with financial or
  preferential support (funding, contract, **commercial** licence) from the sponsor are excluded; the free
  non-commercial QNX Everywhere licence is the intended route.
- **Project:** a working project that runs on or targets **QNX 8.0**, on any QNX-supported target
  **including QEMU**; new between Nov 2 and Dec 15, 2026 (our first commit is 2026-12-06). It must install
  and run consistently and **work as shown in the video and described in the text**.
- **Category (one):** Robotics & Medical; **Automotive & Mobility** ("software-defined vehicle and other
  mobility applications", ours); Low-level Software; Developer Tooling & Host Tools; Open-Source
  Contribution & Ports.
- **Third-party SDKs, APIs, data:** allowed if we are authorised under their terms (OpenStreetMap ODbL
  attribution, Eclipse SUMO EPL-2.0, Anthropic API terms). Open-source use is allowed if we comply with the
  licences and build on top of them.
- **Submission:** public GitHub/GitLab/Bitbucket repo with all source, assets and instructions; open-source
  licence detected in the About section; the repo must show the project **genuinely builds for or runs on
  QNX 8.0**; build/run instructions naming **QNX version, target (hardware or QEMU) and toolchain**; text
  description of features; **Evidence of QNX use** naming the relevant files, functions, output or demo.
- **Video:** under 3 minutes (judges need not watch beyond); footage of the project **functioning on the
  device it was built for**; public on YouTube; **no third-party trademarks, copyrighted music or other
  material** without permission. All material in English.
- **Testing:** the project must be free and unrestricted for the sponsor, administrator and judges until
  the judging period ends. Judges may judge from the description, images and video alone.
- **Judging:** Stage 1 pass/fail (fits theme, reasonably uses the required SDK). Stage 2, four equally
  weighted criteria: **Technological Implementation**, **Design** ("complete, coherent product experience
  not just a technical proof of concept"), **Potential Impact** ("why a real-time foundation like QNX is
  the right choice"), **Innovation & AI Creativity**. Ties are broken criterion by criterion in that order.
  Evaluation may use expert panels, peer review and **automated AI-driven analysis**.
- **Prizes:** Grand $10,000 (+ podcast episode, coffee chat with the QNX CEO); Best of each category $4,000
  (+ coffee chat with a QNX senior executive); each category runner-up $2,000; 3 honourable mentions
  $1,000; bonus prizes **Best Codelab/Tutorial** $3,500 (a QNX 8.0 how-to written in the period; URL in
  the form; need not relate to the project) and **Best Use of QNX-specific Technologies** $3,500 (native
  message passing, resource managers, microkernel architecture, boot customisation, real-time services,
  security policies); Community Choice (feature + swag). A project can win at most **one overall prize,
  one bonus prize and Community Choice**. Winners complete affidavits and tax forms (W-8BEN outside the US)
  within 10 business days; fees and taxes are the winner's.
- **Multiple submissions** are allowed if each is substantially different.
- **Ambiguity:** questions about the rules must be sent in writing before the deadline (support@devpost.com).
- **QNX licence caution (separate from the rules):** a third-party quote of the QNX Non-Commercial
  Development License restricts publishing "the results of any performance or functional evaluation of the
  Software" without written approval. Check the current licence text before publishing timing numbers
  measured on QNX (row 18).

Status values: `DONE`, `IN PROGRESS`, `BLOCKED (<reason>)`, `NOT STARTED`.
Last updated: 2026-12-07.

| # | Requirement (official rules, verified 2026-12-07) | Status | Evidence | Owner |
|---|---|---|---|---|
| 0 | Registered on Devpost ("Join hackathon") | NOT STARTED (the maintainer's page still showed the "Join hackathon" button on 2026-12-07) | — | Maintainer |
| 1 | Devpost rules read and checked by a human | DONE 2026-12-07 (maintainer supplied the official text) | summary above | Maintainer |
| 2 | Public open-source repository | IN PROGRESS: `github.com/FouadABT/tazyn` created by the maintainer 2026-12-07 (**private**) and pushed. Switch to public before submitting (planned Dec 11), then confirm the Apache-2.0 licence shows in the About section | — | Maintainer |
| 3 | Open-source license | DONE: Apache-2.0 | [LICENSE](../../LICENSE), [NOTICE](../../NOTICE), `license` in `pyproject.toml` and `apps/command-center/package.json` | Maintainer |
| 4 | Reproducible QNX build instructions naming QNX version, target and toolchain | IN PROGRESS (followed successfully on 2026-12-06 with SDP 8.0 + QEMU under WSL2; README needs a short version stating "QNX SDP 8.0, QEMU x86_64 target, qcc 12.2.0 `gcc_ntox86_64`") | [QNX_SETUP.md](../qnx/QNX_SETUP.md), [QNX_BUILD.md](../qnx/QNX_BUILD.md), [QNX_QEMU.md](../qnx/QNX_QEMU.md) | `qnx-engineer` + Maintainer |
| 5 | QNX build succeeds | DONE 2026-12-06: qcc 12.2.0 / SDP 8.0, all targets with `-Werror` (QNX_VALIDATION E1–E2). Compile only; on-target run is row 6 | [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) E1–E2 | Maintainer (install SDP) |
| 6 | Genuine QNX execution evidence | DONE 2026-12-06 on the QNX 8.0 QEMU quick-start target (virtual, KVM): 38/38 tests, SCHED_FIFO, IPC, 0 deadline misses in 60 s, gateway TCP | [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) E3–E8 | Maintainer + `qnx-engineer` |
| 7 | Working prototype | DONE: host (Windows, Linux GCC) and QNX 8.0 QEMU target (rows 5–6, 8). Since 2026-12-08 the Taza city twin's 5 smart crossroads are decided by TAZYN controllers (host build; ADR-0012); on the QNX target: **done 2026-12-11 (E10)**, 11 min at 1×, 0 monitor violations. | `python tools/tazyn.py test`; [../development/GETTING_STARTED.md](../development/GETTING_STARTED.md) | `test-engineer` |
| 8 | Dashboard connected to the QNX controller | DONE 2026-12-06 (E9): API in WSL with `TAZYN_QNX_GATEWAY=<guest-ip>:7300`, banner "QNX 8.0 target controller (lab)", ADAPTIVE, 0 monitor violations. Open UI items: speed slider shows ×4 though realtime runs at 1×; QNX STATS not shown on the dashboard | `services/city-api/src/tazyn_api/live.py`, `tazyn_orchestrator.runner.open_qnx_gateway` | `system-architect` + `frontend-engineer` |
| 9 | Architecture explanation | IN PROGRESS | [../architecture/SYSTEM_OVERVIEW.md](../architecture/SYSTEM_OVERVIEW.md) and `docs/architecture/` | `technical-documentation-engineer` |
| 10 | Reproducible demo scenarios | DONE (six seeded scenarios with declared safety properties) | [DEMO_SCENARIOS.md](DEMO_SCENARIOS.md), `simulations/scenarios/*.toml`, `tests/integration/test_scenarios.py` | `traffic-simulation-engineer` |
| 11 | Safety demonstrations (invalid recommendation rejected, optimizer loss → FALLBACK, emergency priority) | DONE on host (scenarios s4–s6 and fault-injection tests); not yet shown on QNX | [DEMO_SCENARIOS.md](DEMO_SCENARIOS.md), [../safety/SAFETY_BOUNDARIES.md](../safety/SAFETY_BOUNDARIES.md), `tests/fault-injection/` | `security-safety-reviewer` |
| 12 | Benchmarks fixed-time vs adaptive | DONE, **modeled** (internal point-queue simulator; not real-world data) | `python tools/tazyn.py bench --all` → `artifacts/benchmarks/` (git-ignored) | `ai-optimization-engineer` |
| 13 | Public YouTube demo video, under 3 minutes | NOT STARTED | [DEMO_VIDEO_PLAN.md](DEMO_VIDEO_PLAN.md) | Maintainer |
| 14 | QNX evidence captured for submission/video | IN PROGRESS — logs and screenshots captured (`docs/qnx/evidence/2026-12-06_*`); screen recording for the video not yet made | [EVIDENCE_CHECKLIST.md](EVIDENCE_CHECKLIST.md) | Maintainer |
| 15 | All material in English | IN PROGRESS (repository docs are English; Devpost text and video not written yet) | — | `technical-documentation-engineer` |
| 16 | Devpost submission form filled and submitted before the deadline | NOT STARTED | — | Maintainer |
| 17 | No secrets, license keys or QNX SDK files in the public repo | IN PROGRESS (`.gitignore` covers them; run a secret scan before going public) | `.gitignore`; `gitleaks` (optional, see `doctor`) | `security-safety-reviewer` |
| 18 | QNX licence allows publishing our on-target timing numbers | NOT STARTED (read the current Non-Commercial licence §4.6; if unclear, ask QNX or publish pass/fail results only) | `docs/qnx/evidence/` | Maintainer |
| 19 | Devpost description names the QNX proof (files, functions, logs) | NOT STARTED | `edge/qnx-controller/qnx/`, [QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md) | `technical-documentation-engineer` |
| 20 | Bonus: Best Use of QNX-specific Technologies (message passing, SCHED_FIFO, optional resource manager) | IN PROGRESS | `controller_qnx.cpp`, `gateway_qnx.cpp` | `qnx-engineer` |
| 21 | Bonus: Best Codelab/Tutorial (e.g. "QNX 8.0 QEMU target under WSL2") | NOT STARTED | — | `technical-documentation-engineer` |
| 22 | Video avoids third-party trademarks/logos and copyrighted music (record full-screen, no browser/OS chrome, no vendor logos) | NOT STARTED | — | Maintainer |
| 23 | Everything shown in the video works from the public repo ("function as depicted") | NOT STARTED | — | `test-engineer` |
| 24 | Judges can test without paying: AI agents stay optional; everything else runs without an API key | DONE (the dashboard shows a hint and keeps working when no key is set); document in the README | `services/city-agents/`, `.env.example` | Maintainer |
| 25 | Third-party terms honoured (OSM ODbL attribution, SUMO EPL-2.0, Anthropic terms, QNX licence) | IN PROGRESS | [NOTICE](../../NOTICE), `simulations/cities/README.md` | `security-safety-reviewer` |

## Critical path

1. Read the official rules (row 1). Adjust this table.
2. Install SDP 8.0 and the QEMU image into the prepared WSL2 Ubuntu 24.04 lab host
   ([QNX_SETUP.md](../qnx/QNX_SETUP.md#installing-into-the-wsl2-distribution-maintainer-30-min)); fall back to a native
   Ubuntu machine if the image does not run under WSL2 (rows 5–6).
3. `qnx-build` → `qnx-deploy` → review and record evidence (rows 5, 6, 14).
4. If the video is to show the dashboard driven by the QNX controller (row 8), start the
   API with `TAZYN_QNX_GATEWAY=<guest-ip>:7300` and verify that path on the target first.
   Otherwise the video must say clearly that the dashboard runs the host controller.
5. Record the video (row 13), publish the repo (row 2) with maintainer approval, submit (row 16).

Use the `devpost-check` and `release-readiness` skills before submitting.
