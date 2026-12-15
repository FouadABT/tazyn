"""TAZYN Core city API — modular monolith (MVP: TAZYN Flow simulation + Command dashboard).

Run:  uv run python -m tazyn_api            (binds 127.0.0.1:8000)

SECURITY (MVP): no authentication. Local development only — the server binds to
loopback by default. See docs/safety/THREAT_MODEL.md (T-03).
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from contextlib import asynccontextmanager
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel, Field

from tazyn_city.live import CityLive
from tazyn_orchestrator import run_benchmark, write_outputs
from tazyn_orchestrator.paths import host_controller_binary, scenarios_dir
from tazyn_sim import Scenario, load_all

from .agents import router as agents_router
from .city import city_controller_factory, smart_junctions
from .city import router as city_router
from .devices import DeviceHub
from .devices import router as devices_router
from .intelligence import router as intelligence_router
from .live import INJECTIONS, LiveSession
from .replay import router as replay_router

log = logging.getLogger("tazyn.api")
VERSION = "0.1.0"
FAULT_INJECTION_ENABLED = os.environ.get("TAZYN_ALLOW_FAULT_INJECTION", "1") == "1"


class StartRequest(BaseModel):
    scenario_id: str
    strategy: Literal["fixed-time", "queue-weighted"] = "queue-weighted"
    speed: float = Field(default=4.0, ge=0.25, le=50.0)


class SpeedRequest(BaseModel):
    speed: float = Field(ge=0.25, le=50.0)
    paused: bool = False


class InjectRequest(BaseModel):
    kind: str
    approach: Literal["N", "S", "E", "W"] | None = None
    group: Literal["NS", "EW"] | None = None
    invalid_kind: str | None = None


class BenchmarkRequest(BaseModel):
    scenario_id: str


def _scenarios() -> dict[str, Scenario]:
    return {s.id: s for s in load_all(scenarios_dir())}


@asynccontextmanager
async def lifespan(app: FastAPI):  # type: ignore[no-untyped-def]
    app.state.live = LiveSession()
    app.state.latest_benchmark = None
    app.state.city = CityLive(controller_factory=city_controller_factory)
    app.state.advisories = []
    app.state.advisory_seq = 0
    app.state.devices = DeviceHub(app.state.city.snapshot, smart_junctions)
    yield
    app.state.devices.stop()
    await app.state.live.stop()
    app.state.city.stop()


app = FastAPI(title="TAZYN Core API", version=VERSION, lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5310", "http://127.0.0.1:5310"],
    allow_methods=["GET", "POST", "PUT"],
    allow_headers=["content-type", "X-Tazyn-Official", "X-Tazyn-Operator"],
)
# Only local Host headers are served: blocks DNS-rebinding pages from reaching the unauthenticated API (T-03).
# "api" is the service name used by the nginx proxy in infrastructure/docker/compose.yaml.
ALLOWED_HOSTS = os.environ.get("TAZYN_ALLOWED_HOSTS", "127.0.0.1,localhost,testserver,api").split(",")
app.add_middleware(TrustedHostMiddleware, allowed_hosts=ALLOWED_HOSTS)
app.add_middleware(GZipMiddleware, minimum_size=4096)  # city map geometry is ~1.7 MB of JSON
app.include_router(city_router)
app.include_router(replay_router)
app.include_router(agents_router)
app.include_router(intelligence_router)
app.include_router(devices_router)


@app.get("/api/health")
def health() -> dict[str, Any]:
    live: LiveSession = app.state.live
    try:
        binary = str(host_controller_binary())
        ok = True
    except FileNotFoundError as exc:
        binary, ok = str(exc), False
    return {
        "status": "ok" if ok else "degraded",
        "version": VERSION,
        "host_controller_binary": binary,
        "host_controller_available": ok,
        "qnx_controller_connected": bool(
            live.running and live.runner and not live.runner.lost and live.runner.controller.platform == "qnx"
        ),
        "qnx_gateway_configured": bool(os.environ.get("TAZYN_QNX_GATEWAY")),
        "live_session": {"running": live.running, "finished": live.finished},
        "fault_injection_enabled": FAULT_INJECTION_ENABLED,
    }


@app.get("/api/meta")
def meta() -> dict[str, Any]:
    return {
        "product": "TAZYN Command",
        "platform": "TAZYN — Urban Intelligence Platform",
        "data_policy": "All data shown is simulated. No connection to real traffic equipment exists or is supported.",
        "controller_sources": {
            "host-controller": "Portable C++ controller on the development host — NOT QNX, not real-time.",
            "qnx-controller": (
                "tazyn-controller on a QNX 8.0 target via tazyn-gateway (set TAZYN_QNX_GATEWAY=host:port; "
                "isolated lab only). Check the active session for the actual source."
            ),
        },
    }


@app.get("/api/scenarios")
def scenarios() -> list[dict[str, Any]]:
    return [
        {
            "id": s.id,
            "title": s.title,
            "description": s.description,
            "seed": s.seed,
            "duration_s": s.duration_s,
            "strategies": list(s.strategies),
            "events": [{"type": e.type, "at_s": e.at_s, **e.params} for e in s.events],
            "expect_safety": list(s.expect_safety),
        }
        for s in _scenarios().values()
    ]


@app.post("/api/session/start")
async def start(req: StartRequest) -> dict[str, Any]:
    sc = _scenarios().get(req.scenario_id)
    if sc is None:
        raise HTTPException(404, f"unknown scenario {req.scenario_id}")
    try:
        await app.state.live.start(sc, req.strategy, req.speed)
    except (OSError, ValueError) as exc:
        raise HTTPException(503, str(exc)) from exc
    return {"started": sc.id, "strategy": req.strategy}


@app.post("/api/session/stop")
async def stop() -> dict[str, Any]:
    await app.state.live.stop()
    return {"stopped": True}


@app.post("/api/session/speed")
async def speed(req: SpeedRequest) -> dict[str, Any]:
    live: LiveSession = app.state.live
    realtime = bool(live.runner and live.runner.realtime)
    if realtime and req.paused:
        raise HTTPException(409, "A realtime controller keeps running. Stop the session instead of pausing it.")
    live.speed, live.paused = (1.0 if realtime else req.speed), req.paused
    return {"speed": live.speed, "paused": live.paused}


@app.get("/api/session/state")
def state() -> dict[str, Any]:
    live: LiveSession = app.state.live
    if live.latest is None:
        raise HTTPException(404, "no session")
    return live.latest


@app.post("/api/session/inject")
async def inject(req: InjectRequest) -> dict[str, Any]:
    if not FAULT_INJECTION_ENABLED:
        raise HTTPException(403, "fault injection disabled (TAZYN_ALLOW_FAULT_INJECTION=0)")
    if req.kind not in INJECTIONS:
        raise HTTPException(400, f"kind must be one of {sorted(INJECTIONS)}")
    params = req.model_dump(exclude_none=True)
    try:
        return await app.state.live.inject(req.kind, params)
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from exc
    except (ValueError, KeyError) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/benchmarks/run")
async def benchmark(req: BenchmarkRequest) -> dict[str, Any]:
    sc = _scenarios().get(req.scenario_id)
    if sc is None:
        raise HTTPException(404, f"unknown scenario {req.scenario_id}")
    strategies = ["fixed-time", "queue-weighted"]
    bench = await asyncio.to_thread(run_benchmark, sc, strategies)
    paths = await asyncio.to_thread(write_outputs, bench)
    bench["written"] = [str(p) for p in paths]
    for r in bench["results"].values():
        r.pop("decisions", None)  # keep the response small; full data is in the JSON file
    app.state.latest_benchmark = bench
    return bench


@app.get("/api/benchmarks/latest")
def latest_benchmark() -> dict[str, Any]:
    if app.state.latest_benchmark is None:
        raise HTTPException(404, "no benchmark has been run in this API session")
    return app.state.latest_benchmark


@app.websocket("/ws/telemetry")
async def telemetry(ws: WebSocket) -> None:
    await ws.accept()
    live: LiveSession = app.state.live
    q: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=32)
    live.subscribers.add(q)
    try:
        if live.latest:
            await ws.send_json(live.latest)
        while True:
            frame = await q.get()
            await ws.send_json(frame)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        live.subscribers.discard(q)
        with contextlib.suppress(RuntimeError):
            await ws.close()
