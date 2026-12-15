"""Deterministic checks for realtime batching without starting SUMO or contacting a gateway."""

import threading
from contextlib import closing
from unittest.mock import Mock

import pytest

from tazyn_city import live
from tazyn_city.signal_bridge import ApproachDetectors, Reading, SignalController
from tazyn_city.signal_groups import LinkMap, SignalGroupMap


def _agent(clock: str) -> Mock:
    agent = Mock(spec=SignalController)
    agent.report.return_value = {"clock": clock}
    agent.advance.return_value = ("R", "R")
    return agent


def _maps(ids: list[str]) -> dict[str, SignalGroupMap]:
    links = (LinkMap(0, "a", "NS", "N", "G"), LinkMap(1, "b", "EW", "E", "G"))
    return {jid: SignalGroupMap(jid, f"tls-{jid}", 2, links) for jid in ids}


@pytest.mark.parametrize("clocks", [[], ["simulation"] * 5, ["realtime"], ["simulation", "realtime"]])
def test_no_pool_for_fewer_than_two_realtime_agents(monkeypatch: pytest.MonkeyPatch, clocks: list[str]) -> None:
    owner = threading.current_thread()
    pool = Mock()
    monkeypatch.setattr(live, "ThreadPoolExecutor", pool)
    publish = Mock()
    monkeypatch.setattr(live.traci.trafficlight, "setRedYellowGreenState", publish)

    def advance(t_ms: int, readings: dict[str, Reading]) -> tuple[str, str]:
        assert threading.current_thread() is owner
        assert t_ms == 250 and readings == {}
        return "R", "R"

    agents = {str(i): _agent(clock) for i, clock in enumerate(clocks)}
    for agent in agents.values():
        agent.advance.side_effect = advance
    with closing(live._SignalPoller(agents)) as poller:
        detectors = {jid: ApproachDetectors({}) for jid in agents}
        poller.step(100.25, 250, detectors, _maps(list(agents)))
    pool.assert_not_called()
    assert publish.call_count == len(clocks)


def test_concurrent_reads_are_bounded_per_tick_and_traci_stays_on_owner(monkeypatch: pytest.MonkeyPatch) -> None:
    owner = threading.current_thread()
    agents = {"a": _agent("realtime"), "b": _agent("simulation"), "c": _agent("realtime")}
    maps = _maps(list(agents))
    workers: set[threading.Thread] = set()
    both_active = threading.Barrier(2, timeout=10)
    detector_calls: list[str] = []
    published: list[tuple[str, str]] = []
    detectors = {}
    expected = {"N": Reading(2, 180, 0.8)}

    def detector(jid: str, t: float) -> dict[str, Reading]:
        assert threading.current_thread() is owner
        assert t in (100.25, 100.5)
        detector_calls.append(jid)
        return expected.copy()

    def advance(jid: str, t_ms: int, samples: dict[str, Reading]) -> tuple[str, str]:
        assert samples == expected
        assert detector_calls == list(agents)
        assert t_ms in (250, 500)
        if jid == "b":
            assert threading.current_thread() is owner
            return "R", "G"
        assert threading.current_thread() is not owner
        workers.add(threading.current_thread())
        both_active.wait()
        return ("G", "R") if jid == "a" else ("R", "R")

    def publish(tls_id: str, state: str) -> None:
        assert threading.current_thread() is owner
        published.append((tls_id, state))

    for jid, agent in agents.items():
        detectors[jid] = Mock(spec=ApproachDetectors)
        detectors[jid].read.side_effect = lambda t, key=jid: detector(key, t)
        agent.advance.side_effect = lambda t, samples, key=jid: advance(key, t, samples)
    monkeypatch.setattr(live.traci.trafficlight, "setRedYellowGreenState", publish)
    with closing(live._SignalPoller(agents)) as poller:
        for tick in (250, 500):
            detector_calls.clear()
            published.clear()
            readings = poller.step(100 + tick / 1000, tick, detectors, maps)
            assert published == [("tls-a", "Gr"), ("tls-b", "rG"), ("tls-c", "rr")]
            assert readings == {jid: {"N": {"queue": 2, "rate_vph": 180}} for jid in agents}
    assert len(workers) == 2
    assert all(not thread.is_alive() for thread in workers)
    for agent in agents.values():
        assert agent.advance.call_count == 2


def test_failed_batch_joins_workers_and_publishes_no_partial_decisions(monkeypatch: pytest.MonkeyPatch) -> None:
    agents = {jid: _agent("realtime") for jid in ("a", "b")}
    agents["b"].advance.side_effect = RuntimeError("poll failed")
    detectors = {jid: ApproachDetectors({}) for jid in agents}
    publish = Mock()
    monkeypatch.setattr(live.traci.trafficlight, "setRedYellowGreenState", publish)
    with pytest.raises(RuntimeError, match="poll failed"), closing(live._SignalPoller(agents)) as poller:
        poller.step(100.25, 250, detectors, _maps(list(agents)))
    publish.assert_not_called()
    for agent in agents.values():
        agent.advance.assert_called_once()
