"""Independent check of what a simulator DISPLAYED at a crossroad, timed on the observer's clock.

:class:`~tazyn_orchestrator.safety_monitor.SafetyMonitor` judges the controller's own reports and audit trail on
the controller's clock. This monitor judges the aspects actually shown, sampled once per simulation step, on the
simulation clock. A frozen, lagging or misreporting controller, or a display path that drifts from real time
(QNX controller on wall-clock time, SUMO behind), therefore cannot hide behind a correct-looking audit trail
(safety review of ADR-0012, finding F1/F2).

Durations are measured between samples. ``tol_ms`` (one sampling period) is allowed above maximums.
``min_tol_ms`` is allowed below minimums: 0 on the simulation clock, where a correct controller changes aspects
exactly at the samples (TICK), so any shortening is real; one realtime step for a wall-clock (QNX) controller,
whose changes fall between samples, so a displayed yellow or all-red may be up to that much shorter.

Fail-safe cuts (E11): when the controller is lost, or reports its latched fault output (flashing red on both
groups, displayed as steady red), the agent displays all red at once; it never shows a yellow the controller did
not decide. A green or yellow cut short that way is still recorded, in ``failsafe_cuts``
(counted and reported, never dropped), not as a violation of the controller's sequence. Only a change TO all red
on a sample marked ``failsafe`` is treated so; every other check, including conflicting aspects, is unchanged.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from .safety_monitor import TimingSpec, Violation

ASPECTS = frozenset("GYR")
PERMISSIVE = frozenset("GY")


@dataclass
class _Group:
    aspect: str | None = None
    since: int | None = None  # None: the start of this interval was not observed
    overrun_reported: bool = False


@dataclass
class DisplayMonitor:
    spec: TimingSpec
    tol_ms: int
    min_tol_ms: int = 0
    violations: list[Violation] = field(default_factory=list)
    failsafe_cuts: list[Violation] = field(default_factory=list)
    checks: int = 0
    _groups: dict[str, _Group] = field(default_factory=lambda: {"NS": _Group(), "EW": _Group()})
    _all_red_since: int | None = None
    _prev_shown: tuple[str, str] = ("?", "?")

    def _v(self, t: int, inv: str, detail: str) -> None:
        self.violations.append(Violation(t, inv, detail))

    def _cut(self, t: int, inv: str, detail: str, cause: str) -> None:
        self.failsafe_cuts.append(Violation(t, inv, f"fail-safe all red ({cause}): {detail}"))

    def reject(self, t_ms: int, ns: str, ew: str) -> None:
        """The controller reported an aspect pair that was NOT displayed (unknown or conflicting)."""
        self._v(t_ms, "controller aspects rejected (all red displayed)", f"ns={ns!r} ew={ew!r}")

    def reject_release(self, t_ms: int, ns: str, ew: str, reason: str) -> None:
        """Log the rejected attempt separately from what SUMO actually displayed."""
        self._v(t_ms, "INV-2 release withheld (all red displayed)", f"ns={ns} ew={ew} after {reason}")

    def observe(self, t_ms: int, ns: str, ew: str, *, failsafe: bool = False, cause: str = "controller lost") -> None:
        """``failsafe``: this sample is the agent's all-red display because the controller is lost (or not yet
        re-synchronised after a reconnect). Only valid together with ``ns == ew == "R"``."""
        self.checks += 1
        s, tol, low = self.spec, self.tol_ms, self.min_tol_ms
        if ns not in ASPECTS or ew not in ASPECTS:
            self._v(t_ms, "displayed aspect unknown", f"ns={ns!r} ew={ew!r}")
            return
        if ns in PERMISSIVE and ew in PERMISSIVE:
            self._v(t_ms, "INV-1 displayed conflicting aspects", f"ns={ns} ew={ew}")
        if failsafe and (ns, ew) != ("R", "R"):
            self._v(t_ms, "fail-safe display not all red", f"ns={ns} ew={ew}")
            failsafe = False
        for name, now in (("NS", ns), ("EW", ew)):
            g = self._groups[name]
            if g.aspect is None:  # first sample: interval start unknown
                g.aspect = now
                continue
            if now == g.aspect:
                held = None if g.since is None else t_ms - g.since
                if now == "G" and held is not None and held > s.max_green_ms + 2 * tol and not g.overrun_reported:
                    self._v(t_ms, "INV-3 displayed green beyond max", f"{name} green {held} ms")
                    g.overrun_reported = True
                continue
            prev, dur = g.aspect, (None if g.since is None else t_ms - g.since)
            # A fail-safe cut to red is recorded separately (see module docstring), never silently.
            record = (lambda t, inv, d: self._cut(t, inv, d, cause)) if failsafe else self._v
            if prev == "G" and now == "R":
                record(t_ms, "INV-2 displayed green->red without yellow", name)
            if prev == "Y" and now != "R":
                self._v(t_ms, "INV-2 displayed yellow not followed by red", f"{name} Y->{now}")
            if prev == "Y" and dur is not None and dur < s.yellow_ms - low:
                record(t_ms, "INV-2 displayed yellow too short", f"{name} {dur} ms")
            if prev == "G" and dur is not None and dur < s.min_green_ms - low:
                record(t_ms, "INV-3 displayed green too short", f"{name} {dur} ms")
            other = self._prev_shown[1] if name == "NS" else self._prev_shown[0]
            if now == "G" and other in PERMISSIVE:  # the other group was still lit one sample ago: no clearance
                self._v(t_ms, "INV-2 displayed all-red clearance too short", f"none before {name} green")
            elif now == "G" and self._all_red_since is not None:
                clear = t_ms - self._all_red_since
                if clear < s.all_red_ms - low:
                    self._v(t_ms, "INV-2 displayed all-red clearance too short", f"{clear} ms before {name} green")
            g.aspect, g.since, g.overrun_reported = now, t_ms, False
        self._prev_shown = (ns, ew)
        both_red = ns == "R" and ew == "R"
        if both_red and self._all_red_since is None and any(g.since is not None for g in self._groups.values()):
            self._all_red_since = t_ms
        elif not both_red:
            self._all_red_since = None

    @property
    def ok(self) -> bool:
        return not self.violations
