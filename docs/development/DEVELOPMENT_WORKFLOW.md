# Development workflow

Short rules for humans and coding agents. See also [../../CONTRIBUTING.md](../../CONTRIBUTING.md).

## Branches

- `main` is protected and always releasable. No direct pushes, and changes land through
  pull requests. Branch protection is turned on in GitHub once the public repository
  exists. As of 2026-12-06 the local repo has no commits and no remote.
- Work on short-lived branches: `feat/<topic>`, `fix/<topic>` (also `docs/<topic>`,
  `test/<topic>`, `chore/<topic>`).
- Never force-push shared branches. The project's Claude Code hook blocks
  `git push --force` from agent sessions.

## Commits: Conventional Commits

```text
<type>(<scope>): <imperative summary>

feat(controller): reject recommendations with clock skew beyond max_clock_skew_ms
fix(optimizer): withhold proposal when any approach detector has failed
docs(qnx): add first-build checklist
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`.
Scopes: `controller`, `qnx`, `wire`, `contracts`, `sim`, `optimizer`, `orchestrator`,
`api`, `dashboard`, `ci`, `docs`.

## Pull request checklist

- [ ] `python tools/tazyn.py lint` passes.
- [ ] `python tools/tazyn.py test` passes. Paste the summary block, including any `BLOCKED` lines.
- [ ] New behaviour has tests. Safety-relevant behaviour has a property or fault-injection test.
- [ ] Changes to `edge/qnx-controller`, the wire protocol, or the optimizer/controller
      boundary have a safety review (`security-safety-reviewer` agent / `safety-audit` skill).
- [ ] Golden fixture or JSON schemas changed only on purpose, with the diff reviewed (see below).
- [ ] Docs updated in the same PR.
- [ ] No secrets, QNX SDK/license/image files, binaries or large datasets.
- [ ] Any claim about QNX execution or performance links to evidence in
      [../qnx/QNX_VALIDATION.md](../qnx/QNX_VALIDATION.md). Host results are never presented as QNX.

## Architecture Decision Records

A structural decision needs an ADR. That covers a new module or service, a new external
dependency, a cross-component interface, a change to the safety boundary, or a change of
simulation engine.

1. Copy the latest ADR in `docs/decisions/` and name it `ADR-NNNN-<short-slug>.md` with
   the next number.
2. Fill in context, decision, alternatives considered, consequences and status (`Proposed`).
3. Open it in the same PR as the change, or before it. The `system-architect` agent and
   the `architecture-review` skill can draft and check it.
4. Set the status to `Accepted` when merged. Never rewrite an accepted ADR. Supersede it
   with a new one.

## Golden wire-protocol fixture

`packages/event-schemas/wire/v1/golden_session.txt` is the cross-language contract. It is
byte-compared by `edge/qnx-controller/tests/test_wire.cpp` (C++) and
`edge/protocol-adapters/tests/test_golden.py` (Python).

Regenerate it **only** for an intentional protocol or controller-behaviour change:

```bash
python tools/tazyn.py build
python tools/regen_golden.py            # optional arg: path to tazyn-controller-host
git diff packages/event-schemas/wire/v1/golden_session.txt
```

Review the diff **line by line** and explain every changed line in the PR. If a golden
test fails and you did not mean to change behaviour, fix the code, not the fixture.

## JSON schemas

`packages/event-schemas/json/*.schema.json` are generated from the Pydantic contracts in
`packages/domain-contracts`:

```bash
uv run python -m tazyn_contracts.schemas            # regenerate
uv run python -m tazyn_contracts.schemas --check    # fails if committed schemas are stale (part of `lint`)
```

Commit the regenerated schemas together with the contract change.

## Claude Code agents and skills

The repository ships project agents in `.claude/agents/` and skills in `.claude/skills/`.
Permissions and hooks are in `.claude/settings.json`: a pre-Bash guard and a post-edit
check. `git commit`/`git push` always ask first.

Agents (delegate by name):

| Agent | Use for |
|---|---|
| `system-architect` | Boundaries, dependencies, ADRs, changes spanning `edge/`, `services/`, `packages/`, `apps/` |
| `qnx-engineer` | `edge/qnx-controller`, `edge/qnx-tests`, qcc/q++, scheduling, native IPC, QEMU |
| `traffic-simulation-engineer` | Scenarios, `packages/simulation-core`, reproducibility |
| `ai-optimization-engineer` | `services/traffic-optimizer` strategies and evaluation (never actuation) |
| `frontend-engineer` | `apps/command-center` dashboard |
| `security-safety-reviewer` | Safety invariants, command validation, threat model, secrets, dependencies |
| `test-engineer` | ctest / pytest / vitest, property and fault-injection tests, benchmarks |
| `technical-documentation-engineer` | Docs, ADR formatting, hackathon material |

Skills (invoke as `/<name>`):

| Skill | Use for |
|---|---|
| `architecture-review` | Check a change against module boundaries, safety boundary and ADRs |
| `qnx-build-check` | Check whether a genuine QNX build/on-target test can run, run it, record evidence |
| `traffic-scenario` | Create or modify a scenario and verify it loads, runs and passes its safety properties |
| `safety-audit` | Audit against the safety invariants and run safety-relevant suites |
| `benchmark-traffic` | Fixed-time vs adaptive benchmark with provenance |
| `run-demo` | Start/stop API + dashboard with a chosen scenario |
| `devpost-check` | Check the submission against the official rules and project checklist |
| `release-readiness` | Run every available quality gate before a tag, public push or submission |

Agents follow the same rules as humans: no fabricated results, `BLOCKED` is not `PASS`,
and nothing is committed or pushed without the maintainer's approval.
