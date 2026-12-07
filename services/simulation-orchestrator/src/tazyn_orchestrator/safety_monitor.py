"""Independent safety monitor.

Re-checks the controller's observable behaviour from OUTSIDE the controller:
per-step aspects plus the TRANSITION audit trail. It is a separate
implementation (Python) of the same invariants the C++ tests check, so a defect
in one is unlikely to hide in both. It never influences control.
"""

from __future__ import annotations

from dataclasses import dataclass, field

PERMISSIVE = {"G", "Y"}

# Specification of permitted transitions (docs/safety/SAFETY_BOUNDARIES.md §3).
ALLOWED = {
    ("INIT_ALL_RED", "NS_GREEN"),
    ("NS_GREEN", "NS_YELLOW"),
    ("NS_YELLOW", "ALL_RED_AFTER_NS"),
    ("ALL_RED_AFTER_NS", "EW_GREEN"),
    ("EW_GREEN", "EW_YELLOW"),
    ("EW_YELLOW", "ALL_RED_AFTER_EW"),
    ("ALL_RED_AFTER_EW", "NS_GREEN"),
    ("FAULT_ALL_RED", "INIT_ALL_RED"),
}


@dataclass(frozen=True)
class TimingSpec:
    startup_all_red_ms: int
    min_green_ms: int
    max_green_ms: int
    yellow_ms: int
    all_red_ms: int
    # Intervals must last AT LEAST their configured duration; they may run up to one
    # evaluation period longer because transitions take effect when displayed.
    slack_ms: int = 0


@dataclass
class Violation:
    t_ms: int
    invariant: str
    detail: str


@dataclass
class SafetyMonitor:
    spec: TimingSpec
    violations: list[Violation] = field(default_factory=list)
    checks: int = 0
    faults: int = 0
    _state: str = "INIT_ALL_RED"
    _entered: int = 0
    _shown: str | None = None

    def observe_state(self, t_ms: int, state: str) -> None:
        """What was DISPLAYED at consecutive observations must be equal or one legal step apart."""
        prev, self._shown = self._shown, state
        if prev is None or prev == state or state == "FAULT_ALL_RED":
            return
        if (prev, state) not in ALLOWED:
            self.violations.append(Violation(t_ms, "INV-2 displayed sequence", f"{prev}->{state} between observations"))

    def observe_aspects(self, t_ms: int, ns: str, ew: str) -> None:
        self.checks += 1
        if ns in PERMISSIVE and ew in PERMISSIVE:
            self.violations.append(Violation(t_ms, "INV-1 no conflicting aspects", f"ns={ns} ew={ew}"))

    def observe_event(self, t_ms: int, etype: str, fields: dict[str, str]) -> None:
        if etype == "START":
            self._state, self._entered = "INIT_ALL_RED", t_ms
            return
        if etype == "FAULT":
            self.faults += 1
            self._state, self._entered = "FAULT_ALL_RED", t_ms
            return
        if etype != "TRANSITION":
            return
        frm, to = fields.get("from", "?"), fields.get("to", "?")
        if frm != self._state:
            self.violations.append(Violation(t_ms, "trace consistency", f"from={frm} expected {self._state}"))
        if (frm, to) not in ALLOWED:
            self.violations.append(Violation(t_ms, "INV-2 permitted transitions", f"{frm}->{to}"))
        d = t_ms - self._entered
        s = self.spec

        def outside(lo: int) -> bool:
            return not lo <= d <= lo + s.slack_ms

        if frm in ("NS_YELLOW", "EW_YELLOW") and outside(s.yellow_ms):
            self.violations.append(Violation(t_ms, "INV-2 yellow interval", f"{d} ms"))
        elif frm in ("ALL_RED_AFTER_NS", "ALL_RED_AFTER_EW") and outside(s.all_red_ms):
            self.violations.append(Violation(t_ms, "INV-2 all-red clearance", f"{d} ms"))
        elif frm in ("NS_GREEN", "EW_GREEN") and not s.min_green_ms <= d <= s.max_green_ms + s.slack_ms:
            self.violations.append(Violation(t_ms, "INV-3 green bounds", f"{d} ms"))
        elif frm == "INIT_ALL_RED" and outside(s.startup_all_red_ms):
            self.violations.append(Violation(t_ms, "INV-8 startup clearance", f"{d} ms"))
        self._state, self._entered = to, t_ms

    @property
    def ok(self) -> bool:
        return not self.violations
