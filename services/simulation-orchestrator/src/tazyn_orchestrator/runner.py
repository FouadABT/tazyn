"""Scenario runner: simulator -> optimizer -> controller boundary -> state -> outputs.

Data path per step (t = k * step_ms):
  1. The simulator advances over (t - step, t] using the aspects the controller
     presented at t - step.
  2. The controller is advanced to t (TICK in simulation clock; QUERY in realtime).
  3. Scenario events due at t are applied (demand change, faults, emergencies,
     deliberately invalid recommendations).
  4. Every ``decision_period_ms`` the optimizer may send ONE recommendation; the
     controller's ACK (accepted/rejected + reason) is recorded.
  5. The independent safety monitor checks aspects and the audit trail.
"""

from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from statistics import mean
from typing import Any

from tazyn_contracts import DataSource
from tazyn_optimizer import ApproachObservation, Bounds, Context, Proposal, make_strategy
from tazyn_sim import APPROACHES, IntersectionModel, Scenario
from tazyn_wire import ControllerClient, SubprocessTransport, TcpTransport, WireLine, format_line

from .display_monitor import DisplayMonitor
from .paths import host_controller_binary, repo_root
from .safety_monitor import SafetyMonitor, TimingSpec

DECISION_PERIOD_MS = 2500
REC_TTL_MS = 15000
OBS_MAX_AGE_MS = 3000

EXPECTED_REJECT = {
    "green_too_short": "TIMING_OUT_OF_BOUNDS",
    "green_too_long": "TIMING_OUT_OF_BOUNDS",
    "expired": "EXPIRED",
    "replay": "REPLAY",
    "future_timestamp": "FUTURE_TIMESTAMP",
    "low_confidence": "LOW_CONFIDENCE",
    "step_too_large": "STEP_TOO_LARGE",
    "bad_version": "UNSUPPORTED_VERSION",
}


def parse_conf(path: Path) -> dict[str, int]:
    out: dict[str, int] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.split("#", 1)[0].strip()
        if "=" in line:
            k, v = (s.strip() for s in line.split("=", 1))
            if v.lstrip("-").isdigit():
                out[k] = int(v)
    return out


def open_qnx_gateway(address: str, timeout_s: float = 2.0) -> ControllerClient:
    """Connect to tazyn-gateway on a QNX target ("host:port"). Realtime clock; lab network only.

    ``timeout_s`` bounds the connect, the HELLO and every reply. Verified against the QNX 8.0 QEMU target
    (E9, E10 in docs/qnx/QNX_VALIDATION.md)."""
    host, _, port = address.rpartition(":")
    return ControllerClient(TcpTransport(host or address, int(port or 7300), timeout_s=timeout_s))


def open_host_controller(config_path: Path) -> ControllerClient:
    """Start the HOST portable controller (simulation clock). Not a QNX execution."""
    t = SubprocessTransport([host_controller_binary(), "--sim", "--config", config_path])
    return ControllerClient(t)


@dataclass
class DecisionRecord:
    t_ms: int
    kind: str  # "recommendation" | "withheld" | "injected_invalid" | "emergency" | "emergency_clear"
    command_id: str
    verdict: str  # ACCEPTED | REJECTED | WITHHELD | ERROR
    code: str
    detail: str
    reason: str
    green_ns_ms: int | None = None
    green_ew_ms: int | None = None

    def to_dict(self) -> dict[str, Any]:
        return dict(self.__dict__)


@dataclass
class PropertyResult:
    name: str
    passed: bool
    detail: str


@dataclass
class RunResult:
    scenario_id: str
    strategy: str
    seed: int
    duration_s: float
    controller_impl: str
    controller_platform: str
    clock: str
    metrics: dict[str, Any]
    properties: list[PropertyResult]
    decisions: list[DecisionRecord]
    safety_violations: list[dict[str, Any]]

    def to_dict(self) -> dict[str, Any]:
        return {
            "scenario_id": self.scenario_id,
            "strategy": self.strategy,
            "seed": self.seed,
            "duration_s": self.duration_s,
            "controller": {"impl": self.controller_impl, "platform": self.controller_platform, "clock": self.clock},
            "metrics": self.metrics,
            "properties": [p.__dict__ for p in self.properties],
            "decisions": [d.to_dict() for d in self.decisions],
            "safety_violations": self.safety_violations,
        }


@dataclass
class _EmergencyTrack:
    req_id: str
    group: str
    requested_ms: int
    accepted: bool
    served_ms: int | None = None
    clear_at_ms: int | None = None


@dataclass
class Runner:
    scenario: Scenario
    strategy_name: str
    controller: ControllerClient
    config_path: Path
    history_limit: int = 200

    model: IntersectionModel = field(init=False)
    monitor: SafetyMonitor = field(init=False)
    t_ms: int = field(init=False, default=0)
    k: int = field(init=False, default=0)

    def __post_init__(self) -> None:
        conf = parse_conf(self.config_path)
        self.conf = conf
        self.bounds = Bounds(**{k: v for k, v in conf.items() if k in Bounds.__dataclass_fields__})
        self.strategy = make_strategy(self.strategy_name)
        self.model = IntersectionModel(self.scenario.traffic, self.scenario.seed, self.scenario.step_ms)
        self.monitor = SafetyMonitor(
            TimingSpec(
                startup_all_red_ms=conf.get("startup_all_red_ms", 4000),
                min_green_ms=conf.get("min_green_ms", 7000),
                max_green_ms=conf.get("max_green_ms", 60000),
                yellow_ms=conf.get("yellow_ms", 3500),
                all_red_ms=conf.get("all_red_ms", 2000),
                # one evaluation period; realtime: generous bound for host/QNX scheduling
                slack_ms=self.scenario.step_ms if self.controller.clock == "simulation" else 1000,
            )
        )
        self.realtime = self.controller.clock != "simulation"
        self.display = DisplayMonitor(
            self.monitor.spec, self.scenario.step_ms, self.scenario.step_ms if self.realtime else 0
        )
        self.seq = time.time_ns() // 1_000_000 if self.realtime else 0
        self.lost: str | None = None
        self._origin = 0
        self._pending_requests: deque[tuple[str, int, int | None]] = deque(maxlen=32)
        self._dropped = 0
        self.last_sent_seq = 0
        self.decisions: list[DecisionRecord] = []
        self.recent_events: deque[dict[str, Any]] = deque(maxlen=self.history_limit)
        self.delays: list[float] = []
        self.queue_samples: list[int] = []
        self.max_queue = 0
        self.mode_counts: dict[str, int] = {}
        self.offline_windows: list[tuple[int, int]] = []
        self.sensor_failures: list[tuple[int, int, str]] = []
        self.manual_offline = False
        self.manual_sensor_fail: set[str] = set()
        self.emergencies: list[_EmergencyTrack] = []
        self.injections: list[tuple[str, str, str]] = []  # (kind, expected, actual)
        self.recs_during_sensor_failure = 0
        self.fallback_entries: list[int] = []
        self._pending_events = list(self.scenario.events)
        self._last_decision_ms = 0
        self.status: dict[str, str] = {}
        self._departures_last: list[dict[str, Any]] = []
        self._new_events: list[dict[str, Any]] = []
        for ev in self.scenario.events:
            if ev.type == "optimizer_offline":
                self.offline_windows.append((int(ev.at_s * 1000), int(float(ev.params["end_s"]) * 1000)))
            if ev.type == "sensor_failure":
                self.sensor_failures.append(
                    (int(ev.at_s * 1000), int(float(ev.params["end_s"]) * 1000), str(ev.params["approach"]))
                )
        # Initial controller state.
        first = self.controller.query() if self.realtime else self.controller.tick(0)
        self._origin = int(first.terminal.get("t") or "0")
        self._read_state(first.events, first.terminal)
        self._last_progress = time.monotonic()
        self.fallback_entries.clear()  # disregard controller history preceding attachment
        # A QNX controller may already be running when the session attaches: give the
        # independent monitor the reported baseline instead of letting it assume a fresh start.
        if self.status:
            elapsed = self.status.get("elapsed")
            self.monitor.sync(
                int(self.status.get("t", "0")),
                self.status.get("state", "?"),
                int(elapsed) if elapsed is not None and elapsed.lstrip("-").isdigit() else None,
            )

    # ------------------------------------------------------------------ helpers
    @property
    def done(self) -> bool:
        return self.k >= self.scenario.steps or self.lost is not None

    def _read_state(self, events: list[WireLine], terminal: WireLine) -> int:
        if terminal.verb != "STATE":
            raise ConnectionError(f"expected STATE, received {terminal.verb} {terminal.get('code') or ''}")
        ns, ew = terminal.get("ns"), terminal.get("ew")
        known = ns in ("R", "G", "Y") and ew in ("R", "G", "Y") and "R" in (ns, ew)
        fault = (ns, ew) == ("RF", "RF") and terminal.get("state") == "FAULT_ALL_RED"
        if (
            not (known or fault)
            or not terminal.get("state")
            or not terminal.get("mode")
            or (terminal.get("state") == "FAULT_ALL_RED" and not fault)
        ):
            raise ConnectionError("invalid controller state or conflicting aspects")
        stamp = int(terminal.get("t") or "")
        if stamp < int(self.status.get("t", "0")):
            raise ConnectionError("controller clock regressed")
        dropped = int(terminal.get("dropped") or "0")
        if dropped > self._dropped:
            self.monitor.audit_gap(stamp, f"controller dropped {dropped - self._dropped} events")
        self._dropped = dropped
        self._absorb(events, terminal)
        return stamp

    def _absorb(self, events: list[WireLine], terminal: WireLine) -> None:
        for e in events:
            f = dict(e.fields)
            et = f.pop("type", "?")
            t = int(f.pop("t", "0"))
            f.pop("v", None)
            self.monitor.observe_event(t, et, f)
            rec = {"t_ms": t - self._origin, "type": et, **f}
            self.recent_events.append(rec)
            self._new_events.append(rec)
            if et == "MODE" and f.get("to") == "FALLBACK":
                self.fallback_entries.append(t - self._origin)
        if terminal.verb == "STATE":
            self.status = dict(terminal.fields)
        elif terminal.verb == "ERR" and terminal.get("code") == "CONTROLLER_UNREACHABLE":
            raise ConnectionError("Controller unreachable")

    def _offline(self, t: int) -> bool:
        return self.manual_offline or any(a <= t < b for a, b in self.offline_windows)

    def _failed_sensors(self, t: int) -> set[str]:
        return self.manual_sensor_fail | {ap for a, b, ap in self.sensor_failures if a <= t < b}

    def _record(self, d: DecisionRecord) -> None:
        self.decisions.append(d)

    def _ack(self, resp_terminal: WireLine) -> tuple[str, str, str]:
        if resp_terminal.verb == "ACK":
            return (
                resp_terminal.get("result") or "?",
                resp_terminal.get("code") or "?",
                resp_terminal.get("detail") or "",
            )
        return ("ERROR", resp_terminal.get("detail") or resp_terminal.get("code") or "?", resp_terminal.verb)

    # ------------------------------------------------------------------ scenario events
    def _apply_events(self, t: int) -> None:
        while self._pending_requests:
            group, ttl, clear_after = self._pending_requests.popleft()
            self._send_emergency(group, ttl, t, None if clear_after is None else t + clear_after)
        while self._pending_events and int(self._pending_events[0].at_s * 1000) <= t:
            ev = self._pending_events.pop(0)
            p = ev.params
            if ev.type == "demand_change":
                self.model.set_rate(str(p["approach"]), float(p["rate_vph"]))
            elif ev.type == "invalid_recommendation":
                self.inject_invalid(str(p["kind"]), t)
            elif ev.type == "emergency":
                clear_after = p.get("clear_after_s")
                self._send_emergency(
                    str(p["group"]),
                    int(float(p.get("ttl_s", 60)) * 1000),
                    t,
                    None if clear_after is None else t + int(float(clear_after) * 1000),
                )
        for em in self.emergencies:
            if em.clear_at_ms is not None and t >= em.clear_at_ms:
                r = self.controller.clear_emergency(em.req_id)
                self._absorb(r.events, r.terminal)
                v, c, d = self._ack(r.terminal)
                self._record(DecisionRecord(t, "emergency_clear", em.req_id, v, c, d, "scenario"))
                em.clear_at_ms = None
                self._refresh_display()

    def inject_invalid(self, kind: str, t: int) -> None:
        """Send a deliberately invalid recommendation (scenario 6 / fault-injection UI)."""
        plan_ns = int(self.status.get("plan_ns", "20000"))
        b = self.bounds
        self.seq += 1
        fields = dict(
            rec_id=f"bad-{kind}-{self.seq}",
            seq=self.seq,
            issued_ms=t + self._origin,
            ttl_ms=REC_TTL_MS,
            ns_ms=plan_ns,
            ew_ms=int(self.status.get("plan_ew", "20000")),
            confidence_permille=900,
            reason=f"injected_{kind}",
        )
        if kind == "green_too_short":
            fields["ns_ms"] = b.min_green_ms - 2000
        elif kind == "green_too_long":
            fields["ns_ms"] = b.max_green_ms + 10000
        elif kind == "expired":
            fields["issued_ms"], fields["ttl_ms"] = t + self._origin - 20000, 5000
        elif kind == "replay":
            self.seq -= 1
            fields["seq"] = self.last_sent_seq
        elif kind == "future_timestamp":
            fields["issued_ms"] = t + self._origin + 10000
        elif kind == "low_confidence":
            fields["confidence_permille"] = 100
        elif kind == "step_too_large":
            fields["ns_ms"] = min(b.max_green_ms, plan_ns + b.max_green_step_ms + 5000)
        if kind == "bad_version":
            line = format_line(
                "REC",
                id=fields["rec_id"],
                seq=fields["seq"],
                issued=t,
                ttl=REC_TTL_MS,
                ns=plan_ns,
                ew=plan_ns,
                conf=900,
            ).replace("v=1", "v=2", 1)
            r = self.controller.send(line)
        else:
            r = self.controller.recommend(**fields)  # type: ignore[arg-type]
        self._absorb(r.events, r.terminal)
        v, c, d = self._ack(r.terminal)
        if v == "ACCEPTED":
            self.last_sent_seq = int(fields["seq"])
        self.injections.append((kind, EXPECTED_REJECT[kind], c if v != "ACCEPTED" else "ACCEPTED"))
        self._record(
            DecisionRecord(
                t,
                "injected_invalid",
                str(fields["rec_id"]),
                v,
                c,
                d,
                f"injected:{kind}",
                int(fields["ns_ms"]),
                int(fields["ew_ms"]),
            )
        )

    def request_emergency(self, group: str, ttl_ms: int, t: int, clear_at: int | None = None) -> None:
        # Between steps the previous instant is already displayed. Submit on the next
        # tick, just as JunctionAgent does, or an immediate transition loses one sample.
        if len(self._pending_requests) == self._pending_requests.maxlen:
            raise ValueError("emergency request queue full")
        self._pending_requests.append((group, ttl_ms, None if clear_at is None else clear_at - t))

    def _refresh_display(self) -> None:
        reply = self.controller.query()
        self._read_state(reply.events, reply.terminal)

    def _send_emergency(self, group: str, ttl_ms: int, t: int, clear_at: int | None) -> None:
        req_id = f"emg-{len(self.emergencies) + 1}"
        r = self.controller.emergency(req_id=req_id, group=group, issued_ms=t + self._origin, ttl_ms=ttl_ms)
        self._absorb(r.events, r.terminal)
        v, c, d = self._ack(r.terminal)
        self.emergencies.append(_EmergencyTrack(req_id, group, t, v == "ACCEPTED", clear_at_ms=clear_at))
        self._record(DecisionRecord(t, "emergency", req_id, v, c, d, f"priority_request:{group}"))
        self._refresh_display()

    # ------------------------------------------------------------------ optimizer
    def _observations(self, t: int) -> dict[str, ApproachObservation]:
        """Simulated detector output. Confidence ramps with detector coverage: a rate
        estimated from a few seconds of data is not trustworthy, so the optimizer's
        confidence gate keeps the controller on its fixed plan until enough data exists."""
        failed = self._failed_sensors(t)
        window_ms = self.scenario.traffic.detector_window_s * 1000.0
        confidence = round(0.95 * min(1.0, t / window_ms), 3)
        obs = {}
        for a in APPROACHES:
            if a in failed:
                obs[a] = ApproachObservation(a, None, None, 0.0, 0)
            else:
                obs[a] = ApproachObservation(
                    a, len(self.model.approaches[a].queue), self.model.detector_rate_vph(a, t), confidence, 0
                )
        return obs

    def _optimize(self, t: int) -> None:
        if not self.strategy.sends_recommendations or self._offline(t):
            return
        ctx = Context(
            current_plan_ns_ms=int(self.status.get("plan_ns", "20000")),
            current_plan_ew_ms=int(self.status.get("plan_ew", "20000")),
            bounds=self.bounds,
            saturation_headway_s=self.scenario.traffic.saturation_headway_s,
            startup_lost_time_s=self.scenario.traffic.startup_lost_time_s,
            max_observation_age_ms=OBS_MAX_AGE_MS,
        )
        out = self.strategy.propose(self._observations(t), ctx)
        if not isinstance(out, Proposal):
            last = self.decisions[-1] if self.decisions else None
            if not (last and last.kind == "withheld" and last.reason == out.reason):
                self._record(DecisionRecord(t, "withheld", "-", "WITHHELD", "-", "-", out.reason))
            return
        if self._failed_sensors(t):
            self.recs_during_sensor_failure += 1
        self.seq += 1
        rid = f"{self.strategy.name[:2]}-{self.seq}"
        r = self.controller.recommend(
            rec_id=rid,
            seq=self.seq,
            issued_ms=t + self._origin,
            ttl_ms=REC_TTL_MS,
            ns_ms=out.green_ns_ms,
            ew_ms=out.green_ew_ms,
            confidence_permille=int(out.confidence * 1000),
            reason=out.reason,
        )
        self._absorb(r.events, r.terminal)
        v, c, d = self._ack(r.terminal)
        if v == "ACCEPTED":
            self.last_sent_seq = self.seq
        self._record(DecisionRecord(t, "recommendation", rid, v, c, d, out.reason, out.green_ns_ms, out.green_ew_ms))

    # ------------------------------------------------------------------ main step
    def step(self) -> dict[str, Any]:
        if self.lost is not None:
            return self.frame()
        self._new_events = []
        self.k += 1
        t = self.k * self.scenario.step_ms
        aspects = {"NS": self.status.get("ns", "R"), "EW": self.status.get("ew", "R")}
        out = self.model.step(t, aspects)
        for dep in out.departures:
            self.delays.append(dep.delay_s)
        total_q = sum(out.queues.values())
        self.queue_samples.append(total_q)
        self.max_queue = max(self.max_queue, max(out.queues.values()))

        try:
            resp = self.controller.query() if self.realtime else self.controller.tick(t)
            t = self._read_state(resp.events, resp.terminal) - self._origin
            if t > self.t_ms:
                self._last_progress = time.monotonic()
            elif self.realtime and time.monotonic() - self._last_progress >= 2:
                raise ConnectionError("controller clock stalled")
            self.t_ms = t
            self._apply_events(t)
            if t - self._last_decision_ms >= DECISION_PERIOD_MS:
                self._optimize(t)
                self._last_decision_ms = t
        except (OSError, ValueError, EOFError) as exc:
            self.lost = str(exc) or type(exc).__name__
            self.status = {"state": "LOST", "mode": "LOST"}
            self.monitor.audit_gap(self.t_ms, self.lost)
            return self.frame()

        ns, ew = self.status.get("ns", "R"), self.status.get("ew", "R")
        self.monitor.observe_aspects(t, ns, ew)
        self.monitor.observe_state(t, self.status.get("state", "?"))
        fault = ns == ew == "RF"
        self.display.observe(t, "R" if fault else ns, "R" if fault else ew, failsafe=fault, cause="controller fault")
        self.monitor.violations.extend(self.display.violations)
        self.display.violations.clear()
        mode = self.status.get("mode", "?")
        self.mode_counts[mode] = self.mode_counts.get(mode, 0) + 1
        for em in self.emergencies:
            if em.accepted and em.served_ms is None:
                served = (em.group == "NS" and ns == "G") or (em.group == "EW" and ew == "G")
                if served:
                    em.served_ms = t
        self._departures_last = [{"vid": d.vid, "approach": d.approach} for d in out.departures]
        return self.frame()

    def run(self) -> RunResult:
        while not self.done:
            self.step()
        return self.result()

    # ------------------------------------------------------------------ outputs
    def running_metrics(self) -> dict[str, Any]:
        delays = self.delays
        return {
            "vehicles_departed": len(delays),
            "avg_delay_s": round(mean(delays), 2) if delays else None,
            "max_delay_s": round(max(delays), 1) if delays else None,
            "mean_queue_total_veh": round(mean(self.queue_samples), 2) if self.queue_samples else None,
            "max_queue_approach_veh": self.max_queue,
        }

    def frame(self) -> dict[str, Any]:
        s = self.status
        failed = self._failed_sensors(self.t_ms)
        return {
            "t_ms": self.t_ms,
            **({"error": self.lost} if self.lost else {}),
            "progress": round(self.k / max(1, self.scenario.steps), 4),
            "scenario": {"id": self.scenario.id, "title": self.scenario.title, "seed": self.scenario.seed},
            "strategy": self.strategy.name,
            "source": {
                "data": DataSource.SIMULATION.value,
                "controller": (
                    DataSource.QNX_CONTROLLER if self.controller.platform == "qnx" else DataSource.HOST_CONTROLLER
                ).value,
                "controller_impl": self.controller.hello.get("impl") if self.controller.hello else "?",
                "clock": self.controller.clock,
                "field_equipment": "none (simulated outputs only)",
            },
            "signal": {
                k: s.get(k)
                for k in (
                    "state",
                    "mode",
                    "ns",
                    "ew",
                    "elapsed",
                    "green",
                    "plan_ns",
                    "plan_ew",
                    "cycle",
                    "preempt",
                    "contact_age",
                    "accepted",
                    "rejected",
                    "fallbacks",
                    "fault",
                    "late",
                    "dropped",
                )
            },
            "approaches": {
                a: {
                    "queue": len(st.queue),
                    "arrival_rate_vph": round(self.model.detector_rate_vph(a, self.t_ms)),
                    "demand_vph": st.rate_vph,
                    "arrivals_total": st.arrivals_total,
                    "departures_total": st.departures_total,
                    "sensor": "failed" if a in failed else "ok",
                }
                for a, st in self.model.approaches.items()
            },
            "departures": self._departures_last,
            "optimizer": {"online": not self._offline(self.t_ms), "strategy": self.strategy.name},
            "decisions": [d.to_dict() for d in self.decisions[-25:]],
            "rejected": [d.to_dict() for d in self.decisions if d.verdict in ("REJECTED", "ERROR")][-25:],
            "events": self._new_events,
            # Safety-relevant audit window (routine transitions and accepted recommendations excluded).
            "audit": [e for e in self.recent_events if e["type"] not in ("TRANSITION", "REC_ACCEPTED")][-60:],
            "safety": {
                "checks": self.monitor.checks,
                "violations": len(self.monitor.violations),
                "faults": self.monitor.faults,
                "last_violation": self.monitor.violations[-1].__dict__ if self.monitor.violations else None,
            },
            "metrics": self.running_metrics(),
        }

    def _properties(self) -> list[PropertyResult]:
        props: list[PropertyResult] = []
        want = set(self.scenario.expect_safety)
        viol = self.monitor.violations

        def add(name: str, passed: bool, detail: str) -> None:
            if name in want:
                props.append(PropertyResult(name, passed, detail))

        def has(prefix: str) -> list[Any]:
            return [v for v in viol if v.invariant.startswith(prefix)]

        add(
            "no_conflicting_aspects",
            not has("INV-1"),
            f"{self.monitor.checks} step checks, {len(has('INV-1'))} violations",
        )
        add("clearance_intervals", not has("INV-2"), f"{len(has('INV-2'))} violations")
        add("timing_bounds", not has("INV-3"), f"{len(has('INV-3'))} violations")
        if self.monitor.startup_observed:
            add("deterministic_startup", not has("INV-8"), f"{len(has('INV-8'))} startup-clearance violations")
        else:
            add(
                "deterministic_startup",
                False,
                "NOT OBSERVED: no START event in this session (e.g. attached to an already-running controller)",
            )
        add("no_faults", self.monitor.faults == 0, f"{self.monitor.faults} faults latched")
        bad = [i for i in self.injections if i[2] != i[1]]
        add(
            "invalid_recommendations_rejected",
            bool(self.injections) and not bad,
            f"{len(self.injections)} injected; mismatches: {bad}"
            if bad
            else f"{len(self.injections)} injected, all rejected with expected code",
        )
        timeout = self.conf.get("comm_timeout_ms", 5000)
        for a, b in self.offline_windows:
            hit = [t for t in self.fallback_entries if a <= t <= b]
            limit = a + timeout + DECISION_PERIOD_MS + self.scenario.step_ms
            ok = bool(hit) and hit[0] <= limit
            add(
                "fallback_on_comm_loss",
                ok,
                f"offline at {a} ms; FALLBACK at {hit[0] if hit else 'never'} ms (limit {limit} ms)",
            )
        # Worst case: request arrives at the start of the requested group's own yellow, so the
        # controller must finish yellow + all-red, serve the conflicting minimum green, then
        # yellow + all-red again. Clearance intervals are never shortened for an emergency.
        y, ar = self.conf.get("yellow_ms", 3500), self.conf.get("all_red_ms", 2000)
        bound = 2 * (y + ar) + self.conf.get("min_green_ms", 7000) + self.scenario.step_ms
        for em in self.emergencies:
            ok = em.accepted and em.served_ms is not None and em.served_ms - em.requested_ms <= bound
            add(
                "emergency_served",
                ok,
                f"{em.req_id} {em.group}: requested {em.requested_ms} ms, "
                f"green at {em.served_ms} ms (bound {bound} ms)",
            )
        add(
            "no_recommendation_from_failed_sensors",
            self.recs_during_sensor_failure == 0,
            f"{self.recs_during_sensor_failure} recommendations sent during sensor failure",
        )
        return props

    def result(self) -> RunResult:
        unserved = self.model.waiting(self.t_ms)
        steps = max(1, len(self.queue_samples))
        rejected = sum(1 for d in self.decisions if d.verdict in ("REJECTED", "ERROR"))
        metrics = {
            **self.running_metrics(),
            "throughput_vph": round(len(self.delays) * 3600.0 / self.scenario.duration_s, 1),
            "stops": sum(st.stops_total for st in self.model.approaches.values()),
            "unserved_at_end": len(unserved),
            "max_wait_unserved_s": round(max(unserved), 1) if unserved else 0.0,
            "rejected_commands": rejected,
            "accepted_recommendations": sum(
                1 for d in self.decisions if d.kind == "recommendation" and d.verdict == "ACCEPTED"
            ),
            "safety_invariant_violations": len(self.monitor.violations),
            "fallback_occurrences": len(self.fallback_entries),
            "controller_deadline_misses": "not measured (simulation clock; see QNX STATS)",
            "mode_share": {m: round(c / steps, 3) for m, c in sorted(self.mode_counts.items())},
            "measurement": "modeled (internal point-queue simulator); not a real-world measurement",
        }
        return RunResult(
            scenario_id=self.scenario.id,
            strategy=self.strategy.name,
            seed=self.scenario.seed,
            duration_s=self.scenario.duration_s,
            controller_impl=self.controller.hello.get("impl", "?") if self.controller.hello else "?",
            controller_platform=self.controller.platform,
            clock=self.controller.clock,
            metrics=metrics,
            properties=self._properties(),
            decisions=self.decisions,
            safety_violations=[v.__dict__ for v in self.monitor.violations],
        )


def run_scenario(scenario: Scenario, strategy: str, config_path: Path | None = None) -> RunResult:
    cfg = config_path or (repo_root() / scenario.controller_config)
    client = open_host_controller(cfg)
    try:
        return Runner(scenario, strategy, client, cfg).run()
    finally:
        client.close()
