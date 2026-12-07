"""Runner modes against the real host binary (simulation and realtime clocks)."""

import time

import pytest

from tazyn_orchestrator import Runner
from tazyn_orchestrator.paths import host_controller_binary, repo_root, scenarios_dir
from tazyn_orchestrator.runner import parse_conf
from tazyn_sim import load_all
from tazyn_wire import ControllerClient, SubprocessTransport

CONF = repo_root() / "edge/qnx-controller/config/demo_intersection.conf"


def _scenario(sid="s1-balanced"):
    return next(s for s in load_all(scenarios_dir()) if s.id == sid)


def test_parse_conf_reads_demo_config():
    c = parse_conf(CONF)
    assert c["yellow_ms"] == 3500 and c["min_green_ms"] == 7000


@pytest.mark.needs_controller
def test_realtime_mode_uses_controller_clock_and_decides_by_elapsed_time():
    try:
        exe = host_controller_binary()
    except FileNotFoundError as exc:
        pytest.skip(f"BLOCKED: {exc}")
    client = ControllerClient(SubprocessTransport([exe, "--realtime", "--period-ms", "50", "--config", CONF]))
    try:
        r = Runner(_scenario(), "queue-weighted", client, CONF)
        assert r.realtime and client.clock == "realtime"
        for _ in range(30):
            r.step()
            time.sleep(0.1)
        f = r.frame()
        assert f["source"]["clock"] == "realtime"
        assert f["source"]["controller"] == "host-controller"
        assert f["t_ms"] >= 2500  # controller time, not simulator steps
        assert r.decisions, "optimizer must have been consulted at least once"
        assert r.monitor.ok
    finally:
        client.close()
