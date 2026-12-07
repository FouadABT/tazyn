"""City twin routes (`/api/city/*`, `/ws/city`). Simulation only; read-only towards any equipment."""

from __future__ import annotations

import asyncio
import contextlib
import json
import time
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from tazyn_city.config import load_city
from tazyn_city.live import ARTIFACTS, CityLive, network_geometry
from tazyn_city.network import build_dir, build_network
from tazyn_city.signs import signs_cached

router = APIRouter()
CITIES = ("taza",)


class CityStart(BaseModel):
    city: str = "taza"
    start_hour: int = Field(default=7, ge=0, le=23)
    hours: int = Field(default=2, ge=1, le=24)
    speed: float = Field(default=10.0, ge=1.0, le=120.0)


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
    _live(request).start(req.city, req.start_hour, req.hours, req.speed)
    return {"started": req.city, "start_hour": req.start_hour, "hours": req.hours}


@router.post("/api/city/stop")
def city_stop(request: Request) -> dict[str, Any]:
    _live(request).stop()
    return {"stopped": True}


@router.post("/api/city/speed")
def city_speed(req: CitySpeed, request: Request) -> dict[str, Any]:
    _live(request).speed = req.speed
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
