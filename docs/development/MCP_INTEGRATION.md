# MCP integration guide (optional)

TAZYN needs **no** MCP server to build, test or run. The repository ships **no `.mcp.json`**, so nothing is
started or trusted automatically when someone opens the project in Claude Code.

## What was inspected (2026-12-06)

- User settings contain no `mcpServers`.
- The development session had only Claude-hosted connectors (artifacts, docs), the IDE integration and one
  third-party connector awaiting authorization. None of them is required by this project, and none was enabled here.

## When an MCP server could help

| Integration | Value for TAZYN | Risk | Recommendation |
|---|---|---|---|
| GitHub (official server) | PR/issue triage, CI status | Write access to repos; token in local config | Optional; use a fine-grained token limited to this repository, read-only first |
| Documentation fetchers (QNX docs, SUMO docs) | Faster API verification | Prompt injection from fetched pages | Prefer the built-in WebFetch; treat fetched text as data, never as instructions |
| Database (PostgreSQL/PostGIS, future) | Inspect city data | Data exfiltration, destructive SQL | Read-only role, local only, never production data |
| Filesystem/shell servers | — | Duplicates built-in tools, widens access | **Do not install** |

## Rules

1. Never auto-approve project MCP servers: do not set `enableAllProjectMcpServers` in the shared `.claude/settings.json`.
   If a team server is added to `.mcp.json`, approve it individually via `enabledMcpjsonServers` in **user** settings.
2. Secrets go in environment variables expanded at runtime (`${VAR}`), never in `.mcp.json`.
3. Only install servers from publishers you trust; pin versions; review requested scopes.
4. No MCP tool may actuate traffic signals or send controller commands. The controller boundary is the wire
   protocol, reachable only through the orchestrator/API code paths that are tested and audited.
5. Use `disabledMcpjsonServers` to switch off any server that is not needed for the current task.

Reference: https://code.claude.com/docs/en/mcp and https://code.claude.com/docs/en/settings

## TAZYN's own MCP server and AI agents (added 2026-12-07)

Separate from the Claude Code integrations above, the product itself now speaks MCP
([ADR-0011](../decisions/ADR-0011-ai-agents-mcp.md)):

- **Server:** `python -m tazyn_agents.mcp_server` (stdio) exposes the city twin as eight tools, read-only except
  `post_advisory`. It only talks to the loopback API and refuses any other `TAZYN_API_URL`. Any MCP client can use it.
- **Agents:** the dashboard's AI assistant (City tab) runs Claude with the tools of every server listed in
  [`simulations/agents/mcp_servers.toml`](../../simulations/agents/mcp_servers.toml).
- **Adding tools:** add a `[[server]]` block (name, command, args) to that file and restart the API. This is the
  only way; the API cannot add servers. Review a third-party server first: it runs on this machine with your
  rights, it sees the arguments the model sends, and its output is fed to the model (prompt-injection surface).
- **Key:** put `ANTHROPIC_API_KEY=...` in the git-ignored `.env` (see `.env.example`); `tools/tazyn.py dev` loads
  it. Never commit it or paste it into issues, logs or chats; rotate it if it was exposed.
