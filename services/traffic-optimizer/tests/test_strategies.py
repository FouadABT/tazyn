from tazyn_optimizer import (
    ApproachObservation,
    Bounds,
    Context,
    FixedTimeStrategy,
    Proposal,
    QueueWeightedStrategy,
    Withheld,
)


def obs(q=None, rate=300.0, conf=0.95, age=0):
    q = q or {"N": 3, "S": 3, "E": 3, "W": 3}
    return {a: ApproachObservation(a, q[a], rate, conf, age) for a in "NSEW"}


def ctx(ns=20000, ew=20000):
    return Context(current_plan_ns_ms=ns, current_plan_ew_ms=ew, bounds=Bounds())


def test_fixed_time_never_proposes():
    assert isinstance(FixedTimeStrategy().propose(obs(), ctx()), Withheld)


def test_heavier_group_gets_more_green():
    p = QueueWeightedStrategy().propose(obs({"N": 2, "S": 1, "E": 20, "W": 4}), ctx())
    assert isinstance(p, Proposal)
    assert p.green_ew_ms > p.green_ns_ms


def test_proposals_always_within_bounds_and_step():
    b = Bounds()
    s = QueueWeightedStrategy()
    for qn in range(0, 80, 7):
        for qe in range(0, 80, 9):
            p = s.propose(obs({"N": qn, "S": 0, "E": qe, "W": 0}, rate=900), ctx())
            assert isinstance(p, Proposal)
            for g, cur in ((p.green_ns_ms, 20000), (p.green_ew_ms, 20000)):
                assert b.min_green_ms <= g <= b.max_green_ms
                assert abs(g - cur) <= b.max_green_step_ms
            assert p.green_ns_ms + p.green_ew_ms + b.clearance_ms <= b.max_cycle_ms


def test_withholds_on_failed_stale_or_low_confidence_data():
    s = QueueWeightedStrategy()
    o = obs()
    o["E"] = ApproachObservation("E", None, None, 0.0, 0)
    assert isinstance(s.propose(o, ctx()), Withheld)
    assert isinstance(s.propose(obs(age=10_000), ctx()), Withheld)
    assert isinstance(s.propose(obs(conf=0.3), ctx()), Withheld)


def test_bounds_from_conf_text():
    b = Bounds.from_conf("min_green_ms = 8000\n# comment\nyellow_ms=4000\nunrelated = 5\n")
    assert b.min_green_ms == 8000 and b.yellow_ms == 4000
