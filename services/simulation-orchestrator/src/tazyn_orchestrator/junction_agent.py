"""One smart crossroad in a city run: TAZYN controller + advisory optimizer + independent monitors.

Simulator-agnostic: the caller passes per-approach observations and receives the aspects to DISPLAY. The
controller (host build or QNX target) decides every aspect; the optimizer only recommends; two independent
monitors check (1) the controller's reported aspects and audit trail on the controller's clock and (2) what is
displayed, on the caller's (simulation) clock.

Fail-safe display (safety review of ADR-0012, F1/F5): the agent shows red for both groups, and marks the
controller lost, whenever the controller cannot be trusted to be deciding *now*: no reply, a reply that is not a
``STATE`` (e.g. the QNX gateway's ``ERR code=CONTROLLER_UNREACHABLE``), a realtime controller clock that stops
advancing, or an aspect pair that is unknown or conflicting. It never repeats an old aspect, never invents a green.

Failure handling shown in E11 (docs/qnx/QNX_VALIDATION.md):

* **Advice paused** (:meth:`set_advice`): the agent stops sending recommendations. The controller's own watchdog
  moves it to FALLBACK (fixed plan); nothing here changes a timing.
* **Link lost and restored**: for a realtime (QNX) controller the agent may be given ``reconnect``. While lost it
  displays all red and a background thread tries to open a new connection; it never touches the wire client in
  use. Once connected, the first reply carries remaining buffered events (a lost reply can leave an audit gap),
  and the agent keeps all red until the controller itself shows all red, so the display resumes at a clearance
  and never in the middle of a green or yellow.
* **Emergency preemption** (:meth:`request_emergency`): forwards an ``EMERG`` request; the controller validates
  it (TTL, conflicts, hold cap) and decides when and how the requested group gets green.

The single-intersection scenario :class:`~tazyn_orchestrator.runner.Runner` predates this class and keeps
its own loop (fault injection, scenario events); see ADR-0012.
"""

from __future__ import annotations

import contextlib
import logging
import threading
import time
from collections import deque
from collections.abc import Callable, Mapping
from dataclasses import replace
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
# Advisory headroom for a shared VM. Never change the controller's or either monitor's timing bounds.
REALTIME_GREEN_RESERVE_MS = 3000
ASPECTS = frozenset("GYR")
PERMISSIVE = frozenset("GY")
RECONNECT_EVERY_S = 2.0  # wall-clock pause between reconnection attempts to a lost realtime controller
GROUPS = frozenset({"NS", "EW"})
FAULT_PAIR = ("RF", "RF")  # the controller's latched fault output (state FAULT_ALL_RED): flashing red on both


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


def _reserve_green(proposal: Proposal, ctx: Context) -> Proposal:
    """Prefer a little more than the bare minimum when a wall-clock controller drives a sampled city.

    Only add spare time to an already valid proposal. If either movement lacks room under the step,
    maximum green or cycle limit, leave the advisor's original split for the controller to judge.
    """
    b = ctx.bounds
    target = b.min_green_ms + REALTIME_GREEN_RESERVE_MS
    ns, ew = proposal.green_ns_ms, proposal.green_ew_ms
    new_ns, new_ew = max(ns, target), max(ew, target)
    if (new_ns, new_ew) == (ns, ew) or new_ns + new_ew + b.clearance_ms > b.max_cycle_ms:
        return proposal
    for old, new, current in ((ns, new_ns, ctx.current_plan_ns_ms), (ew, new_ew, ctx.current_plan_ew_ms)):
        if old < b.min_green_ms or new > b.max_green_ms:
            return proposal
        if max(abs(old - current), abs(new - current)) > b.max_green_step_ms:
            return proposal
    return replace(proposal, green_ns_ms=new_ns, green_ew_ms=new_ew, reason=f"{proposal.reason}|rt_floor_ms:{target}")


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
        reconnect: Callable[[], ControllerClient] | None = None,
    ) -> None:
        self.junction_id = junction_id
        self.controller = controller
        self.advice_enabled = True
        self._reconnect = reconnect if controller.clock != "simulation" else None  # TICK sessions cannot resume
        self._spare: ControllerClient | None = None  # a new connection prepared by the reconnect thread
        self._spare_lock = threading.Lock()
        self._closing = threading.Event()
        self._reconnector: threading.Thread | None = None
        self._resync = False  # reconnected, waiting for the controller's own all red before displaying it
        self.link = {"losses": 0, "reconnects": 0}
        self.emergencies: deque[dict[str, Any]] = deque(maxlen=8)
        self._dropped = 0  # controller-reported count of audit events it had to drop (STATE dropped=)
        self._pending: deque[tuple[str, str, str | None, int]] = deque()  # emergency commands for the next step
        self._verdicts: dict[str, str] = {}
        self._clears: dict[str, str] = {}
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
        self._yellow_floor = spec.yellow_ms - step_ms
        self._clearance_floor = spec.all_red_ms - step_ms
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
        # Only a witnessed change establishes the start of an interval. An attach can be mid-phase.
        self._has_shown = False
        self._shown_since: int | None = None
        self._skip_release = False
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
        self.link["losses"] += 1
        self._drop_pending()
        if self.realtime:
            # A gateway accepts one client. Release even a connected but invalid peer before reconnecting.
            with contextlib.suppress(Exception):
                self.controller.close()
        log.warning("%s: controller lost (%s); displaying all red", self.junction_id, self.lost)
        self._ensure_reconnector()

    def _ensure_reconnector(self) -> None:
        """Start the reconnect thread unless one is running. Also called on every lost step, so a crossroad can
        never stay lost because a thread ended just as a resume failed (safety review E11, finding 4)."""
        idle = self._reconnector is None or not self._reconnector.is_alive()
        if self._reconnect is not None and not self._closing.is_set() and idle and self._spare is None:
            self._reconnector = threading.Thread(
                target=self._reconnect_loop, name=f"reconnect-{self.junction_id}", daemon=True
            )
            self._reconnector.start()

    def _reconnect_loop(self) -> None:
        """Background thread: only opens NEW connections; the main thread swaps one in (see :meth:`_resume`)."""
        assert self._reconnect is not None
        while not self._closing.wait(RECONNECT_EVERY_S):
            try:
                client = self._reconnect()
            except Exception as exc:  # any failure means "try again later"
                log.info("%s: reconnect failed (%s: %s)", self.junction_id, type(exc).__name__, exc)
                continue
            with self._spare_lock:
                if not self._closing.is_set():
                    self._spare = client
                    return
            with contextlib.suppress(Exception):
                client.close()  # closed while connecting: never leak the new connection
            return

    def _resume(self, t_ms: int) -> None:
        """Main thread: adopt the reconnected client. The display stays all red until the controller's own all
        red (``_resync``), so it resumes at a clearance, never mid-green or mid-yellow."""
        with self._spare_lock:
            client, self._spare = self._spare, None
        if client is None:
            return
        old, self.controller = self.controller, client
        with contextlib.suppress(Exception):
            old.close()
        try:
            first = client.query()
            self._expect_state(first.terminal)
            self._absorb(first.events, first.terminal)  # replay the retained backlog, keeping the previous audit state
        except _LOST as exc:
            self._mark_lost(exc)
            return
        self.lost, self._resync = None, True
        self._ctl_t = self._ctl_progress_at = None
        self.monitor.observation_gap()
        self.link["reconnects"] += 1
        self.events.append({"t_ms": int(self.status.get("t", "0") or 0), "type": "LINK_RESTORED"})
        log.warning("%s: controller link restored; all red until the controller's next clearance", self.junction_id)

    # ------------------------------------------------------------------ operator / scenario requests
    def set_advice(self, enabled: bool) -> None:
        """Pause or resume the optimizer's recommendations. Paused, the controller's watchdog decides (FALLBACK)."""
        self.advice_enabled = bool(enabled)

    def request_emergency(self, req_id: str, group: str, ttl_ms: int) -> str:
        """Queue a request for emergency preemption of ``group`` (NS or EW); returns ``QUEUED``. It is sent on the
        next :meth:`advance`, right after that step's TICK/QUERY, and the state is read again before anything is
        displayed. A command sent between ticks would be evaluated at the last tick's time, an instant already
        displayed; an immediate transition (a green ended for the ambulance) would then be shown one step late
        and its yellow one step short (found by the display monitor, E11). The controller validates and decides;
        :meth:`emergency_status` gives its verdict (ACCEPTED, REJECTED, ERROR) or LOST."""
        if group not in GROUPS:
            raise ValueError(f"group must be NS or EW, not {group!r}")
        self._pending.append(("EMERG", req_id, group, ttl_ms))
        self._verdicts[req_id] = "QUEUED"
        if self.lost:
            self._drop_pending()
        return self._verdicts[req_id]

    def clear_emergency(self, req_id: str) -> str:
        """Queue the clearing of an emergency request (same timing as :meth:`request_emergency`)."""
        self._pending.append(("EMERG_CLEAR", req_id, None, 0))
        self._clears[req_id] = "QUEUED"
        if self.lost:
            self._drop_pending()
            return "LOST"
        return "QUEUED"

    def emergency_status(self, req_id: str) -> str:
        return self._verdicts.get(req_id, "UNKNOWN")

    def clear_status(self, req_id: str) -> str:
        """Only the reply to EMERG_CLEAR can confirm a cancellation."""
        return self._clears.get(req_id, "UNKNOWN")

    def _send_pending(self) -> None:
        """Main thread, inside :meth:`_poll`, right after the step's TICK/QUERY (see :meth:`request_emergency`)."""
        if not self._pending:
            return
        while self._pending:
            # Retain the in-flight request until we have its reply. On a transport failure
            # _drop_pending marks it LOST too, never QUEUED forever.
            kind, req_id, group, ttl_ms = self._pending[0]
            if group is None:
                r = self.controller.clear_emergency(req_id)
            else:
                r = self.controller.emergency(req_id=req_id, group=group, issued_ms=self.t_ms, ttl_ms=ttl_ms)
            self._absorb(r.events, r.terminal)
            verdict, code = self._ack(r.terminal)
            if r.terminal.get("id") != req_id or r.terminal.get("cmd") != kind:
                verdict = "ERROR"
            self._pending.popleft()
            self._record_verdict(req_id, group, verdict)
            self.emergencies.append(
                {"t_ms": self.t_ms, "cmd": kind, "id": req_id, "group": group, "verdict": verdict, "code": code}
            )
        # The commands may have changed the state at this very instant: display what the controller shows now.
        self._refresh()

    def _record_verdict(self, req_id: str, group: str | None, verdict: str) -> None:
        table = self._clears if group is None else self._verdicts
        table[req_id] = verdict
        while len(table) > 64:
            table.pop(next(iter(table)))

    def _drop_pending(self) -> None:
        while self._pending:
            kind, req_id, group, _ttl = self._pending.popleft()
            self._record_verdict(req_id, group, "LOST")
            self.emergencies.append(
                {"t_ms": self.t_ms, "cmd": kind, "id": req_id, "group": group, "verdict": "LOST", "code": "-"}
            )

    def _absorb(self, events: list[WireLine], terminal: WireLine) -> None:
        # Attach, resume, emergency and advisory refreshes all use the same clock gate. A fresh
        # controller time base after a target restart requires starting a new city session.
        sampled = self.t_ms
        if self.realtime and terminal.verb == "STATE":
            value = terminal.get("t") or ""
            if not value.isascii() or not value.isdigit() or int(value) < self.t_ms:
                raise ControllerLost(f"invalid or regressing controller time {value!r} after {self.t_ms}")
            sampled = int(value)
        for e in events:
            f = dict(e.fields)
            et = f.pop("type", "?")
            t = int(f.pop("t", "0"))
            f.pop("v", None)
            self.monitor.observe_event(t, et, f)
            self.events.append({"t_ms": t, "type": et, **f})
        if terminal.verb == "STATE":
            self.t_ms = sampled
            self.status = dict(terminal.fields)
            # Events the controller dropped from its bounded buffer are a gap in the audit trail: say so
            # explicitly (safety review E11, finding 7), not only through a later trace inconsistency.
            dropped = self.status.get("dropped", "0")
            n = int(dropped) if dropped.isdigit() else 0
            if n > self._dropped:
                self.monitor.audit_gap(
                    int(self.status.get("t", "0") or 0), f"controller dropped {n - self._dropped} events"
                )
            self._dropped = max(self._dropped, n)

    @staticmethod
    def _ack(terminal: WireLine) -> tuple[str, str]:
        if terminal.verb == "ACK":
            return terminal.get("result") or "?", terminal.get("code") or "?"
        return "ERROR", terminal.get("code") or terminal.verb

    # ------------------------------------------------------------------ optimizer (advisory)
    def _optimize(self, t: int, readings: Mapping[str, Reading]) -> None:
        if not self.strategy.sends_recommendations or not self.advice_enabled:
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
            if self.realtime and isinstance(out, Proposal):
                out = _reserve_green(out, ctx)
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
        if verdict not in {"ACCEPTED", "REJECTED"} or r.terminal.get("cmd") != "REC" or r.terminal.get("id") != rid:
            raise ControllerLost(f"invalid recommendation reply {r.terminal.verb} code={code}")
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
        # On QNX the FIFO loop can cross a phase boundary between QUERY and REC. An ACK may
        # drain that event but never carries aspects. Obtain the new authoritative STATE before display.
        if self.realtime and any(
            event.get("type") in {"TRANSITION", "FAULT", "START", "EVENTS_TRUNCATED"} for event in r.events
        ):
            self._refresh()

    def _refresh(self) -> None:
        reply = self.controller.query()
        self._expect_state(reply.terminal)
        self._absorb(reply.events, reply.terminal)

    # ------------------------------------------------------------------ main step
    def _poll(self, t_ms: int, readings: Mapping[str, Reading]) -> None:
        resp = self.controller.query() if self.realtime else self.controller.tick(t_ms)
        self._expect_state(resp.terminal)
        self._absorb(resp.events, resp.terminal)
        if not self.realtime:
            self.t_ms = t_ms
        self._send_pending()
        if self.realtime:
            t = self.t_ms
            if self._ctl_t is None or t > self._ctl_t:
                self._ctl_t, self._ctl_progress_at = t, t_ms
            elif self._ctl_progress_at is not None and t_ms - self._ctl_progress_at >= STALL_MS:
                raise ControllerLost(f"controller clock frozen at t={t} for {t_ms - self._ctl_progress_at} ms")
        if self.t_ms - self._last_decision_ms >= DECISION_PERIOD_MS:
            self._optimize(self.t_ms, readings)
            self._last_decision_ms = self.t_ms

    def _guard_clearance(self, t_ms: int, candidate: tuple[str, str]) -> tuple[str, str]:
        """Veto a release after a compressed SUMO clearance. Never extend or synthesize a permissive aspect.

        Independent of both monitors. Record the attempted release, retain the actual displayed trace,
        and miss the whole controller phase rather than joining it partway through.
        """
        red = ("R", "R")
        if candidate == self.shown:
            return candidate
        held = None if self._shown_since is None else t_ms - self._shown_since
        if candidate == red:
            short_yellow = "Y" in self.shown and held is not None and held < self._yellow_floor
            if short_yellow or "G" in self.shown:  # the entire yellow may have gone unobserved
                self._skip_release = True
            return red
        if "G" in self.shown and candidate[self.shown.index("G")] == "Y":
            return candidate  # controller's yellow
        if self.shown != red:
            reason = "missing all-red"
        elif held is not None and held < self._clearance_floor:
            reason = f"only {held} ms all-red"
        elif self._skip_release:
            reason = "preceding yellow missing or too short"
        else:
            return candidate
        self.display.reject_release(t_ms, *candidate, reason)
        self._resync = True  # the next controller all-red ends this hold
        self._skip_release = False
        log.warning("%s: withheld %s after %s at t=%d ms", self.junction_id, candidate, reason, t_ms)
        return red

    def advance(self, t_ms: int, readings: Mapping[str, Reading]) -> tuple[str, str]:
        """Advance the controller to ``t_ms`` (simulation clock) or poll it (realtime); return the aspects to
        display for (NS, EW). ``t_ms`` is the caller's clock; the display monitor times what is shown on it."""
        shown = ("R", "R")
        if self.lost and self._spare is not None:
            self._resume(t_ms)
        elif self.lost:
            self._ensure_reconnector()
        else:
            try:
                self._poll(t_ms, readings)
            except _LOST as exc:
                self._mark_lost(exc)
        fault = False
        if not self.lost:
            ns, ew = self.status.get("ns", "?"), self.status.get("ew", "?")
            self.monitor.observe_aspects(self.t_ms, ns, ew)
            self.monitor.observe_state(self.t_ms, self.status.get("state", "?"))
            if (ns, ew) == FAULT_PAIR and self.status.get("state") == "FAULT_ALL_RED":
                # The controller's latched fault output (flashing red on both groups). SUMO cannot flash: steady
                # red on both groups carries the same meaning (stop). Only this exact pair AND the fault state
                # (safety review E11, finding 1); RF in any other case is rejected below like any unknown pair.
                ns, ew, fault = "R", "R", True
            if self._resync and (ns, ew) == ("R", "R"):
                self._resync = False  # the controller's own clearance: the display may follow it again
            if not (ns in ASPECTS and ew in ASPECTS and not (ns in PERMISSIVE and ew in PERMISSIVE)):
                # never display an unknown or conflicting pair; record it on the observer's clock
                self.display.reject(t_ms, ns, ew)
                log.error("%s: controller reported ns=%s ew=%s; displaying all red", self.junction_id, ns, ew)
            elif not self._resync:
                shown = (ns, ew)
        cause = "controller lost" if self.lost else "clearance re-sync" if self._resync else "controller fault"
        failsafe = bool(self.lost) or self._resync or fault
        if self.realtime and not failsafe:
            shown = self._guard_clearance(t_ms, shown)
        # A veto cannot turn an actual short yellow or missed interval into an exempt fail-safe cut.
        self.display.observe(t_ms, *shown, failsafe=failsafe, cause=cause)
        if self._has_shown and shown != self.shown:
            self._shown_since = t_ms
        self._has_shown = True
        self.shown = shown
        return shown

    def report(self) -> dict[str, Any]:
        s = self.status
        violations = len(self.monitor.violations) + len(self.display.violations)
        last_v = (self.monitor.violations + self.display.violations)[-1] if violations else None
        return {
            "platform": self.controller.platform,
            "clock": self.controller.clock,
            "controller_ms": self.t_ms,
            "lost": self.lost,
            "state": s.get("state", "?") if not self.lost else "LOST",
            "mode": s.get("mode", "?") if not self.lost else "LOST",
            "ns": self.shown[0],
            "ew": self.shown[1],
            "plan_ns_ms": int(s.get("plan_ns", "0") or 0),
            "plan_ew_ms": int(s.get("plan_ew", "0") or 0),
            "strategy": self.strategy.name,
            "advice": "on" if self.advice_enabled else "paused",
            "recommendations": dict(self.counts),
            "last_decision": self.decisions[-1] if self.decisions else None,
            # Controller-reported (STATE preempt=): which group, if any, an emergency request currently holds.
            "preempt": s.get("preempt", "none") if not self.lost else "none",
            "fallbacks": int(s.get("fallbacks", "0") or 0),
            "last_emergency": self.emergencies[-1] if self.emergencies else None,
            "link": {**self.link, "resyncing": self._resync, "can_reconnect": self._reconnect is not None},
            "monitor": {
                "checks": self.monitor.checks,
                "violations": violations,
                "controller_violations": len(self.monitor.violations),
                "display_checks": self.display.checks,
                "display_violations": len(self.display.violations),
                "failsafe_cuts": len(self.display.failsafe_cuts),
                "last_violation": None if last_v is None else last_v.__dict__,
            },
        }

    def close(self) -> None:
        self._closing.set()
        with self._spare_lock:
            spare, self._spare = self._spare, None
        for c in (spare, self.controller):
            if c is not None:
                with contextlib.suppress(Exception):  # best effort: never let one close stop the others
                    c.close()
