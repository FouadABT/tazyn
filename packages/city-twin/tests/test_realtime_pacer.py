"""Controlled clock tests for the realtime city, independent of scheduler load."""

import threading

import pytest

from tazyn_city import live


class Clock(threading.Event):
    now = 82.0
    oversleep = 0.0

    def wait(self, timeout: float | None = None) -> bool:
        assert timeout is not None and timeout > 0
        self.now += timeout + self.oversleep
        return self.is_set()


def test_deadlines_include_second_poll_and_absorb_variable_work(monkeypatch):
    clock, pacer = Clock(), live._RealtimePacer()
    monkeypatch.setattr(live.time, "monotonic", lambda: clock.now)
    starts = []
    for i, cost in enumerate((0.04, 0.13, 0.02, 0.01), 1):
        assert pacer.wait(i / 4, clock)
        starts.append(clock.now)
        clock.now += cost
        pacer.finish(i / 4)
    assert starts == pytest.approx([82, 82.25, 82.5, 82.75])
    assert pacer.stalls == 0
    clock.set()
    assert not pacer.wait(1.25, clock)


def test_stall_count_reanchors_without_fast_forward(monkeypatch):
    clock, pacer = Clock(), live._RealtimePacer()
    monkeypatch.setattr(live.time, "monotonic", lambda: clock.now)
    assert pacer.wait(0.25, clock)
    clock.now += 0.65
    pacer.finish(0.25)
    assert pacer.stalls == 1 and pacer.max_stall_s == pytest.approx(0.65)
    assert pacer.wait(0.5, clock)
    assert clock.now == pytest.approx(82.90)


def test_late_step_reports_distinct_host_stages_without_counting_a_subthreshold_stall(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    clock, pacer = Clock(), live._RealtimePacer()
    monkeypatch.setattr(live.time, "monotonic", lambda: clock.now)
    assert pacer.wait(0.25, clock)
    pacer.finish(0.25)
    clock.now += 0.125
    clock.oversleep = 0.03125
    assert pacer.wait(0.50, clock)
    clock.now += 0.0625
    pacer.begin_poll()
    clock.now += 0.25
    pacer.published()
    clock.now += 0.125
    pacer.finish(0.50)
    assert pacer.stalls == 0
    assert len(caplog.records) == 1
    assert "sample start +0.031 s, finish +0.469 s from deadline" in caplog.text
    assert "ready -0.125 s, commands 0.062 s, poll and apply 0.250 s, frame 0.125 s" in caplog.text


@pytest.mark.parametrize("where", ["work", "sleep"])
def test_five_second_abort_applies_to_work_and_oversleep(where, monkeypatch):
    clock, pacer = Clock(), live._RealtimePacer()
    monkeypatch.setattr(live.time, "monotonic", lambda: clock.now)
    assert pacer.wait(0.25, clock)
    with pytest.raises(RuntimeError, match=r"5\.1 s behind"):
        if where == "work":
            clock.now += 5.1
            pacer.finish(0.25)
        else:
            clock.oversleep = 5.1
            pacer.wait(0.50, clock)
