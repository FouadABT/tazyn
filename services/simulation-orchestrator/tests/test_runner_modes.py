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


@pytest.mark.needs_controller
def test_s4_immediate_clear_shows_every_yellow_sample():
    from tazyn_orchestrator import open_host_controller

    client = open_host_controller(CONF)
    try:
        r = Runner(_scenario("s4-emergency-priority"), "fixed-time", client, CONF)
        frames = {}
        while r.t_ms < 329000 and not r.done:
            f = r.step()
            if r.t_ms >= 325000:
                frames[r.t_ms] = f["signal"]["state"]
                assert frames[r.t_ms] == client.query().terminal.get("state")
        assert all(frames[t] == "EW_YELLOW" for t in range(325000, 328500, 500))
        assert frames[328500] == "ALL_RED_AFTER_EW"
        assert r.monitor.ok
    finally:
        client.close()


def test_live_session_does_not_reuse_green_on_gateway_error_or_replay_events_at_attachment():
    class Script:
        hello = "HELLO v=1 platform=qnx clock=realtime"
        replies = iter(
            [
                "STATE v=1 t=600000 state=NS_GREEN mode=FIXED_TIME ns=G ew=R elapsed=4000",
                "STATE v=1 t=600500 state=NS_GREEN mode=FIXED_TIME ns=G ew=R elapsed=4500",
                "ERR v=1 code=CONTROLLER_UNREACHABLE",
            ]
        )

        def exchange(self, line):
            assert line.startswith("QUERY")
            return [next(self.replies)]

    r = Runner(_scenario("s4-emergency-priority"), "fixed-time", ControllerClient(Script()), CONF)
    assert r.seq > 1_700_000_000_000
    assert r.step()["signal"]["ns"] == "G" and r.t_ms == 500 and not r.emergencies
    f = r.step()
    assert "CONTROLLER_UNREACHABLE" in f["error"]
    assert f["signal"]["ns"] is None and f["signal"]["state"] == "LOST" and r.done
    assert not r.monitor.ok
