---
name: architecture-review
description: Review a proposed or completed change against TAZYN module boundaries, the safety boundary, dependency policy and ADRs. Use when a change adds a module, service, dependency or cross-component interface, or when asked for an architecture review.
argument-hint: "[path, branch or short description of the change]"
allowed-tools: Read Grep Glob Bash(git diff *) Bash(git log *)
---
# Architecture review

**Trigger:** new module/service/dependency, interface change, or an explicit request. **Scope:** the change named in `$ARGUMENTS` (default: `git diff main...HEAD`).

## Inputs
- The diff or paths to review.
- docs/architecture/MODULE_BOUNDARIES.md, docs/decisions/*.md, AGENTS.md principles.

## Steps
1. Collect the change: `git diff --stat main...HEAD` then read the changed files.
2. Map each changed file to its module and owner (MODULE_BOUNDARIES.md).
3. Check the dependency rule: only edge/qnx-controller decides aspects; optimizer -> controller only via the wire protocol; nothing imports services/city-api; apps talk to the API only.
4. Check interfaces: if the wire protocol, a contract or the telemetry frame changed, confirm all of: wire.cpp, tazyn_wire, golden session, JSON Schemas (`uv run python -m tazyn_contracts.schemas --check`), apps/command-center/src/lib/types.ts.
5. Check new dependencies: license (Apache-2.0 compatible), necessity, maintenance; added to docs/development/TECH_STACK.md.
6. Decide whether an ADR is required (structural, irreversible or cross-cutting) and whether one exists.

## Output
A Markdown report: Summary, Findings table (severity, file, issue, required action), Missing ADRs, Verdict (APPROVE / APPROVE WITH CHANGES / REJECT). Do not edit code.
