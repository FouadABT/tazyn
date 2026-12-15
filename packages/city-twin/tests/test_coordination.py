"""Adversarial participant ordering, cancellation acknowledgements and deferred reroutes."""

from types import SimpleNamespace
from unittest.mock import Mock

import pytest
import traci

from tazyn_city.emergency import Ambulance, Ambulances
from tazyn_city.incidents import History

JUNCTION = "junction:shared"


class Edge:
    def __init__(self, edge_id):
        self.key = edge_id
        self.turns = []

    def getID(self):
        return self.key

    def getFunction(self):
        return ""

    def getName(self):
        return self.key

    def getLength(self):
        return 50

    def getSpeed(self):
        return 10

    def getFromNode(self):
        return self.key[0]

    def getToNode(self):
        return self.key[1]

    def getShape(self):
        return [(0, 0), (1, 1)]

    def getAllowedOutgoing(self, kind):
        assert kind == "emergency"
        return self.turns


@pytest.fixture
def scene(monkeypatch):
    # AB -> BC -> CD -> DE. Viable detours leave at B or C then rejoin at D.
    edges = [Edge(x) for x in ("ab", "bc", "cd", "de", "bf", "fd", "cg", "gd", "zz")]
    for edge in edges:
        edge.turns = [e for e in edges if edge.getToNode() == e.getFromNode()]
    net = SimpleNamespace(getEdges=lambda: edges)
    links = [SimpleNamespace(from_edge="ab", group="NS"), SimpleNamespace(from_edge="zz", group="EW")]
    fleet = Ambulances(net, {JUNCTION: SimpleNamespace(links=links)}, run_id="run:a")
    route = ("ab", "bc", "cd", "de")
    a = Ambulance("ambulance-1", JUNCTION, "N", route=route, remaining=route)
    fleet.items.append(a)
    vehicle = Mock()
    vehicle.getRouteIndex.return_value = 0
    vehicle.getLanePosition.return_value = 1
    vehicle.getPosition.return_value = (1, 1)
    vehicle.getRoute.side_effect = lambda vid: next(x.route for x in fleet.items if x.vid == vid)
    vehicle.getRoadID.side_effect = lambda vid: vehicle.getRoute(vid)[vehicle.getRouteIndex(vid)]
    monkeypatch.setattr(traci, "vehicle", vehicle)
    return fleet, a, vehicle


def approval(p):
    return dict(
        run_id=p.run_id,
        ambulance_id=p.ambulance_id,
        proposal_id=p.id,
        route_version=p.route_version,
        actor="user:ana",
        decision="approve",
        reason="Route open",
        recheck=lambda: None,
    )


def test_passing_the_turn_rejects_queued_approval_and_replay(scene):
    fleet, a, vehicle = scene
    fleet.roads.update("cd", "closed", 1)
    fleet.step(2, {})
    p = next(p for p in a.proposals if p.turn_edge == "ab")
    fleet.decision(**approval(p))
    vehicle.getRouteIndex.return_value = 1
    fleet.step(3, {})
    assert p.status == "expired" and a.route_version == 1
    assert any(x.status == "pending" and x.id != p.id for x in a.proposals)
    fleet.decision(**approval(p))
    fleet.step(4, {})
    vehicle.setRoute.assert_not_called()
    assert sum(e.get("proposal_id") == p.id and e.get("verdict") == "expired" for e in fleet.events) == 1


@pytest.mark.parametrize("reason", ["decline", "expired", "closed_again", "mismatched_readback", "revoked"])
def test_closure_or_permission_changes_and_unconfirmed_route_never_report_success(scene, reason):
    fleet, a, vehicle = scene
    fleet.roads.update("cd", "closed", 1)
    fleet.step(2, {})
    p = a.proposals[0]
    args = approval(p)
    if reason == "decline":
        args["decision"] = "decline"
    elif reason == "closed_again":
        fleet.roads.update("cd", "open", 3)
        fleet.roads.update("cd", "closed", 4)
    elif reason == "revoked":
        args["recheck"] = lambda: "Credential revoked"
    fleet.decision(**args)
    fleet.step(124 if reason == "expired" else 5, {})
    if reason == "mismatched_readback":
        vehicle.setRoute.assert_called_once()
        assert p.status == "unconfirmed" and a.uncertain
    else:
        vehicle.setRoute.assert_not_called()
        assert p.status == ("declined" if reason == "decline" else "expired")
    assert a.route_version == 1


@pytest.mark.parametrize("outcome", ["REJECTED", "LOST", "ACCEPTED"])
def test_shared_priority_waits_for_owner_and_keeps_cancellation_verdict(scene, outcome):
    fleet, a, _ = scene
    b = Ambulance("ambulance-2", JUNCTION, "N", route=a.route, remaining=a.route)
    c = Ambulance("ambulance-3", JUNCTION, "W", route=("zz",), remaining=("zz",))
    fleet.items.extend((b, c))
    ctl = Mock()
    ctl.request_emergency.return_value = ctl.clear_emergency.return_value = "QUEUED"
    ctl.emergency_status.side_effect = lambda rid: "REJECTED" if c.vid in rid else "ACCEPTED"
    ctl.clear_status.return_value = outcome
    ctl.report.return_value = {"preempt": "NS", "lost": None}
    controllers = {JUNCTION: ctl}
    fleet.step(1, controllers)
    fleet.reconcile(controllers)
    owner, waiting, opposing = [next(iter(x.requests.values())) for x in (a, b, c)]
    assert len({owner.req_id, waiting.req_id, opposing.req_id}) == 3
    assert (owner.verdict, waiting.verdict, opposing.verdict) == ("ACCEPTED", "WAITING", "REJECTED")
    assert ctl.request_emergency.call_count == 2
    for _ in range(14):
        assert fleet.dispatch(JUNCTION).status.startswith("failed:")
    assert len(fleet.items) == 3
    fleet.step(2, controllers, arrived={a.vid})
    assert owner.state == "clearing" and a.status == "arrived"
    fleet.reconcile(controllers)
    assert owner.clear_verdict == outcome
    assert owner.state == ("cleared" if outcome == "ACCEPTED" else "unconfirmed")
    ctl.clear_emergency.assert_called_once_with(owner.req_id)
    assert waiting.verdict == "WAITING"
    if outcome != "ACCEPTED":
        fleet.step(3, controllers)
        assert waiting.verdict == "WAITING"
        ctl.report.return_value = {"preempt": "none", "lost": None}
        fleet.reconcile(controllers)
    fleet.step(4, controllers)
    fleet.reconcile(controllers)
    assert waiting.verdict == "ACCEPTED"
    assert not b.arrived_s


def test_closure_retires_only_affected_priority(scene):
    fleet, a, _ = scene
    b = Ambulance("ambulance-2", JUNCTION, "W", route=("zz",), remaining=("zz",))
    fleet.items.append(b)
    ctl = Mock()
    ctl.request_emergency.return_value = ctl.clear_emergency.return_value = "QUEUED"
    ctl.emergency_status.return_value = "ACCEPTED"
    ctl.clear_status.return_value = "LOST"
    ctl.report.return_value = {"lost": "disconnected"}
    controllers = {JUNCTION: ctl}
    fleet.step(1, controllers)
    fleet.reconcile(controllers)
    fleet.roads.update("cd", "closed", 2)
    fleet.step(2, controllers)
    fleet.reconcile(controllers)
    req = next(iter(a.requests.values()))
    ctl.clear_emergency.assert_called_once_with(req.req_id)
    assert req.state == "unconfirmed" and a.held
    assert next(iter(b.requests.values())).state == "requested" and not b.held


def test_disappearance_or_teleport_never_confirms_arrival(scene):
    fleet, a, vehicle = scene
    fleet.step(1, {})
    vehicle.getRouteIndex.side_effect = traci.TraCIException("unavailable")
    fleet.step(2, {})
    assert a.status == "unconfirmed" and a.arrived_s is None
    b = Ambulance("ambulance-2", JUNCTION, "N", route=a.route, remaining=a.route)
    fleet.items.append(b)
    fleet.step(3, {}, teleported={b.vid}, arrived={b.vid})
    assert b.status == "unconfirmed" and b.arrived_s is None


def test_history_event_identity_and_queue_sample_clock():
    h = History("run:1")
    h.append(10, "trip", "entered")
    other = History("run:2")
    other.append(10, "trip", "entered")
    assert h.events[0]["id"] != other.events[0]["id"]
    for t in (1, 1.25, 4, 6):
        h.observe(t, [{"id": JUNCTION, "queue": int(t), "controller": None}])
    assert list(h.samples) == [{"t_s": 1, "queues": {JUNCTION: 1}}, {"t_s": 6, "queues": {JUNCTION: 6}}]
