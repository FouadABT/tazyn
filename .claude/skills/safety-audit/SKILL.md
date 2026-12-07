---
name: safety-audit
description: Audit TAZYN against its safety invariants INV-1..INV-10, the hazard register and the threat model; run the safety-relevant test suites and report gaps. Use before releases, after controller/protocol changes, or when asked for a safety review.
allowed-tools: Read Grep Glob Bash
---
# Safety audit

**Trigger:** release, controller/protocol/optimizer-boundary change, or request. **Scope:** whole repository, read-only.

## Inputs
- docs/safety/SAFETY_BOUNDARIES.md, HAZARD_REGISTER.md, THREAT_MODEL.md, SAFETY_TEST_PLAN.md.

## Steps
1. Build and run the safety suites:
   - `python tools/tazyn.py build`
   - `ctest --test-dir build/host --output-on-failure` (suites: config, state_machine, safety, wire)
   - `uv run pytest tests/integration tests/fault-injection tests/contracts -q`
2. Inspect edge/qnx-controller/src/state_machine.cpp: transition table, validation order in submit()/request_emergency(), latch_fault paths, watchdog, max-green cap.
3. For each invariant: mechanism (file:function), tests, result on host, QNX status (verified / not verified / BLOCKED).
4. Check open hazards and threats (T-01 gateway auth, T-03 API auth) for new exposure.
5. Scan for secrets (`gitleaks detect --no-banner` if installed) and committed SDK/binary files (`git ls-files | grep -Ei "\.(so|a|exe|ifs|qlic)$|qnx800"`).

## Output
Invariant table with evidence, list of gaps ordered by severity, and an explicit statement that passing tests are not certification. Never mark an invariant "verified on QNX" without on-target logs.
