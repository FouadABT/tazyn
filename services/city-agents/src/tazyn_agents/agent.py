"""TAZYN AI agents: Claude with tools from local MCP servers (client-side MCP over stdio).

Advisory only. The agents read the simulated city through MCP tools and may post suggestions to the operator's
advisory board. They cannot set signal aspects or actuate anything (docs/safety/SAFETY_BOUNDARIES.md): model
output is untrusted advice for a human.

Credentials are resolved by the Anthropic SDK from the environment (ANTHROPIC_API_KEY, or an `ant auth login`
profile). Nothing here reads, logs or stores a key.
"""

from __future__ import annotations

import os
import sys
import tomllib
from collections.abc import Callable
from contextlib import AsyncExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import anthropic
from anthropic.lib.tools.mcp import async_mcp_tool
from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

MODEL = os.environ.get("TAZYN_AGENT_MODEL", "claude-opus-5-5")
MAX_ITERATIONS = 12  # bounds cost: at most this many model turns per question
SERVERS_FILE = Path(__file__).resolve().parents[4] / "simulations" / "agents" / "mcp_servers.toml"

_BASE = """You are an operations assistant for a city traffic control room. You work on a digital twin of \
Taza, Morocco: the street map is real (OpenStreetMap), but all traffic, parking occupancy and signals are \
simulated, traffic volumes and parking capacities are assumptions, and "suggested" road signs are rule-based \
proposals rather than a survey.

Use the tools to look at the current state before you answer; do not guess numbers. Say plainly when something \
is an assumption or an estimate, because the operator may repeat your answer to city staff.

You advise; you do not control. Signal timing is decided by a separate safety controller and you have no tool \
that changes signals, signs or anything physical. When you have a concrete, useful suggestion, record it with \
post_advisory so it appears on the operator's board, then summarise it in your answer.

Answer in the operator's language, in short plain sentences a non-engineer can follow."""

ROLES: dict[str, dict[str, str]] = {
    "traffic": {
        "label": "Traffic analyst",
        "focus": "Focus on where traffic is slow or queuing, which smart crossroads have queues, and what the "
        "operator could consider (timing review, diversion, a new smart crossroads).",
    },
    "parking": {
        "label": "Parking guide",
        "focus": "Focus on parking: which areas are full or filling, where drivers are being sent, and where "
        "guidance or extra capacity would help.",
    },
    "signage": {
        "label": "Signage advisor",
        "focus": "Focus on road signs and street data: suggested stop/yield/no-entry signs, speed limits, missing "
        "lane data, and where an on-site check is most worthwhile.",
    },
    "planner": {
        "label": "City planner",
        "focus": "Focus on the bigger picture: where people live (estimated), where they drive to, road capacity "
        "and what that implies for the network.",
    },
}


@dataclass(frozen=True)
class ServerSpec:
    name: str
    description: str
    command: str
    args: tuple[str, ...]


def load_servers(path: Path = SERVERS_FILE) -> list[ServerSpec]:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    specs = [
        ServerSpec(s["name"], s.get("description", ""), s["command"], tuple(s.get("args", ())))
        for s in data.get("server", [])
    ]
    if len({s.name for s in specs}) != len(specs):
        raise ValueError("duplicate MCP server name in mcp_servers.toml")
    return specs


def credentials_hint() -> str:
    if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return "configured (environment)"
    return "not set in the environment (an `ant auth login` profile is used if present)"


def _server_env() -> dict[str, str]:
    """Environment for MCP server processes: everything except Anthropic credentials, which only the agent needs."""
    return {k: v for k, v in os.environ.items() if not k.upper().startswith("ANTHROPIC_")}


async def _connect(stack: AsyncExitStack, spec: ServerSpec) -> ClientSession:
    command = sys.executable if spec.command == "python" else spec.command
    read, write = await stack.enter_async_context(
        stdio_client(StdioServerParameters(command=command, args=list(spec.args), env=_server_env()))
    )
    session = await stack.enter_async_context(ClientSession(read, write))
    await session.initialize()
    return session


async def list_tools() -> list[dict[str, str]]:
    """Tools offered by every configured MCP server (starts each server briefly)."""
    out = []
    async with AsyncExitStack() as stack:
        for spec in load_servers():
            session = await _connect(stack, spec)
            for t in (await session.list_tools()).tools:
                out.append({"server": spec.name, "name": t.name, "description": (t.description or "").strip()})
    return out


async def run_agent(question: str, role: str, on_step: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    """Run one question to completion. `on_step` receives tool calls and text as they happen."""
    if role not in ROLES:
        raise ValueError(f"unknown role {role}")
    client = anthropic.AsyncAnthropic()
    async with AsyncExitStack() as stack:
        tools = []
        for spec in load_servers():
            session = await _connect(stack, spec)
            listed = (await session.list_tools()).tools
            tools += [async_mcp_tool(t, session) for t in listed]
            on_step({"type": "server", "name": spec.name, "tools": len(listed)})
        runner = client.beta.messages.tool_runner(
            model=MODEL,
            max_tokens=16000,
            max_iterations=MAX_ITERATIONS,
            # Stable prefix (tools + system) is cached; the question comes after the breakpoint.
            system=[
                {"type": "text", "text": _BASE + "\n\n" + ROLES[role]["focus"], "cache_control": {"type": "ephemeral"}}
            ],
            output_config={"effort": "medium"},
            # If a request is declined by a safety classifier, let the API retry it on its default fallback.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            tools=tools,
            messages=[{"role": "user", "content": question}],
        )
        final = None
        usage = {"input_tokens": 0, "output_tokens": 0, "cache_read_input_tokens": 0}
        async for message in runner:
            final = message
            for key in usage:
                usage[key] += getattr(message.usage, key, 0) or 0
            for block in message.content:
                if block.type == "tool_use":
                    on_step({"type": "tool", "name": block.name, "input": block.input})
                elif block.type == "text" and block.text.strip() and message.stop_reason == "tool_use":
                    on_step({"type": "note", "text": block.text.strip()})
        if final is None:
            raise RuntimeError("the model returned no message")
        if final.stop_reason == "refusal":
            return {"answer": "", "stop_reason": "refusal", "model": final.model, "usage": usage}
        answer = "\n".join(b.text for b in final.content if b.type == "text").strip()
        return {"answer": answer, "stop_reason": final.stop_reason, "model": final.model, "usage": usage}


def explain_error(exc: BaseException) -> str:
    """Operator-facing message for a failed run (most specific first)."""
    if isinstance(exc, anthropic.AuthenticationError):
        return "Anthropic rejected the API key (401). Check ANTHROPIC_API_KEY in .env, then restart the API."
    if isinstance(exc, anthropic.PermissionDeniedError):
        return f"This API key is not allowed to use {MODEL} (403)."
    if isinstance(exc, anthropic.NotFoundError):
        return f"Model {MODEL} was not found for this key (404). Set TAZYN_AGENT_MODEL to a model you can use."
    if isinstance(exc, anthropic.RateLimitError):
        return "Anthropic rate limit reached (429). Try again in a moment."
    if isinstance(exc, anthropic.APIStatusError):
        return f"Anthropic API error {exc.status_code}: {exc.message}"
    if isinstance(exc, anthropic.APIConnectionError):
        return "Could not reach the Anthropic API (network)."
    if isinstance(exc, anthropic.AnthropicError):
        return f"Anthropic SDK: {exc} — set ANTHROPIC_API_KEY in .env or run `ant auth login`."
    return f"{type(exc).__name__}: {exc}"
