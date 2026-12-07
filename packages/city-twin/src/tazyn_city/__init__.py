"""TAZYN city twin.

Real street network (OpenStreetMap) + simulated traffic in Eclipse SUMO.

Boundaries (same as TAZYN Flow, see docs/safety/SAFETY_BOUNDARIES.md):
- Everything here is simulation or advice. Field equipment is simulated; nothing connects to real devices.
- Signal aspects at smart junctions are decided only by a TAZYN controller (edge/qnx-controller);
  this package applies the controller's aspects to the simulated signal, it never chooses them.
- Every output carries provenance: the map is real (OSM), traffic volumes are assumptions.
"""

from .config import CityConfig, SmartJunction, load_city

__all__ = ["CityConfig", "SmartJunction", "load_city"]
