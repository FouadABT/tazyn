# Contributing to TAZYN

Thanks for helping. Read [AGENTS.md](AGENTS.md) first — it contains the engineering rules that apply
to humans and coding agents alike.

## Quick start

```bash
python tools/tazyn.py doctor      # what is installed / missing / blocked
python tools/tazyn.py bootstrap   # uv workspace + dashboard packages
python tools/tazyn.py build       # portable C++ controller (host build, NOT QNX)
python tools/tazyn.py test        # ctest + pytest + vitest
python tools/tazyn.py lint
```

Details: [docs/development/GETTING_STARTED.md](docs/development/GETTING_STARTED.md),
[docs/development/DEVELOPMENT_WORKFLOW.md](docs/development/DEVELOPMENT_WORKFLOW.md).

## Workflow

- `main` is always releasable. Work on `feat/<topic>`, `fix/<topic>`, `docs/<topic>` branches and open a pull request.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):
  `feat(controller): ...`, `fix(optimizer): ...`, `docs(safety): ...`, `test(sim): ...`, `chore: ...`.
  Scopes: `controller`, `qnx`, `wire`, `contracts`, `sim`, `optimizer`, `orchestrator`, `api`, `dashboard`, `ci`, `docs`.
- Structural decisions need an ADR in [docs/decisions/](docs/decisions/).
- Changes to `edge/qnx-controller`, the wire protocol or the optimizer/controller boundary need a
  safety review (see the `security-safety-reviewer` agent and `/safety-audit` skill).

## Pull request checklist

- [ ] `python tools/tazyn.py lint` and `python tools/tazyn.py test` pass (paste the summary).
- [ ] New behaviour has tests; safety-relevant behaviour has a property or fault-injection test.
- [ ] Docs and Mermaid diagrams updated in the same PR.
- [ ] No secrets, QNX SDK files, binaries or large datasets added.
- [ ] Claims about QNX execution or performance link to evidence (never host results presented as QNX).

## Licence

By contributing you agree that your contributions are licensed under the Apache License 2.0.
