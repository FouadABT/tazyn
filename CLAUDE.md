@AGENTS.md

# Claude Code specifics

The rules above (AGENTS.md) apply in full. This section only adds Claude Code tooling.

## Agents (`.claude/agents/`)

Use a specialist only when its narrow scope fits; most changes need none.

| Agent | Use for |
|---|---|
| `system-architect` | boundaries, dependencies, ADRs |
| `qnx-engineer` | QNX APIs, cross-compilation, on-target evidence |
| `traffic-simulation-engineer` | scenarios, simulator, reproducibility |
| `ai-optimization-engineer` | strategies, baselines, measurement |
| `frontend-engineer` | TAZYN Command dashboard |
| `security-safety-reviewer` | read-only safety/security review (required for controller/protocol changes) |
| `test-engineer` | unit/property/integration/fault-injection tests |
| `technical-documentation-engineer` | docs, diagrams, submission material |

## Skills (`.claude/skills/`)

`/architecture-review`, `/qnx-build-check`, `/traffic-scenario`, `/safety-audit`, `/benchmark-traffic`,
`/run-demo` (user-invoked only), `/devpost-check`, `/release-readiness`.

## Hooks (`.claude/settings.json`)

- `PreToolUse(Bash)` → `.claude/hooks/pre_bash_guard.py` blocks force-push, `git reset --hard`, `git clean -fd`,
  recursive deletes of root/home/repo, `curl | sh`, and touching or staging QNX SDK/license/.env files.
- `PostToolUse(Edit|Write)` → `.claude/hooks/post_edit_check.py` reports secrets, invalid UTF-8, edits to generated
  files (golden session) and ruff findings for Python. It never modifies files.
- Permissions: `git commit`, `git push`, `gh repo create/edit`, `docker push` always ask. `.env`, keys and QNX license
  files are unreadable.

## Working style

- On Windows, Python `read_text()`/`write_text()` default to cp1252: always pass `encoding="utf-8"`.
- Long runs: the full pytest suite takes ~3 min (10 full scenario runs); use `-m "not needs_controller"` while iterating.
- Optional MCP integrations and their risks: [docs/development/MCP_INTEGRATION.md](docs/development/MCP_INTEGRATION.md).
