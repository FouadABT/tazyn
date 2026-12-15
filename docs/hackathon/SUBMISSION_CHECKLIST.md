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
Updated December 15, 2026. External account, repository, video and submission statuses
require maintainer confirmation. Historical entries record the last known state.

| # | Requirement (official rules, verified 2026-12-07) | Status | Evidence | Owner |
|---|---|---|---|---|
| 0 | Registered on Devpost | IN PROGRESS — confirm registration. The join button was visible on December 7. | — | Maintainer |
| 1 | Devpost rules read and checked by a human | DONE 2026-12-07 (maintainer supplied the official text) | summary above | Maintainer |
| 2 | Public open-source repository | IN PROGRESS — the public `FouadABT/tazyn` revision checked was `ded3678`. The [local release](RELEASE.md) includes later work. Verify the final approved revision, signed-out access and licence detection. | — | Maintainer |
| 3 | Open-source license | DONE: Apache-2.0 | [LICENSE](../../LICENSE), [NOTICE](../../NOTICE), `license` in `pyproject.toml` and `apps/command-center/package.json` | Maintainer |
| 4 | Reproducible QNX build instructions | DONE — QNX SDP 8.0, QEMU x86_64, qcc 12.2.0 `gcc_ntox86_64` | [Setup](../qnx/QNX_SETUP.md), [build](../qnx/QNX_BUILD.md), [run](../qnx/QNX_QEMU.md) | QNX engineer |
| 5 | QNX build succeeds | DONE December 13 — 17/17 steps, four binaries identified and hashed. Warnings preserved. | [Cross-build record](../qnx/evidence/2026-12-13_qnx-check/build_and_hashes.txt) | QNX engineer |
| 6 | Genuine QNX execution evidence | DONE December 13 — QNX 8.0 QEMU, 39/39 tests, FIFO priority 30, native IPC, rejection codes, wake-up statistics and shutdown | [Target run](../qnx/evidence/2026-12-13_qnx-check/on_target.log) | QNX engineer |
| 7 | Working prototype | DONE: host (Windows, Linux GCC) and QNX 8.0 QEMU target (rows 5–6, 8). Since 2026-12-08 the Taza city twin's 5 smart crossroads are decided by TAZYN controllers (host build; ADR-0012); on the QNX target: **done 2026-12-11 (E10)**, 11 min at 1×, 0 monitor violations. Failure cases on the target (advice paused, link cut and restored, ambulance preemption): **done 2026-12-11 (E11 a–c)**. | `python tools/tazyn.py test`; [../development/GETTING_STARTED.md](../development/GETTING_STARTED.md) | `test-engineer` |
| 8 | Dashboard connected to QNX | DONE for the 3D operator map and [December 15 tabletop](../qnx/evidence/2026-12-15_tabletop/README.md). Five QNX controllers, ambulance follow view and single-junction fallback exercised. Timing issues remain open. Rehearse other staff views before filming. | [QNX validation](../qnx/QNX_VALIDATION.md), [demo shots](DEMO_VIDEO_PLAN.md#two-moments-to-capture-in-the-3d-city) | Frontend engineer |
| 9 | Architecture explanation | IN PROGRESS | [../architecture/SYSTEM_OVERVIEW.md](../architecture/SYSTEM_OVERVIEW.md) and `docs/architecture/` | `technical-documentation-engineer` |
| 10 | Reproducible demo scenarios | DONE (six seeded scenarios with declared safety properties) | [DEMO_SCENARIOS.md](DEMO_SCENARIOS.md), `simulations/scenarios/*.toml`, `tests/integration/test_scenarios.py` | `traffic-simulation-engineer` |
| 11 | Rejected advice, watchdog fallback and emergency priority | DONE — rejection codes on the target, fallback and simulated ambulance in the five-controller city | [Target transcript](../qnx/evidence/2026-12-13_qnx-check/on_target.log), [E11](../qnx/QNX_VALIDATION.md) | Safety reviewer |
| 12 | Benchmarks fixed-time vs adaptive | DONE, **modeled** (internal point-queue simulator; not real-world data) | `python tools/tazyn.py bench --all` → `artifacts/benchmarks/` (git-ignored) | `ai-optimization-engineer` |
| 13 | Public YouTube demo video, under 3 minutes | IN PROGRESS — earlier private English-captioned rehearsal in `artifacts/implementation/TAZYN.mp4`. Capture the updated RN29 screen and phone views and confirm the final cut. Review rights, final revision and timing disclosures before an authorized upload. | [DEMO_VIDEO_PLAN.md](DEMO_VIDEO_PLAN.md) | Maintainer |
| 14 | QNX evidence captured for submission/video | IN PROGRESS — logs and screenshots available. Record the selected revision and check each source label. | [Evidence checklist](EVIDENCE_CHECKLIST.md) | Maintainer |
| 15 | All material in English | IN PROGRESS — check final submission copy and narration | [Video script](DEMO_VIDEO_PLAN.md) | Documentation engineer |
| 16 | Devpost submission form filled and submitted before the deadline | NOT STARTED | — | Maintainer |
| 17 | No secrets, license keys or QNX SDK files in the public repo | IN PROGRESS — [package and scan](RELEASE.md) the selected tree and review its contents before publication | `.gitignore`; `gitleaks` (optional, see `doctor`) | `security-safety-reviewer` |
| 18 | QNX licence allows publishing our on-target timing numbers | NOT STARTED (read the current Non-Commercial licence §4.6; if unclear, ask QNX or publish pass/fail results only) | `docs/qnx/evidence/` | Maintainer |
| 19 | Devpost description names the QNX proof | IN PROGRESS — review the [draft below](#draft-evidence-of-qnx-use) against the filmed revision | [QNX validation](../qnx/QNX_VALIDATION.md) | Documentation engineer |
| 20 | Bonus: Best Use of QNX-specific Technologies (message passing, SCHED_FIFO, optional resource manager) | IN PROGRESS | `controller_qnx.cpp`, `gateway_qnx.cpp` | `qnx-engineer` |
| 21 | Bonus: Best Codelab/Tutorial (e.g. "QNX 8.0 QEMU target under WSL2") | NOT STARTED | — | `technical-documentation-engineer` |
| 22 | Video avoids third-party trademarks/logos and copyrighted music (record full-screen, no browser/OS chrome, no vendor logos) | NOT STARTED | — | Maintainer |
| 23 | Everything shown in the video works from the public repo ("function as depicted") | NOT STARTED | — | `test-engineer` |
| 24 | Judges can test without paying: AI agents stay optional; everything else runs without an API key | DONE (the dashboard shows a hint and keeps working when no key is set); document in the README | `services/city-agents/`, `.env.example` | Maintainer |
| 25 | Third-party terms honoured (OSM ODbL attribution, SUMO EPL-2.0, Anthropic terms, QNX licence) | IN PROGRESS | [NOTICE](../../NOTICE), `simulations/cities/README.md` | `security-safety-reviewer` |

## Critical path

1. Confirm registration, rights to publish the included media and technical results,
   and the exact final submission requirements.
2. Select a clean release revision including the city, recorder and evidence files.
   Check licence attribution, run the secret scan and verify that no SDK or target files are tracked.
3. Rehearse from a fresh checkout with [these commands](../qnx/QNX_QEMU.md#9-the-taza-city-on-the-qnx-target).
   Record the guest identity, build hashes and monitor results. Check every filmed feature.
4. Record the [four staff views](DEMO_VIDEO_PLAN.md). Mark modeled comparisons and the
   virtual target explicitly. Remove any feature that did not work during the rehearsal.
5. After maintainer approval, verify public access to the licensed source and English YouTube
   video, submit on Devpost and save the confirmation before the deadline.

## Draft evidence of QNX use

TAZYN Flow models traffic on a map of Taza, Morocco. Five QNX 8.0 controller
processes in an x86_64 QEMU guest decide the simulated signal aspects. The host runs
SUMO, the advisory optimizer, the API and the dashboard. Each controller owns its
state machine and can reject a recommendation or fall back when advice stops.

In [controller_qnx.cpp](../../edge/qnx-controller/qnx/controller_qnx.cpp),
`control_thread` requests `SCHED_FIFO` and sleeps against absolute monotonic
deadlines. `name_attach`, `MsgReceive` and `MsgReply` serve the local IPC channel.
A separate [gateway](../../edge/qnx-controller/qnx/gateway_qnx.cpp) accepts the
lab TCP connection and forwards valid requests using `MsgSend`. The controller
itself opens no network socket.

The [target transcript](../qnx/evidence/2026-12-13_qnx-check/on_target.log) shows
the guest, scheduling policy, executed tests and rejected recommendations.
The [validation index](../qnx/QNX_VALIDATION.md) links the five-controller
simulation, watchdog fallback, link recovery and simulated ambulance case.
The QEMU results describe a virtual lab. Traffic demand is modeled and no
field equipment is connected. This prototype has no safety certification.
