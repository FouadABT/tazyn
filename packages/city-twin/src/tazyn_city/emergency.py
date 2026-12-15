"""Simulated ambulances that ask the smart crossroads for emergency preemption (E11).

An operator (or a test) dispatches an ambulance towards a smart crossroad. SUMO drives it along a route that
crosses that crossroad. When it comes within :data:`REQUEST_M` of the stop line of ANY smart crossroad on its
remaining route, the bridge sends that crossroad's controller an ``EMERG`` request for the signal group of the
approach it is on, refreshes it while the ambulance approaches, and clears it once the ambulance is past.

The bridge only *requests*. The TAZYN controller validates the request (TTL, conflicting request, fault state)
and decides when and how that group gets green: it ends a conflicting green once its minimum is served, always
passes through yellow and all red, and caps the hold. Ambulances are simulated vehicles; nothing here talks to
real equipment or real emergency services.

Must run on the thread that owns the TraCI connection.
"""

from __future__ import annotations

import math
import random
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Protocol

import sumolib
import traci

from .incidents import PROPOSAL_TTL_S, Detour, Roads
from .signal_groups import SignalGroupMap

AMBULANCE_TYPE = "tazyn_ambulance"
AMBULANCE_CODE = "a"  # vehicle type code in frames (see apps/command-center/src/lib/cars.ts)
REQUEST_M = 300.0  # ask for preemption this far before the stop line (about 20 s at 50 km/h)
REFRESH_S = 10.0  # refresh a pending request this often while the ambulance approaches
TTL_MS = 30000  # each request expires on its own if the bridge goes quiet (controller limit: 60 s)
UPSTREAM_M = 600.0  # the ambulance starts about this far before the crossroad it is sent to
DOWNSTREAM_M = 200.0
MAX_ACTIVE = 3


class PreemptingController(Protocol):
    """Requests are queued and sent with the crossroad's next step; the verdict follows via emergency_status."""

    def request_emergency(self, req_id: str, group: str, ttl_ms: int) -> str: ...
    def clear_emergency(self, req_id: str) -> str: ...
    def emergency_status(self, req_id: str) -> str: ...
    def clear_status(self, req_id: str) -> str: ...


@dataclass
class _Request:
    junction: str
    edge: str  # the approach edge whose stop line the ambulance is heading for
    group: str
    req_id: str
    sent_at: float | None = None
    verdict: str = "-"
    state: str = "approaching"
    route_version: int = 1
    clear_verdict: str | None = None
    may_be_active: bool = False


@dataclass
class Ambulance:
    vid: str
    target: str
    approach: str
    status: str = "dispatched"  # dispatched | driving | arrived | failed: <why>
    requests: dict[str, _Request] = field(default_factory=dict)
    x: float | None = None
    y: float | None = None
    route: tuple[str, ...] = ()
    remaining: tuple[str, ...] = ()
    road: str = ""
    pos: float = 0.0
    route_version: int = 1
    held: bool = False
    priority: bool = True
    proposals: list[Detour] = field(default_factory=list)
    planned_at: tuple[int, str] | None = None
    dispatch_s: float = 0.0
    departed_s: float | None = None
    arrived_s: float | None = None
    crossed_s: float | None = None
    uncertain: bool = False

    @property
    def incident_id(self) -> str:
        return f"incident:{self.vid}"

    @property
    def active(self) -> bool:
        return self.status in ("dispatched", "driving")


def _heading(e: sumolib.net.edge.Edge) -> tuple[float, float]:
    (x0, y0), (x1, y1) = e.getFromNode().getCoord(), e.getToNode().getCoord()
    d = math.hypot(x1 - x0, y1 - y0) or 1.0
    return (x1 - x0) / d, (y1 - y0) / d


def _straightest(cur: sumolib.net.edge.Edge, options: list[sumolib.net.edge.Edge], forward: bool) -> Any:
    hx, hy = _heading(cur)
    best, score = None, -2.0
    for e in options:
        if e.getFunction() == "internal" or not e.allows("emergency"):
            continue
        # never a U-turn: the next edge must not lead back to where the current one came from
        if forward and e.getToNode() == cur.getFromNode():
            continue
        if not forward and e.getFromNode() == cur.getToNode():
            continue
        ex, ey = _heading(e)
        s = ex * hx + ey * hy
        if s > score:
            best, score = e, s
    return best


def plan_route(net: sumolib.net.Net, m: SignalGroupMap, approach: str | None, rng: random.Random) -> list[str]:
    """Edge IDs of a route that enters the crossroad from ``approach`` (N/S/E/W, random if None)."""
    approaches = m.approaches()
    if approach is None:
        approach = rng.choice(sorted(approaches))
    if approach not in approaches:
        raise ValueError(f"{m.junction_id} has no approach {approach!r} (has {sorted(approaches)})")
    entry = net.getEdge(rng.choice(approaches[approach]))
    path, total, cur = [entry], 0.0, entry
    while total < UPSTREAM_M:
        prev = _straightest(cur, list(cur.getIncoming()), forward=False)
        if prev is None or prev in path:
            break
        path.insert(0, prev)
        total += prev.getLength()
        cur = prev
    total, cur = 0.0, entry
    while total < DOWNSTREAM_M:
        nxt = _straightest(cur, list(cur.getOutgoing()), forward=True)
        if nxt is None or nxt in path:
            break
        path.append(nxt)
        total += nxt.getLength()
        cur = nxt
    if path[-1] == entry:
        raise ValueError(f"{m.junction_id}: no way out of the crossroad from approach {approach}")
    return [e.getID() for e in path]


class Ambulances:
    """Simulated emergency trips, owned by the TraCI thread. Never derives or commands a signal."""

    def __init__(
        self, net: sumolib.net.Net, maps: dict[str, SignalGroupMap], seed: int = 112, run_id: str = "run:standalone"
    ) -> None:
        self.net = net
        self.maps = maps
        self.run_id = run_id
        self.roads = Roads(net)
        self.rng = random.Random(seed)  # noqa: S311 - simulation RNG, not crypto
        self.items: list[Ambulance] = []
        self.recent: deque[Ambulance] = deque(maxlen=12)
        self._n = self._proposal_seq = 0
        self._type_ready = False
        self._approach = {link.from_edge: (jid, link.group) for jid, mp in maps.items() for link in mp.links}
        self.events: list[dict[str, Any]] = []
        self._decisions: list[dict[str, Any]] = []
        self._unresolved: set[tuple[str, str]] = set()

    def _event(self, a: Ambulance, kind: str, detail: str, **fields: Any) -> None:
        self.events.append(
            {
                "kind": kind,
                "detail": detail,
                "ambulance_id": a.vid,
                "incident_id": a.incident_id,
                "junction": a.target,
                "route_version": a.route_version,
                **fields,
            }
        )

    def _request_event(self, a: Ambulance, req: _Request) -> None:
        verdict = req.clear_verdict if req.clear_verdict is not None else req.verdict
        action = "Cancellation" if req.clear_verdict is not None else "Priority"
        self._event(
            a,
            "request",
            f"{action} {req.group} · {verdict} · {req.state}",
            request_id=req.req_id,
            junction=req.junction,
            route_version=req.route_version,
            group=req.group,
            verdict=verdict,
            clear_verdict=req.clear_verdict,
            state=req.state,
        )

    def _ensure_type(self) -> None:
        if self._type_ready:
            return
        traci.vehicletype.copy("DEFAULT_VEHTYPE", AMBULANCE_TYPE)
        traci.vehicletype.setVehicleClass(AMBULANCE_TYPE, "emergency")
        traci.vehicletype.setShapeClass(AMBULANCE_TYPE, "emergency")
        traci.vehicletype.setColor(AMBULANCE_TYPE, (245, 245, 245, 255))
        traci.vehicletype.setLength(AMBULANCE_TYPE, 6.0)
        self._type_ready = True

    def dispatch(self, junction: str, approach: str | None = None, *, t: float = 0, priority: bool = True) -> Ambulance:
        """Send a simulated ambulance. A failed dispatch can never evict a live vehicle."""
        self._n += 1
        amb = Ambulance(f"ambulance-{self._n}", junction, approach or "?", dispatch_s=t, priority=priority)
        try:
            if sum(a.active for a in self.items) >= MAX_ACTIVE:
                raise ValueError(f"at most {MAX_ACTIVE} ambulances at a time")
            if junction not in self.maps:
                raise ValueError(f"{junction} is not a smart crossroad of this run")
            edges = plan_route(self.net, self.maps[junction], approach, self.rng)
            amb.approach = next(
                (lk.approach for lk in self.maps[junction].links if lk.from_edge in edges), amb.approach
            )
            if edges[0] in self.roads.closed:
                raise ValueError("dispatch road is closed")
            self._ensure_type()
            traci.route.add(f"{amb.vid}-route", edges)
            traci.vehicle.add(amb.vid, f"{amb.vid}-route", typeID=AMBULANCE_TYPE, departLane="best", departSpeed="max")
            amb.route = amb.remaining = tuple(edges)
            self.items.append(amb)
        except (ValueError, traci.TraCIException) as exc:
            amb.status = f"failed: {exc}"
            self.recent.append(amb)
        self._event(amb, "dispatch", f"{amb.vid} · {amb.status}", route=amb.route)
        return amb

    def closure(self, edge: str, status: str, actor: str, t: float) -> None:
        """A confirmed obstruction stops traffic on that simulated edge. Never reroute by closing it."""
        if edge not in self.roads.edges or (status == "reported" and edge in self.roads.closed):
            self.events.append({"kind": "closure_rejected", "detail": f"Cannot mark {edge} {status}", "actor": actor})
            return
        if (status == "closed") != (edge in self.roads.closed):
            # Speed zero blocks ordinary traffic as well. Lane permissions remain intact:
            # SUMO must not reroute an ambulance automatically because a turn became disallowed.
            for lane in self.roads.edges[edge].getLanes():
                traci.lane.setMaxSpeed(lane.getID(), 0.0 if status == "closed" else lane.getSpeed())
        self.roads.update(edge, status, t)
        detail = f"{self.roads.street(edge)} · {status}"
        affected = [
            a
            for a in self.items
            if a.active and (edge in a.remaining or any(edge in p.path and p.status == "pending" for p in a.proposals))
        ]
        if not affected:
            self.events.append({"kind": "closure", "detail": detail, "actor": actor, "edge": edge})
        for a in affected:
            self._event(a, "closure", detail, actor=actor, edge=edge)

    def decision(self, **command: Any) -> None:
        self._decisions.append(command)

    def _outcome(self, amb: Ambulance, p: Detour, status: str, reason: str) -> None:
        p.status, p.reason = status, reason
        self._event(
            amb,
            "detour",
            f"Detour {status} · {reason}",
            proposal_id=p.id,
            actor=p.actor,
            route_version=p.route_version,
            verdict=status,
            path=p.path,
        )

    def _apply_decision(self, command: dict[str, Any], t: float) -> None:
        a = next((a for a in self.items if a.vid == command["ambulance_id"]), None)
        if self.run_id != command["run_id"]:
            return
        p = next((p for p in a.proposals if p.id == command["proposal_id"]), None) if a else None
        if a is None or p is None:
            # A decision can arrive during the last step of a trip or while a previous proposal
            # is being replaced. Make this race auditable even if the trip has left the live window.
            self.events.append(
                {
                    "kind": "detour",
                    "detail": "Detour expired · Trip or proposal is no longer active",
                    "ambulance_id": command["ambulance_id"],
                    "proposal_id": command["proposal_id"],
                    "route_version": command["route_version"],
                    "actor": command["actor"],
                    "reason": command["reason"],
                    "verdict": "expired",
                }
            )
            return
        if p.status != "pending" or p.route_version != command["route_version"]:
            return
        p.actor = command["actor"]
        decision, reason = command["decision"], command["reason"]
        self._event(
            a,
            "decision",
            f"Operator chose {decision}",
            actor=p.actor,
            reason=reason,
            proposal_id=p.id,
            route_version=p.route_version,
            verdict=decision,
        )
        problem = command["recheck"]()
        if problem:
            self._outcome(a, p, "expired", problem)
            return
        if decision == "decline":
            self._outcome(a, p, "declined", reason)
            return
        if (
            not a.active
            or a.status != "driving"
            or a.uncertain
            or p.route_version != a.route_version
            or p.closure_revision != self.roads.revision
            or t >= p.expires_s
        ):
            self._outcome(a, p, "expired", "The trip, closure or time limit changed")
            return
        if a.road not in p.original or p.original.index(a.road) > p.original.index(p.turn_edge):
            self._outcome(a, p, "expired", "Ambulance passed the turn or is already inside a junction")
            return
        i = p.original.index(a.road)
        path = p.path[i:]
        if p.original[i:] != a.remaining or path[0] != a.road or path[-1] != a.route[-1] or not self.roads.valid(path):
            self._outcome(a, p, "expired", "The approved path no longer matches the vehicle or available roads")
            return
        # Ask SUMO only once. A missing reply must never become confirmation or a blind retry.
        try:
            traci.vehicle.setRoute(a.vid, list(path))
            observed = tuple(traci.vehicle.getRoute(a.vid))[traci.vehicle.getRouteIndex(a.vid) :]
            confirmed = observed == path and traci.vehicle.isRouteValid(a.vid)
        except traci.TraCIException:
            confirmed = False
        if not confirmed:
            a.uncertain = True
            self._outcome(a, p, "unconfirmed", "SUMO could not confirm the new route. Review the trip.")
            return
        self._outcome(a, p, "applied", "SUMO confirmed the approved route")
        a.route_version += 1
        a.route = a.remaining = path

    def _plan(self, a: Ambulance, t: float) -> None:
        blocked = not self.roads.closed.isdisjoint(a.remaining)
        hold = blocked or a.uncertain
        if hold != a.held:
            traci.vehicle.setSpeed(a.vid, 0.0 if hold else -1.0)
            a.held = hold
        for p in a.proposals:
            if p.status == "pending" and (
                not blocked
                or p.closure_revision != self.roads.revision
                or a.route_version != p.route_version
                or a.road not in p.original
                or p.original.index(a.road) > p.original.index(p.turn_edge)
                or t >= p.expires_s
                or a.uncertain
            ):
                self._outcome(a, p, "expired", "Road, position, route or expiry changed")
        if not blocked or a.uncertain or a.road not in self.roads.edges:
            return
        key = (self.roads.revision, a.road)
        if any(p.status == "pending" for p in a.proposals) or (
            key == a.planned_at
            and (
                not a.proposals
                or any(p.status == "declined" and p.closure_revision == self.roads.revision for p in a.proposals)
            )
        ):
            return
        a.planned_at = key
        fresh = []
        for path, turn in self.roads.alternatives(a.remaining):
            self._proposal_seq += 1
            p = Detour(
                f"detour:{self._proposal_seq}",
                self.run_id,
                a.vid,
                a.route_version,
                self.roads.revision,
                path,
                a.remaining,
                turn,
                t + PROPOSAL_TTL_S,
            )
            fresh.append(p)
            self._event(
                a,
                "proposal",
                "Detour awaits traffic operator approval",
                proposal_id=p.id,
                path=path,
                turn_edge=turn,
                expires_s=p.expires_s,
                closure_revision=p.closure_revision,
            )
        if not fresh:
            self._event(a, "blocked", "No route found. Review the closure and last known position.")
        a.proposals = fresh

    def _observe(self, a: Ambulance, t: float, arrived: set[str], teleported: set[str]) -> None:
        if a.vid in teleported or a.vid in arrived:
            if a.vid in teleported or a.uncertain:
                a.status = "unconfirmed"
            else:
                a.status, a.arrived_s = "arrived", t
            self._event(a, "trip", f"{a.vid} · {a.status}")
            return
        try:
            idx = traci.vehicle.getRouteIndex(a.vid)
            if idx < 0:
                return
            route = tuple(traci.vehicle.getRoute(a.vid))
            road = traci.vehicle.getRoadID(a.vid)
            a.pos = traci.vehicle.getLanePosition(a.vid)
            a.x, a.y = traci.vehicle.getPosition(a.vid)
        except traci.TraCIException:
            a.status = "unconfirmed"
            self._event(a, "trip", "Vehicle unavailable. Arrival unconfirmed.")
            return
        if a.departed_s is None:
            a.departed_s = t
            self._event(a, "trip", "Vehicle entered the simulation")
        a.status = "driving"
        remaining = route[idx:]
        if not remaining or a.route[-len(remaining) :] != remaining:
            if not a.uncertain:
                self._event(a, "trip", "Unexpected route change. Operator review required.")
            a.uncertain = True
        if (
            not a.uncertain
            and a.crossed_s is None
            and road == route[idx]
            and any(self._approach.get(e, ("", ""))[0] == a.target for e in route[:idx])
        ):
            a.crossed_s = t
            self._event(a, "crossing", "Vehicle passed the target intersection")
        a.remaining, a.road = remaining, road

    def step(
        self,
        t: float,
        controllers: dict[str, Any],
        *,
        arrived: set[str] | None = None,
        teleported: set[str] | None = None,
    ) -> None:
        for a in self.items:
            if a.active:
                self._observe(a, t, arrived or set(), teleported or set())
        for command in self._decisions:
            self._apply_decision(command, t)
        self._decisions.clear()
        # Retire old requests before scheduling new ones. An unchanged crossing still
        # belongs to its original request, so another vehicle's ID is never cleared.
        for a in self.items:
            if a.status == "driving":
                self._plan(a, t)
            if not a.active:
                for p in a.proposals:
                    if p.status == "pending":
                        self._outcome(a, p, "expired", "Vehicle is no longer driving")
            for req in a.requests.values():
                if req.state in ("requested", "waiting") and (not a.active or a.held or req.edge not in a.remaining):
                    if req.may_be_active:
                        ctl = controllers.get(req.junction)
                        req.clear_verdict = ctl.clear_emergency(req.req_id) if ctl else "LOST"
                        req.state = "clearing" if req.clear_verdict == "QUEUED" else "unconfirmed"
                    else:
                        req.state = "retired"
                    self._request_event(a, req)
        for a in self.items:
            if a.status == "driving" and not a.held and a.priority:
                self._request(a, t, controllers)

    def _request(self, a: Ambulance, t: float, controllers: dict[str, Any]) -> None:
        dist = 0.0
        for i, edge in enumerate(a.remaining):
            if not i and edge != a.road:
                continue
            dist += max(0.0, self.roads.edges[edge].getLength() - (0.0 if i else a.pos))
            if dist > REQUEST_M:
                break
            if edge not in self._approach:
                continue
            jid, group = self._approach[edge]
            ctl = controllers.get(jid)
            if ctl is None:
                continue
            req = next((r for r in a.requests.values() if r.edge == edge and r.state in ("requested", "waiting")), None)
            if req is None:
                rid = f"{self.run_id[-12:]}-{a.vid}-v{a.route_version}-{len(a.requests) + 1}"
                req = a.requests[rid] = _Request(jid, edge, group, rid, route_version=a.route_version)
            # The controller owns one ID per junction. A same-group refresh under a
            # different ID replaces it. Defer that request, preserving both identities.
            # Opposing groups are presented to the controller for its actual verdict.
            busy = (jid, group) in self._unresolved or any(
                other is not req
                and (other.junction, other.group) == (jid, group)
                and (
                    other.state == "clearing"
                    or (other.state == "requested" and (other.may_be_active or other.verdict == "QUEUED"))
                )
                for trip in self.items
                for other in trip.requests.values()
            )
            if busy:
                if req.state != "waiting":
                    req.state, req.verdict = "waiting", "WAITING"
                    self._request_event(a, req)
                continue
            if req.sent_at is None or t - req.sent_at >= REFRESH_S:
                req.verdict = ctl.request_emergency(req.req_id, group, TTL_MS)
                req.sent_at, req.state = t, "requested"
                req.may_be_active |= req.verdict in ("ACCEPTED", "ERROR", "LOST", "UNKNOWN")
                self._request_event(a, req)

    def reconcile(self, controllers: dict[str, Any]) -> None:
        """Called after this step's controller evaluation, including for vehicles that finished."""
        for a in self.items.copy():
            for req in a.requests.values():
                ctl = controllers.get(req.junction)
                if req.verdict == "QUEUED":
                    req.verdict = ctl.emergency_status(req.req_id) if ctl else "LOST"
                    # A lost response may have reached the controller.
                    req.may_be_active |= req.verdict in ("ACCEPTED", "ERROR", "LOST", "UNKNOWN")
                    self._request_event(a, req)
                if req.state == "clearing":
                    req.clear_verdict = ctl.clear_status(req.req_id) if ctl else "LOST"
                    if req.clear_verdict != "QUEUED":
                        req.state = "cleared" if req.clear_verdict == "ACCEPTED" else "unconfirmed"
                        if req.state == "unconfirmed":
                            self._unresolved.add((req.junction, req.group))
                        self._request_event(a, req)
            if not a.active and not any(r.state == "clearing" for r in a.requests.values()):
                self.recent.append(a)
                self.items.remove(a)
        # Never replace a potentially active same-group ID after a failed cancellation.
        # A fresh STATE without that hold unblocks later requests. It cannot turn an
        # unanswered clear into a confirmed cancellation in the history.
        for jid, group in self._unresolved.copy():
            ctl = controllers.get(jid)
            if ctl is not None:
                status = ctl.report()
                if not status.get("lost") and status.get("preempt") in ({"NS", "EW", "none"} - {group}):
                    self._unresolved.remove((jid, group))

    def _shared(self, a: Ambulance, path: tuple[str, ...]) -> list[str]:
        others = {
            self._approach[e][0]
            for other in self.items
            if other is not a and other.active
            for e in other.remaining
            if e in self._approach
        }
        return sorted({self._approach[e][0] for e in path if e in self._approach} & others)

    def closures(self) -> list[dict[str, Any]]:
        return [
            {**r, "affected": [a.vid for a in self.items if edge in a.remaining and a.active]}
            for edge, r in self.roads.reports.items()
        ]

    def _proposal(self, a: Ambulance, p: Detour) -> dict[str, Any]:
        path = p.path
        if a.road in path:
            path = path[path.index(a.road) :]
        distance, seconds = self.roads.cost(path, a.pos)
        return {
            "id": p.id,
            "run_id": p.run_id,
            "ambulance_id": a.vid,
            "route_version": p.route_version,
            "path": list(p.path),
            "shape": self.roads.shape(p.path),
            "turn_edge": p.turn_edge,
            "shared_junctions": self._shared(a, path),
            "expires_s": p.expires_s,
            "status": p.status,
            "reason": p.reason,
            "distance_m": distance,
            "free_flow_s": seconds,
        }

    def report(self) -> list[dict[str, Any]]:
        rows = []
        for a in [*self.recent, *self.items]:
            remaining = a.remaining if a.active else ()
            blocked = [e for e in remaining if e in self.roads.closed]
            distance, seconds = self.roads.cost(remaining, a.pos)
            if a.uncertain or a.status == "unconfirmed":
                routing = "Review required"
            elif not a.active:
                routing = a.status
            elif not blocked:
                routing = "Route open"
            elif any(p.status == "pending" for p in a.proposals):
                routing = "Awaiting approval"
            elif any(p.status == "declined" for p in a.proposals):
                routing = "Detour declined"
            else:
                routing = "No route found"
            rows.append(
                {
                    "id": a.vid,
                    "incident_id": a.incident_id,
                    "target": a.target,
                    "approach": a.approach,
                    "status": a.status,
                    "x": None if a.x is None else round(a.x, 1),
                    "y": None if a.y is None else round(a.y, 1),
                    "route_version": a.route_version,
                    "route": list(a.route),
                    "remaining": list(remaining),
                    "shape": self.roads.shape(a.route),
                    "streets": {
                        edge: self.roads.street(edge)
                        for path in (a.route, *(p.path for p in a.proposals))
                        for edge in path
                    },
                    "blocked": blocked,
                    "shared_junctions": self._shared(a, remaining),
                    "routing": routing,
                    "distance_m": distance,
                    "free_flow_s": seconds if remaining and not blocked and not a.uncertain else None,
                    "proposals": [self._proposal(a, p) for p in a.proposals],
                    "departed_s": a.departed_s,
                    "arrived_s": a.arrived_s,
                    "requests": [
                        {
                            "junction": r.junction,
                            "group": r.group,
                            "id": r.req_id,
                            "state": r.state,
                            "verdict": r.verdict,
                            "clear_verdict": r.clear_verdict,
                            "edge": r.edge,
                            "route_version": r.route_version,
                        }
                        for r in a.requests.values()
                    ],
                }
            )
        return rows
