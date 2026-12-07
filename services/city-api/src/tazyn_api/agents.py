"""AI agent routes (`/api/agents/*`). Advisory only: agents read the city twin through MCP tools.

Each question runs in its own thread with its own event loop (MCP stdio servers need subprocess support,
which the server's loop does not guarantee on Windows). Jobs are polled by the dashboard.

Bounds (the API has no authentication, threat T-03, and every question spends the owner's API tokens):
two concurrent questions, an hourly question budget, a wall-clock limit per question, 20 retained jobs.
"""

from __future__ import annotations

import asyncio
import os
import threading
import time
from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from tazyn_agents import agent

router = APIRouter()
_jobs: dict[int, dict[str, Any]] = {}
_lock = threading.Lock()
_asked: list[float] = []  # start times of recent questions (hourly budget)
_tools_cache: list[dict[str, str]] | None = None
_tools_lock = threading.Lock()
_next_id = 0
MAX_RUNNING = 2
ASKS_PER_HOUR = int(os.environ.get("TAZYN_AGENT_ASKS_PER_HOUR", "30"))
RUN_TIMEOUT_S = 180


class Ask(BaseModel):
    question: str = Field(min_length=3, max_length=2000)
    role: Literal["traffic", "parking", "signage", "planner"] = "traffic"


@router.get("/api/agents")
def agents_info() -> dict[str, Any]:
    return {
        "model": agent.MODEL,
        "credentials": agent.credentials_hint(),
        "roles": {k: v["label"] for k, v in agent.ROLES.items()},
        "servers": [{"name": s.name, "description": s.description} for s in agent.load_servers()],
        "servers_file": "simulations/agents/mcp_servers.toml",
        "boundary": "advisory only — agents cannot change signals or any equipment",
        "limits": {"concurrent": MAX_RUNNING, "per_hour": ASKS_PER_HOUR, "timeout_s": RUN_TIMEOUT_S},
    }


@router.get("/api/agents/tools")
def agents_tools() -> list[dict[str, str]]:
    """Tools every configured MCP server offers. Listed once (starts the servers briefly), then cached."""
    global _tools_cache
    with _tools_lock:  # one listing at a time; later callers get the cache
        if _tools_cache is None:
            try:
                _tools_cache = _in_thread(asyncio.wait_for(agent.list_tools(), 60))
            except Exception as exc:
                raise HTTPException(503, f"could not list MCP tools: {type(exc).__name__}: {exc}") from exc
        return _tools_cache


def _in_thread(coro: Any) -> Any:
    box: dict[str, Any] = {}

    def run() -> None:
        try:
            box["value"] = asyncio.run(coro)
        except Exception as exc:
            box["error"] = exc

    t = threading.Thread(target=run, daemon=True)
    t.start()
    t.join(timeout=90)
    if "error" in box:
        raise box["error"]
    if "value" not in box:
        raise TimeoutError("timed out")
    return box["value"]


@router.post("/api/agents/ask")
def ask(req: Ask) -> dict[str, Any]:
    global _next_id
    now = time.time()
    with _lock:
        if sum(1 for j in _jobs.values() if j["status"] == "running") >= MAX_RUNNING:
            raise HTTPException(429, "two agent questions are already running; wait for one to finish")
        _asked[:] = [t for t in _asked if now - t < 3600]
        if len(_asked) >= ASKS_PER_HOUR:
            raise HTTPException(
                429, f"hourly limit of {ASKS_PER_HOUR} agent questions reached (protects the API budget)"
            )
        _asked.append(now)
        _next_id += 1
        job_id = _next_id
        job = _jobs[job_id] = {
            "id": job_id,
            "status": "running",
            "role": req.role,
            "question": req.question,
            "steps": [],
            "answer": None,
            "error": None,
            "started": now,
        }
        finished = sorted(k for k, j in _jobs.items() if j["status"] != "running")
        for old in finished[:-20]:  # running jobs are never pruned
            del _jobs[old]

    def run() -> None:
        update: dict[str, Any]
        try:
            coro = agent.run_agent(req.question, req.role, job["steps"].append)
            result = asyncio.run(asyncio.wait_for(coro, RUN_TIMEOUT_S))
            update = {**result, "status": "refused" if result["stop_reason"] == "refusal" else "done"}
        except TimeoutError:
            update = {"status": "error", "error": f"stopped after {RUN_TIMEOUT_S} s (time limit per question)"}
        except BaseException as exc:
            update = {"status": "error", "error": agent.explain_error(_unwrap(exc))}
        update["seconds"] = round(time.time() - job["started"], 1)
        with _lock:
            job.update(update)

    threading.Thread(target=run, daemon=True).start()
    return {"id": job_id}


def _unwrap(exc: BaseException) -> BaseException:
    """First real error inside an ExceptionGroup raised by the async task group."""
    while isinstance(exc, BaseExceptionGroup) and exc.exceptions:
        exc = exc.exceptions[0]
    return exc


@router.get("/api/agents/job/{job_id}")
def job(job_id: int) -> dict[str, Any]:
    with _lock:
        j = _jobs.get(job_id)
        if j is None:
            raise HTTPException(404, "unknown job")
        return {**j, "steps": list(j["steps"])}
