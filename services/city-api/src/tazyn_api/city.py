"""City twin routes (`/api/city/*`, `/ws/city`). Simulation only; read-only towards any equipment."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import time
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from tazyn_city.config import load_city
from tazyn_city.live import ARTIFACTS, REALTIME_STEP_MS, CityLive, network_geometry
from tazyn_city.network import build_dir, build_network
from tazyn_city.signs import signs_cached
from tazyn_orchestrator import JunctionAgent, open_host_controller, open_qnx_gateway
from tazyn_orchestrator.paths import repo_root

router = APIRouter()
CITIES = ("taza",)


class CityStart(BaseModel):
    city: str = "taza"
    start_hour: int = Field(default=7, ge=0, le=23)
    hours: int = Field(default=2, ge=1, le=24)
    speed: float = Field(default=10.0, ge=1.0, le=120.0)
    # Who decides the smart crossroads: TAZYN controllers (default) or SUMO's own programs (comparison).
    signals: Literal["tazyn", "sumo"] = "tazyn"
    strategy: Literal["queue-weighted", "fixed-time"] = "queue-weighted"


CITY_CONTROLLER_CONFIG = "edge/qnx-controller/config/demo_intersection.conf"
CITY_STEP_MS = 1000  # SUMO step length in the city run


def qnx_gateways() -> dict[str, str]:
    """Crossroads that run on a QNX target: ``TAZYN_CITY_QNX="junction:a=host:7301,junction:b=host:7302"``.

    Lab network only (the gateway has no authentication, threat T-01)."""
    out: dict[str, str] = {}
    for item in filter(None, (s.strip() for s in os.environ.get("TAZYN_CITY_QNX", "").split(","))):
        jid, _, addr = item.partition("=")
        if not jid.startswith("junction:") or ":" not in addr:
            raise ValueError(f"TAZYN_CITY_QNX entry {item!r} is not 'junction:<slug>=<host>:<port>'")
        out[jid] = addr
    return out


def city_controller_factory(junction_id: str, strategy: str) -> JunctionAgent:
    """One TAZYN controller per smart crossroad: the QNX gateway if configured, else the host build."""
    config = repo_root() / CITY_CONTROLLER_CONFIG
    addr = qnx_gateways().get(junction_id)
    client = open_qnx_gateway(addr) if addr else open_host_controller(config)
    try:
        # Realtime (QNX) controllers are sampled at the finer realtime step (CityLive pins the run to 1x).
        step_ms = CITY_STEP_MS if client.clock == "simulation" else REALTIME_STEP_MS
        return JunctionAgent(junction_id, client, config, strategy, step_ms=step_ms)
    except BaseException:
        client.close()  # never leak a controller process or gateway connection (safety review F7)
        raise


def check_qnx_mapping(city: str) -> None:
    """Every crossroad named in TAZYN_CITY_QNX must exist in the city (a typo must not silently fall back to
    the host build; safety review F11)."""
    unknown = set(qnx_gateways()) - {j.id for j in load_city(city).smart_junction}
    if unknown:
        raise ValueError(f"TAZYN_CITY_QNX names crossroads that {city} does not have: {sorted(unknown)}")


class CitySpeed(BaseModel):
    speed: float = Field(ge=1.0, le=120.0)


def _live(request: Request) -> CityLive:
    return request.app.state.city


def _check(city: str) -> None:
    if city not in CITIES:
        raise HTTPException(404, f"unknown city {city}")


def _net(city: str) -> tuple[Any, Path]:
    _check(city)
    cfg = load_city(city)
    net = build_dir(cfg, ARTIFACTS) / f"{cfg.slug}.net.xml"
    if not net.exists():
        net, _ = build_network(cfg, ARTIFACTS)
    return cfg, net


class Advisory(BaseModel):
    """A suggestion for the human operator. Advisory only: nothing here changes a signal or any equipment."""

    title: str = Field(min_length=3, max_length=120)
    detail: str = Field(min_length=3, max_length=1200)
    category: str = Field(pattern=r"^(traffic|parking|signage|incident|general)$")
    place: str = Field(default="", max_length=120)
    author: Literal["operator", "ai-agent"] = "operator"


def smart_junctions(city: str = "taza") -> list[dict[str, Any]]:
    """Smart crossroads with their map position (id, name, x, y): one device slot each."""
    cfg, net = _net(city)
    return [
        {"id": j["id"], "name": j["name"], "x": j["x"], "y": j["y"]}
        for j in network_geometry(cfg, net)["smart_junctions"]
    ]


@router.get("/api/city/network")
def city_network(city: str = "taza") -> dict[str, Any]:
    """Street geometry (real OSM map), estimated population grid, destinations and parking areas."""
    cfg, net = _net(city)
    geo = dict(network_geometry(cfg, net))
    parking = net.parent / "parking.json"
    geo["parking"] = json.loads(parking.read_text(encoding="utf-8")) if parking.exists() else []
    return geo


@router.get("/api/city/signs")
def city_signs(city: str = "taza") -> dict[str, Any]:
    """Road signs: `mapped` (OpenStreetMap) and `suggested` (derived by rule, for engineering review)."""
    cfg, net = _net(city)
    signs = signs_cached(cfg, net)
    counts: dict[str, int] = {}
    for s in signs:
        key = f"{s['k']}:{s['s']}"
        counts[key] = counts.get(key, 0) + 1
    return {"signs": signs, "counts": counts, "note": "suggested signs are rule-based proposals, not a survey"}


@router.get("/api/city/advisories")
def advisories(request: Request) -> list[dict[str, Any]]:
    return list(request.app.state.advisories)


@router.post("/api/city/advisories")
def post_advisory(a: Advisory, request: Request) -> dict[str, Any]:
    f = _live(request).snapshot(lite=True)["frame"]
    request.app.state.advisory_seq += 1
    item = {
        "id": request.app.state.advisory_seq,
        "clock": f["clock"] if f else None,
        "at": time.time(),
        **a.model_dump(),
    }
    request.app.state.advisories.append(item)
    del request.app.state.advisories[:-50]  # bounded
    return item


@router.post("/api/city/start")
def city_start(req: CityStart, request: Request) -> dict[str, Any]:
    _check(req.city)
    if req.start_hour + req.hours > 24:
        raise HTTPException(422, "start_hour + hours must stay within one day (<= 24)")
    try:
        if req.signals == "tazyn":
            check_qnx_mapping(req.city)
        _live(request).start(req.city, req.start_hour, req.hours, req.speed, req.signals, req.strategy)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(409, str(exc)) from exc
    return {
        "started": req.city,
        "start_hour": req.start_hour,
        "hours": req.hours,
        "signals": req.signals,
        "strategy": req.strategy if req.signals == "tazyn" else None,
    }


@router.post("/api/city/stop")
def city_stop(request: Request) -> dict[str, Any]:
    _live(request).stop()
    return {"stopped": True}


@router.post("/api/city/speed")
def city_speed(req: CitySpeed, request: Request) -> dict[str, Any]:
    try:
        _live(request).set_speed(req.speed)
    except ValueError as exc:  # realtime (QNX) controllers: pinned to 1x
        raise HTTPException(409, str(exc)) from exc
    return {"speed": req.speed}


@router.get("/api/city/state")
def city_state(request: Request, lite: bool = False) -> dict[str, Any]:
    """Latest frame; `lite=true` omits the per-vehicle list."""
    return _live(request).snapshot(lite=lite)


@router.websocket("/ws/city")
async def city_ws(ws: WebSocket) -> None:
    """Latest city frame at up to 5 Hz (frames are produced by the simulation thread)."""
    await ws.accept()
    live: CityLive = ws.app.state.city
    last_t: int | None = None
    try:
        while True:
            snap = live.snapshot()
            f = snap["frame"]
            if f is None or f["t_s"] != last_t:
                await ws.send_json(snap)
                last_t = f["t_s"] if f else None
            await asyncio.sleep(0.2)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        with contextlib.suppress(RuntimeError):
            await ws.close()
