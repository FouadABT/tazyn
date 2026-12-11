"""TAZYN table-top crossroad: mirror one city crossroad's TAZYN controller decision onto an ESP32 model.

The bridge relays; the ESP32 displays; neither decides. See docs/hackathon/TABLETOP_ESP32.md.
"""

from tazyn_tabletop.bridge import Bridge, Decision, FrameWatch, aspects_for, legal_successor

__all__ = ["Bridge", "Decision", "FrameWatch", "aspects_for", "legal_successor"]
