"""AI agents: MCP server tools (against a fake city API), server config, and the advisory-only boundary."""

import asyncio
import inspect

import pytest
from mcp.server.mcpserver.exceptions import ToolError

from tazyn_agents import agent, mcp_server

FRAME = {
    "clock": "08:10:00",
    "stats": {"on_network": 3, "mean_speed_kmh": 30.0, "stopped": 1, "by_type": {"c": 2, "b": 1}},
    "parking": {"areas": [{"id": "pa_0", "occupied": 18, "heading": 2, "capacity": 20}], "parked": 18, "heading": 2},
    "hotspots": [{"street": "Avenue A", "vehicles": 5, "stopped": 4, "mean_speed_kmh": 3.0, "x": 1, "y": 2}],
    "signals": [{"id": "junction:a", "state": "GGrry", "queue": 7}],
    "provenance": {"map": "real", "traffic": "simulated"},
}
NET = {
    "smart_junctions": [{"id": "junction:a", "name": "A x B"}],
    "parking": [{"id": "pa_0", "name": "Souq", "kind": "street", "capacity": 20, "capacity_source": "assumed"}],
    "population": {
        "total": 100,
        "source": "test",
        "method": "estimate",
        "cell_m": 300,
        "cells": [[0, 0, 60], [900, 0, 40]],
    },
    "streets": [
        {"n": "Avenue A", "k": "primary", "p": [0, 0, 10, 0], "l": [2, 2], "ls": 1, "v": 60, "vs": 1, "cap": 3600}
    ],
}


@pytest.fixture
def fake_api(monkeypatch):
    posted = []

    def call(path, body=None):
        if path.startswith("/api/city/state"):
            return {"status": "running", "frame": FRAME}
        if path == "/api/city/network":
            return NET
        if path == "/api/city/advisories":
            posted.append(body)
            return {"id": 1, **body}
        raise AssertionError(path)

    monkeypatch.setattr(mcp_server, "_call", call)
    mcp_server._static.clear()
    return posted


def test_tools_report_live_state_with_plain_names(fake_api):
    over = mcp_server.city_overview()
    assert over["stats"]["by_type"] == {"car": 2, "bus": 1}
    assert "areas" not in over["parking"] and over["provenance"]["traffic"] == "simulated"
    assert mcp_server.congestion_hotspots() == [
        {"street": "Avenue A", "vehicles": 5, "stopped": 4, "mean_speed_kmh": 3.0}
    ]
    assert mcp_server.smart_junctions()[0] == {
        "id": "junction:a",
        "name": "A x B",
        "queue": 7,
        "green": 2,
        "yellow": 1,
        "red": 2,
        "decided_by": "sumo",  # an older/placeholder frame without controller data
        "controller": None,
        "approach_detectors_simulated": None,
    }
    park = mcp_server.parking_status()[0]
    assert park["free"] == 0 and park["capacity_source"] == "assumed"
    assert mcp_server.population_summary(top=1)["densest_cells"] == [{"residents_est": 60, "near": "Avenue A"}]
    assert mcp_server.street_info("avenue")[0]["capacity_veh_per_hour_est"] == 3600


def test_advisory_is_tagged_as_ai_and_goes_only_to_the_board(fake_api):
    mcp_server.post_advisory("Check queue", "Queue of 7 at A x B.", "traffic", "A x B")
    assert fake_api == [
        {
            "title": "Check queue",
            "detail": "Queue of 7 at A x B.",
            "category": "traffic",
            "place": "A x B",
            "author": "ai-agent",
        }
    ]


def test_no_running_simulation_is_reported_to_the_agent(monkeypatch):
    monkeypatch.setattr(mcp_server, "_call", lambda path, body=None: {"status": "idle", "frame": None})
    with pytest.raises(ToolError, match="no city simulation is running"):
        mcp_server.city_overview()


@pytest.mark.parametrize(
    "url",
    ["http://example.invalid", "http://127.0.0.1.evil.example", "http://localhost@evil.example", "https://127.0.0.1"],
)
def test_api_url_must_be_loopback(monkeypatch, url):
    monkeypatch.setattr(mcp_server, "API", url)
    with pytest.raises(ToolError, match="loopback"):
        mcp_server._call("/api/city/state")


def test_mcp_servers_never_receive_anthropic_credentials(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "placeholder-not-a-key")
    monkeypatch.setenv("ANTHROPIC_AUTH_TOKEN", "placeholder")
    env = agent._server_env()
    assert not any(k.upper().startswith("ANTHROPIC_") for k in env) and "PATH" in env


def test_no_tool_can_actuate_anything():
    """Safety boundary: the tool surface is read-only except the advisory board."""
    tools = {t.name for t in asyncio.run(mcp_server.server.list_tools())}
    assert tools == {
        "city_overview", "congestion_hotspots", "smart_junctions", "parking_status",
        "population_summary", "road_signs_summary", "street_info", "post_advisory",
    }  # fmt: skip
    src = inspect.getsource(mcp_server)
    assert src.count('_call(\n        "/api/city/advisories"') == 1  # the only request with a body
    for forbidden in ("/api/session", "/api/city/start", "/api/city/stop", "/api/city/speed", "inject"):
        assert forbidden not in src


def test_server_config_and_roles():
    servers = agent.load_servers()
    # Exactly the bundled server: adding a third-party MCP server must be a conscious, reviewed change (T-18).
    assert [(s.name, s.command, s.args) for s in servers] == [
        ("tazyn-city", "python", ("-m", "tazyn_agents.mcp_server"))
    ]
    assert set(agent.ROLES) == {"traffic", "parking", "signage", "planner"}
    assert "do not control" in agent._BASE


def test_unknown_role_is_rejected_before_any_api_call():
    with pytest.raises(ValueError, match="unknown role"):
        asyncio.run(agent.run_agent("hello", "hacker", lambda step: None))


def test_smart_junctions_reports_who_decides_and_the_controller_platform(monkeypatch):
    from tazyn_agents import mcp_server

    frame = {
        "signals": [
            {
                "id": "junction:a",
                "state": "GGrr",
                "queue": 3,
                "controlled_by": "tazyn",
                "approaches": {"N": {"queue": 3, "rate_vph": 420.0}},
                "controller": {
                    "platform": "host", "mode": "ADAPTIVE", "ns": "G", "ew": "R", "plan_ns_ms": 24000,
                    "plan_ew_ms": 9000, "recommendations": {"accepted": 4, "rejected": 1, "withheld": 2},
                    "monitor": {"checks": 120, "violations": 0}, "lost": None,
                },
            }
        ]
    }  # fmt: skip
    monkeypatch.setattr(mcp_server, "_frame", lambda: frame)
    monkeypatch.setattr(mcp_server, "_network", lambda: {"smart_junctions": [{"id": "junction:a", "name": "A x B"}]})
    j = mcp_server.smart_junctions()[0]
    assert j["decided_by"] == "tazyn" and j["controller"]["platform"] == "host"
    assert j["controller"]["green_plan_s"] == {"north_south": 24.0, "east_west": 9.0}
    assert j["controller"]["recommendations"]["rejected"] == 1 and j["controller"]["monitor"]["violations"] == 0
