# ADR-0011: Advisory AI agents — Claude with tools from local MCP servers

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

The maintainer wants AI agents in the city twin that can answer operators' questions (traffic, parking, signs,
planning) and whose tools can be extended through the Model Context Protocol (MCP), using Anthropic's Claude.
Constraints from [AGENTS.md](../../AGENTS.md): LLMs are untrusted advisors and must never decide signal aspects;
the API has no authentication and stays on loopback; no secrets in the repository.

## Decision

1. New package `services/city-agents` (`tazyn_agents`):
   - `mcp_server.py` — a TAZYN MCP server (official `mcp` Python SDK, stdio) exposing eight tools over the
     loopback city API: `city_overview`, `congestion_hotspots`, `smart_junctions`, `parking_status`,
     `population_summary`, `road_signs_summary`, `street_info` (all read-only) and `post_advisory` (adds a note to
     the operator's advisory board). No tool changes a signal, the simulation or any equipment.
   - `agent.py` — the agent loop: Anthropic Python SDK tool runner with client-side MCP
     (`anthropic.lib.tools.mcp.async_mcp_tool` over `mcp.client.stdio`). Model `claude-opus-5-5` (override with
     `TAZYN_AGENT_MODEL`), adaptive thinking, effort `medium`, at most 12 model turns per question, system prompt
     cached, server-side refusal fallback enabled. Four roles (traffic, parking, signage, planner) are system-prompt
     variants over the same tools.
2. **Adding tools = adding an MCP server** to [`simulations/agents/mcp_servers.toml`](../../simulations/agents/mcp_servers.toml)
   and restarting the API. The API and UI cannot add servers: with no authentication, an endpoint that starts
   processes would let any local program run commands.
3. API routes `/api/agents` (info), `/api/agents/tools`, `/api/agents/ask` (job) and `/api/agents/job/{id}`; each
   question runs in its own thread and event loop. The dashboard shows every tool call, the answer, and the
   advisory board, all labelled advisory / AI-generated.
4. **Credentials** come only from the environment (`ANTHROPIC_API_KEY` in the git-ignored `.env`, loaded by
   `tools/tazyn.py dev`, or an `ant auth login` profile). The key is never logged, returned or stored by TAZYN.
5. **Why not Anthropic Managed Agents** (the vendor's default for agents): the tools must reach a loopback-only,
   unauthenticated API and local stdio MCP servers; a cloud-hosted loop cannot reach them without exposing the API.
   Hosting the loop locally keeps the existing network boundary. Revisit if the API gains authentication.

## Consequences

- Simulated city data (street names, counts, parking occupancy) is sent to Anthropic's API when an operator asks a
  question. No personal data is involved; the twin has none.
- Model output is advice. It can be wrong; the UI says so and shows which tools were called. Tool results include
  text from OpenStreetMap (street and place names) and from the advisory board, which is a prompt-injection
  surface; the worst outcome with the current tools is a misleading answer or advisory note — nothing can be
  actuated (threats T-17, T-18 in [THREAT_MODEL.md](../safety/THREAT_MODEL.md)).
- Third-party MCP servers added to the TOML run with the user's rights and see their tools' inputs; review them
  first ([MCP_INTEGRATION.md](../development/MCP_INTEGRATION.md)).
- Each question costs API tokens; runs are bounded (12 turns, 2 concurrent jobs).
- **Verification status (2026-12-07):** MCP server, tool calls over stdio, API routes and UI are tested locally.
  A full question answered by Claude has **not** been run yet: no API key was available to the process.

## Alternatives considered

- **Tools defined directly in Python (no MCP):** simpler, but the requirement is that tools can be added by
  plugging in MCP servers, and MCP lets other clients reuse the TAZYN tools.
- **Anthropic MCP connector (`mcp_servers` request parameter):** connects from Anthropic's servers to a public MCP
  URL; unusable for loopback-only servers.
- **A tool that lets the agent retime signals:** rejected — violates safety constraint 1. A future path is an
  advisory *recommendation* validated by the controller like any optimizer output.
