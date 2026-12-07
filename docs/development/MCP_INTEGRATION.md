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
