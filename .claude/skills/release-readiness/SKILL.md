---
name: release-readiness
description: Decide whether the current revision is ready to tag, publish or submit - runs every available quality gate and reports executed/not-executed, pass/fail, command, environment and evidence location. Use before a release, a public push or the hackathon submission.
allowed-tools: Read Grep Glob Bash
---
# Release readiness

**Trigger:** before tagging, publishing or submitting. **Scope:** whole repository. Never pushes or publishes anything.

## Steps
1. `git status --short` must be clean; note the revision (`git rev-parse --short HEAD`).
2. `python tools/tazyn.py lint` (ruff, format, schema freshness, eslint, tsc).
3. `python tools/tazyn.py test` (ctest host, pytest, vitest; QNX reported separately).
4. `cd apps/command-center && npm run build`.
5. `python tools/tazyn.py bench --all` and confirm every safety property PASS.
6. Secret and artifact hygiene: `gitleaks detect --no-banner` (if installed); `git ls-files | grep -Ei "qnx800|\.qlic|\.ifs|\.env$"` must be empty.
7. QNX evidence: read docs/qnx/QNX_VALIDATION.md; QNX build/run is either PASS with evidence paths or BLOCKED.
8. Update docs/development/QUALITY_STATUS.md with the results.

## Output
QUALITY_STATUS-style table: check, executed (yes/no), result, command, environment, evidence. Verdict READY / NOT READY with blocking items. Publishing (git push, gh repo create) requires explicit user approval - ask, never do it automatically.
