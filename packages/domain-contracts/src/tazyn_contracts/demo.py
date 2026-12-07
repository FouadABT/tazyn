"""The single simulated four-way intersection used by the MVP."""

from __future__ import annotations

from .traffic import (
    Approach,
    Compass,
    ConflictMatrix,
    Intersection,
    Lane,
    Movement,
    SignalGroup,
    SignalGroupId,
)

DEMO_INTERSECTION_ID = "int:demo-4way-01"

GROUP_OF: dict[Compass, SignalGroupId] = {
    Compass.N: SignalGroupId.NS,
    Compass.S: SignalGroupId.NS,
    Compass.E: SignalGroupId.EW,
    Compass.W: SignalGroupId.EW,
}


def demo_intersection() -> Intersection:
    approaches = tuple(
        Approach(
            id=f"app:demo-{c.value.lower()}",
            heading_from=c,
            lanes=(
                Lane(
                    id=f"lane:demo-{c.value.lower()}-0",
                    index=0,
                    movements=frozenset({Movement.THROUGH, Movement.RIGHT, Movement.LEFT}),
                ),
            ),
            signal_group=GROUP_OF[c],
        )
        for c in Compass
    )
    return Intersection(
        id=DEMO_INTERSECTION_ID,
        name="TAZYN demo intersection (simulated, single lane per approach)",
        approaches=approaches,
        signal_groups=(
            SignalGroup(id=SignalGroupId.NS, approaches=frozenset({Compass.N, Compass.S})),
            SignalGroup(id=SignalGroupId.EW, approaches=frozenset({Compass.E, Compass.W})),
        ),
        conflict_matrix=ConflictMatrix(conflicts=frozenset({(SignalGroupId.NS, SignalGroupId.EW)})),
        simulated=True,
    )
