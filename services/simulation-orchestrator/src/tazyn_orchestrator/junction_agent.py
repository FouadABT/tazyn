"""One smart crossroad in a city run: TAZYN controller + advisory optimizer + independent monitors.

Simulator-agnostic: the caller passes per-approach observations and receives the aspects to DISPLAY. The
controller (host build or QNX target) decides every aspect; the optimizer only recommends; two independent
monitors check (1) the controller's reported aspects and audit trail on the controller's clock and (2) what is
displayed, on the caller's (simulation) clock.

Fail-safe display (safety review of ADR-0012, F1/F5): the agent shows red for both groups, and marks the
controller lost, whenever the controller cannot be trusted to be deciding *now*: no reply, a reply that is not a
``STATE`` (e.g. the QNX gateway's ``ERR code=CONTROLLER_UNREACHABLE``), a realtime controller clock that stops
advancing, or an aspect pair that is unknown or conflicting. It never repeats an old aspect, never invents a green.

The single-intersection scenario :class:`~tazyn_orchestrator.runner.Runner` predates this class and keeps
its own loop (fault injection, scenario events); see ADR-0012.
"""

from __future__ import annotations

import contextlib
import logging
import time
from collections import deque
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Protocol

from tazyn_optimizer import ApproachObservation, Bounds, Context, Proposal, make_strategy
from tazyn_sim import APPROACHES
from tazyn_wire import ControllerClient, WireLine

from .display_monitor import DisplayMonitor
from .runner import DECISION_PERIOD_MS, OBS_MAX_AGE_MS, REC_TTL_MS, parse_conf
from .safety_monitor import SafetyMonitor, TimingSpec

log = logging.getLogger("tazyn.junction")

# A realtime controller whose clock has not advanced for this long (observer time) is treated as lost.
STALL_MS = 2000
ASPECTS = frozenset("GYR")
PERMISSIVE = frozenset("GY")


class ControllerLost(ConnectionError):
    """The controller cannot be trusted to be deciding now (see module docstring)."""


# The wire client raises ConnectionError (process exited, gateway closed) or OSError (socket); a malformed
# reply raises ValueError. All of them mean "controller lost" for the city run.
_LOST = (ConnectionError, OSError, ValueError, TimeoutError, EOFError)


class Reading(Protocol):
    """One approach's detector reading (what a virtual or real sensor reports)."""

    queue: int | None
    rate_vph: float | None
    confidence: float


class JunctionAgent:
    def __init__(
        self,
        junction_id: str,
        controller: ControllerClient,
        config_path: Path,
        strategy: str,
        *,
        step_ms: int,
        saturation_headway_s: float = 2.0,
        startup_lost_time_s: float = 2.0,
    ) -> None:
        self.junction_id = junction_id
        self.controller = controller
        conf = parse_conf(config_path)
        self.bounds = Bounds(**{k: v for k, v in conf.items() if k in Bounds.__dataclass_fields__})
        self.strategy = make_strategy(strategy)
        self.realtime = controller.clock != "simulation"
        spec = TimingSpec(
            startup_all_red_ms=conf.get("startup_all_red_ms", 4000),
            min_green_ms=conf.get("min_green_ms", 7000),
            max_green_ms=conf.get("max_green_ms", 60000),
            yellow_ms=conf.get("yellow_ms", 3500),
            all_red_ms=conf.get("all_red_ms", 2000),
            slack_ms=1000 if self.realtime else step_ms,  # one evaluation period
        )
        self.monitor = SafetyMonitor(spec)
        # Simulation clock: aspects change exactly at the samples, so no shortening is tolerated (review N3).
        self.display = DisplayMonitor(spec, tol_ms=step_ms, min_tol_ms=step_ms if self.realtime else 0)
        self._headway = saturation_headway_s
        self._lost_time = startup_lost_time_s
        self.status: dict[str, str] = {}
        self.lost: str | None = None
        # A QNX controller keeps running between city runs and rejects a sequence it has seen (REPLAY):
        # start a realtime session above any earlier one (finding F10). uint64 on the controller side.
        self.seq = int(time.time() * 1000) if self.realtime else 0
        self._last_decision_ms = 0
        self.counts = {"accepted": 0, "rejected": 0, "withheld": 0, "optimizer_errors": 0}
        self.decisions: deque[dict[str, Any]] = deque(maxlen=8)
        self.events: deque[dict[str, Any]] = deque(maxlen=8)
        self.t_ms = 0
        self.shown = ("R", "R")
        self._ctl_t: int | None = None
        self._ctl_progress_at: int | None = None
        try:
            first = controller.query() if self.realtime else controller.tick(0)
            self._expect_state(first.terminal)
            self._absorb(first.events, first.terminal)
            if self.status:  # attaching to a running (QNX) controller: give the monitor its baseline
                elapsed = self.status.get("elapsed")
                self.monitor.sync(
                    int(self.status.get("t", "0")),
                    self.status.get("state", "?"),
                    int(elapsed) if elapsed is not None and elapsed.lstrip("-").isdigit() else None,
                )
        except _LOST as exc:
            self._mark_lost(exc)

    # ------------------------------------------------------------------ wire
    @staticmethod
    def _expect_state(terminal: WireLine) -> None:
        if terminal.verb != "STATE":
            raise ControllerLost(f"controller replied {terminal.verb} code={terminal.get('code') or '?'}")

    def _mark_lost(self, exc: BaseException) -> None:
        self.lost = f"{type(exc).__name__}: {exc}"
        log.warning("%s: controller lost (%s); displaying all red", self.junction_id, self.lost)

    def _absorb(self, events: list[WireLine], terminal: WireLine) -> None:
        for e in events:
            f = dict(e.fields)
            et = f.pop("type", "?")
            t = int(f.pop("t", "0"))
            f.pop("v", None)
            self.monitor.observe_event(t, et, f)
            self.events.append({"t_ms": t, "type": et, **f})
        if terminal.verb == "STATE":
            self.status = dict(terminal.fields)

    @staticmethod
    def _ack(terminal: WireLine) -> tuple[str, str]:
        if terminal.verb == "ACK":
            return terminal.get("result") or "?", terminal.get("code") or "?"
        return "ERROR", terminal.get("code") or terminal.verb

    # ------------------------------------------------------------------ optimizer (advisory)
    def _optimize(self, t: int, readings: Mapping[str, Reading]) -> None:
        if not self.strategy.sends_recommendations:
            return
        obs = {}
        for a in APPROACHES:
            r = readings.get(a)
            # An approach this crossroad does not have is an empty, fully known approach.
            obs[a] = (
                ApproachObservation(a, r.queue, r.rate_vph, r.confidence, 0)
                if r is not None
                else ApproachObservation(a, 0, 0.0, 1.0, 0)
            )
        ctx = Context(
            current_plan_ns_ms=int(self.status.get("plan_ns", "20000")),
            current_plan_ew_ms=int(self.status.get("plan_ew", "20000")),
            bounds=self.bounds,
            saturation_headway_s=self._headway,
            startup_lost_time_s=self._lost_time,
            max_observation_age_ms=OBS_MAX_AGE_MS,
        )
        try:
            out = self.strategy.propose(obs, ctx)
        except Exception:  # advisory code: a bug here must not be blamed on (or stop) the controller (F9)
            log.exception("%s: optimizer failed; recommendation withheld", self.junction_id)
            self.counts["optimizer_errors"] += 1
            return
        if not isinstance(out, Proposal):
            self.counts["withheld"] += 1
            return
        self.seq += 1
        rid = f"{self.strategy.name[:2]}-{self.seq}"
        r = self.controller.recommend(
            rec_id=rid,
            seq=self.seq,
            issued_ms=t,
            ttl_ms=REC_TTL_MS,
            ns_ms=out.green_ns_ms,
            ew_ms=out.green_ew_ms,
            confidence_permille=int(out.confidence * 1000),
            reason=out.reason,
        )
        self._absorb(r.events, r.terminal)
        verdict, code = self._ack(r.terminal)
        self.counts["accepted" if verdict == "ACCEPTED" else "rejected"] += 1
        self.decisions.append(
            {
                "t_ms": t,
                "id": rid,
                "verdict": verdict,
                "code": code,
                "green_ns_ms": out.green_ns_ms,
                "green_ew_ms": out.green_ew_ms,
                "reason": out.reason,
            }
        )

    # ------------------------------------------------------------------ main step
    def _poll(self, t_ms: int, readings: Mapping[str, Reading]) -> None:
        resp = self.controller.query() if self.realtime else self.controller.tick(t_ms)
        self._expect_state(resp.terminal)
        self._absorb(resp.events, resp.terminal)
        t = int(self.status.get("t", t_ms)) if self.realtime else t_ms
        if self.realtime:
            if self._ctl_t is None or t > self._ctl_t:
                self._ctl_t, self._ctl_progress_at = t, t_ms
            elif self._ctl_progress_at is not None and t_ms - self._ctl_progress_at >= STALL_MS:
                raise ControllerLost(f"controller clock frozen at t={t} for {t_ms - self._ctl_progress_at} ms")
        self.t_ms = t
        if t - self._last_decision_ms >= DECISION_PERIOD_MS:
            self._optimize(t, readings)
            self._last_decision_ms = t

    def advance(self, t_ms: int, readings: Mapping[str, Reading]) -> tuple[str, str]:
        """Advance the controller to ``t_ms`` (simulation clock) or poll it (realtime); return the aspects to
        display for (NS, EW). ``t_ms`` is the caller's clock; the display monitor times what is shown on it."""
        shown = ("R", "R")
        if not self.lost:
            try:
                self._poll(t_ms, readings)
            except _LOST as exc:
                self._mark_lost(exc)
        if not self.lost:
            ns, ew = self.status.get("ns", "?"), self.status.get("ew", "?")
            self.monitor.observe_aspects(self.t_ms, ns, ew)
            self.monitor.observe_state(self.t_ms, self.status.get("state", "?"))
            if ns in ASPECTS and ew in ASPECTS and not (ns in PERMISSIVE and ew in PERMISSIVE):
                shown = (ns, ew)
            else:  # never display an unknown or conflicting pair; record it on the observer's clock
                self.display.reject(t_ms, ns, ew)
                log.error("%s: controller reported ns=%s ew=%s; displaying all red", self.junction_id, ns, ew)
        self.display.observe(t_ms, *shown)
        self.shown = shown
        return shown

    def report(self) -> dict[str, Any]:
        s = self.status
        violations = len(self.monitor.violations) + len(self.display.violations)
        last_v = (self.monitor.violations + self.display.violations)[-1] if violations else None
        return {
            "platform": self.controller.platform,
            "clock": self.controller.clock,
            "lost": self.lost,
            "state": s.get("state", "?") if not self.lost else "LOST",
            "mode": s.get("mode", "?") if not self.lost else "LOST",
            "ns": self.shown[0],
            "ew": self.shown[1],
            "plan_ns_ms": int(s.get("plan_ns", "0") or 0),
            "plan_ew_ms": int(s.get("plan_ew", "0") or 0),
            "strategy": self.strategy.name,
            "recommendations": dict(self.counts),
            "last_decision": self.decisions[-1] if self.decisions else None,
            "monitor": {
                "checks": self.monitor.checks,
                "violations": violations,
                "controller_violations": len(self.monitor.violations),
                "display_checks": self.display.checks,
                "display_violations": len(self.display.violations),
                "last_violation": None if last_v is None else last_v.__dict__,
            },
        }

    def close(self) -> None:
        with contextlib.suppress(Exception):  # best effort: never let one close stop the others
            self.controller.close()
