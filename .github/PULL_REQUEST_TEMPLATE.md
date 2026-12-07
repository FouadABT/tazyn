## Summary

<!-- What changed and why. Link issues/ADRs. -->

## Type
- [ ] feat  - [ ] fix  - [ ] docs  - [ ] test  - [ ] refactor  - [ ] chore

## Safety impact
- [ ] None
- [ ] Touches the controller, wire protocol, optimizer/controller boundary or fault handling → safety review requested (`security-safety-reviewer` / `/safety-audit`)

## Evidence
<!-- Paste `python tools/tazyn.py lint` and `python tools/tazyn.py test` summaries with environment (OS, compiler, Python, Node).
     QNX claims must link to on-target logs (docs/qnx/QNX_VALIDATION.md). Host results are never QNX evidence. -->

## Checklist
- [ ] Tests added/updated (safety-relevant changes include a property or fault-injection test)
- [ ] Contracts in sync (wire.cpp ↔ tazyn_wire ↔ golden ↔ JSON Schemas ↔ dashboard types)
- [ ] Docs and Mermaid diagrams updated
- [ ] No secrets, QNX SDK files, binaries or large data added
