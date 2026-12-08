"""TAZYN city tools as a Model Context Protocol (MCP) server (stdio).

    python -m tazyn_agents.mcp_server          # used by the TAZYN agents; works with any MCP client

Every tool reads the local city-twin API (loopback). The only write is `post_advisory`, which adds a note to
the operator's advisory board. No tool can change a signal, a sign or any equipment: signal aspects are
decided only by the TAZYN controller (docs/safety/SAFETY_BOUNDARIES.md).
"""

from __future__ import annotations

import json
import math
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

API = os.environ.get("TAZYN_API_URL", "http://127.0.0.1:8000")
server = MCPServer("tazyn-city")


def _call(path: str, body: dict[str, Any] | None = None) -> Any:
    if urllib.parse.urlsplit(API).hostname not in ("127.0.0.1", "localhost") or not API.startswith("http://"):
        raise ToolError("TAZYN_API_URL must be a loopback address")
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, headers={"content-type": "application/json"})  # noqa: S310
    try:
        with urllib.request.urlopen(req, timeout=20) as r:  # noqa: S310 - loopback only, checked above
            return json.load(r)
    except urllib.error.HTTPError as exc:
        raise ToolError(
            f"city API rejected the request ({exc.code}): {exc.read(300).decode('utf-8', 'replace')}"
        ) from exc
    except urllib.error.URLError as exc:
        raise ToolError(f"city API not reachable at {API} ({exc}); start it with `python tools/tazyn.py dev`") from exc


def _frame() -> dict[str, Any]:
    snap = _call("/api/city/state?lite=true")
    if not snap.get("frame"):
        raise ToolError(f"no city simulation is running (status: {snap.get('status')}); start one in the City tab")
    return snap["frame"]


_static: dict[str, Any] = {}


def _network() -> dict[str, Any]:
    if "net" not in _static:
        _static["net"] = _call("/api/city/network")
    return _static["net"]


@server.tool()
def city_overview() -> dict[str, Any]:
    """Current state of the simulated city: clock, vehicles on the streets by type, mean speed, stopped
    vehicles, parking totals, and what is real versus assumed. Start here."""
    f = _frame()
    names = {"c": "car", "t": "taxi", "m": "motorcycle", "v": "van", "k": "truck", "b": "bus"}
    stats = dict(f["stats"])
    stats["by_type"] = {names.get(k, k): v for k, v in stats.get("by_type", {}).items()}
    parking = {k: v for k, v in f["parking"].items() if k != "areas"}
    return {"clock": f["clock"], "stats": stats, "parking": parking, "provenance": f["provenance"]}


@server.tool()
def congestion_hotspots() -> list[dict[str, Any]]:
    """Named streets with the most stopped vehicles right now (vehicles, stopped, mean speed)."""
    return [{k: v for k, v in h.items() if k not in ("x", "y")} for h in _frame()["hotspots"]]


@server.tool()
def smart_junctions() -> list[dict[str, Any]]:
    """The signal-controlled smart crossroads: name, vehicles queuing on the approaches, how many signal links are
    green / yellow / red now, who decides the lights (a TAZYN controller and on which platform, or SUMO's own
    program), the controller's mode and green plan, what happened to the optimizer's recommendations, the
    independent safety monitor's counts, and the simulated per-approach detector readings. Read-only: no tool
    can change a signal; the controller alone decides."""
    names = {j["id"]: j["name"] for j in _network()["smart_junctions"]}
    out = []
    for s in _frame()["signals"]:
        st = s["state"]
        g, y = sum(c in "Gg" for c in st), st.count("y")
        c = s.get("controller")
        out.append(
            {
                "id": s["id"],
                "name": names.get(s["id"], ""),
                "queue": s["queue"],
                "green": g,
                "yellow": y,
                "red": len(st) - g - y,
                "decided_by": s.get("controlled_by", "sumo"),
                "controller": None
                if not c
                else {
                    "platform": c["platform"],
                    "mode": c["mode"],
                    "aspects": {"north_south": c["ns"], "east_west": c["ew"]},
                    "green_plan_s": {"north_south": c["plan_ns_ms"] / 1000, "east_west": c["plan_ew_ms"] / 1000},
                    "recommendations": c["recommendations"],
                    "monitor": c["monitor"],
                    "lost": c["lost"],
                },
                "approach_detectors_simulated": s.get("approaches"),
            }
        )
    return out


@server.tool()
def parking_status() -> list[dict[str, Any]]:
    """Every parking area: name, kind (car park or street parking at a destination), capacity (assumed unless
    stated), vehicles parked now, vehicles driving to it, and free spaces."""
    live = {a["id"]: a for a in _frame()["parking"]["areas"]}
    out = []
    for a in _network()["parking"]:
        cur = live.get(a["id"], {})
        occ, head = cur.get("occupied", 0), cur.get("heading", 0)
        out.append(
            {
                "name": a["name"],
                "kind": a["kind"],
                "capacity": a["capacity"],
                "capacity_source": a["capacity_source"],
                "occupied": occ,
                "heading_there": head,
                "free": a["capacity"] - occ - head,
            }
        )
    return sorted(out, key=lambda r: r["free"])


@server.tool()
def population_summary(top: int = 8) -> dict[str, Any]:
    """Estimated population: city total, how it was estimated, and the `top` densest grid cells with the
    nearest named street. The distribution is an estimate, not census geography."""
    net = _network()
    pop = net["population"]
    named = [s for s in net["streets"] if s["n"]]

    def near(x: float, y: float) -> str:
        best = min(
            named, key=lambda s: min(math.hypot(s["p"][i] - x, s["p"][i + 1] - y) for i in range(0, len(s["p"]), 2))
        )
        return best["n"]

    cells = sorted(pop["cells"], key=lambda c: -c[2])[: max(1, min(top, 20))]
    return {
        "total": pop["total"],
        "source": pop["source"],
        "method": pop["method"],
        "cell_m": pop["cell_m"],
        "densest_cells": [{"residents_est": c[2], "near": near(c[0], c[1])} for c in cells],
    }


@server.tool()
def road_signs_summary(street: str = "") -> dict[str, Any]:
    """Road signs on the map, counted by kind and source: `mapped` = in OpenStreetMap, `suggested` = proposed by
    rule for an engineer to review (not a survey of real signs). Give `street` to list signs on one street."""
    data = _call("/api/city/signs")
    out: dict[str, Any] = {"counts": data["counts"], "note": data["note"]}
    if street:
        hits = [s for s in data["signs"] if street.lower() in s.get("st", "").lower()]
        out["on_street"] = [
            {"kind": s["k"], "source": s["s"], **({"value": s["v"]} if "v" in s else {})} for s in hits[:40]
        ]
    return out


@server.tool()
def street_info(name: str) -> list[dict[str, Any]]:
    """Lanes, speed limit and estimated capacity of the streets whose name contains `name`."""
    seen: dict[tuple, dict[str, Any]] = {}
    for s in _network()["streets"]:
        if name.lower() in s["n"].lower():
            key = (s["n"], tuple(s["l"]), s["v"])
            seen.setdefault(
                key,
                {
                    "street": s["n"],
                    "road_class": s["k"],
                    "lanes_forward": s["l"][0],
                    "lanes_backward": s["l"][1],
                    "lanes_source": "OpenStreetMap" if s["ls"] else "default for road class",
                    "speed_limit_kmh": s["v"],
                    "capacity_veh_per_hour_est": s["cap"],
                },
            )
    return list(seen.values())[:25]


@server.tool()
def post_advisory(title: str, detail: str, category: str, place: str = "") -> dict[str, Any]:
    """Put a suggestion on the operator's advisory board (shown in the dashboard). `category` is one of
    traffic, parking, signage, incident, general. Advisory only: a human decides; nothing is actuated."""
    return _call(
        "/api/city/advisories",
        {"title": title, "detail": detail, "category": category, "place": place, "author": "ai-agent"},
    )


if __name__ == "__main__":
    server.run()
