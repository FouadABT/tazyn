"""Talk to the real host controller binary over stdin/stdout (skips with reason if not built)."""

import pytest

from tazyn_orchestrator.paths import host_controller_binary
from tazyn_wire import ControllerClient, SubprocessTransport

pytestmark = pytest.mark.needs_controller


@pytest.fixture
def client():
    try:
        exe = host_controller_binary()
    except FileNotFoundError as exc:
        pytest.skip(f"BLOCKED: {exc}")
    c = ControllerClient(SubprocessTransport([exe, "--sim"]))
    yield c
    c.close()


def test_hello_declares_host_platform(client):
    assert client.platform == "host"  # never mistaken for QNX
    assert client.clock == "simulation"


def test_tick_and_recommendation(client):
    r = client.tick(4000)
    assert r.terminal.get("state") == "NS_GREEN"
    ack = client.recommend(
        rec_id="t1",
        seq=1,
        issued_ms=4000,
        ttl_ms=10000,
        ns_ms=25000,
        ew_ms=15000,
        confidence_permille=900,
        reason="unit test",
    )
    assert ack.accepted
    bad = client.recommend(
        rec_id="t2",
        seq=2,
        issued_ms=4000,
        ttl_ms=10000,
        ns_ms=1000,
        ew_ms=15000,
        confidence_permille=900,
        reason="too short",
    )
    assert not bad.accepted and bad.terminal.get("code") == "TIMING_OUT_OF_BOUNDS"
