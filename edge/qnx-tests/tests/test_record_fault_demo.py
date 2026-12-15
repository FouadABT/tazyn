# SPDX-License-Identifier: Apache-2.0
"""Evidence must belong to the current dispatch, even on repeated runs."""

import runpy
import unittest
from pathlib import Path

recorder = runpy.run_path(str(Path(__file__).resolve().parents[1] / "record_fault_demo.py"))
new_trip = recorder["new_trip"]
reported_priority = recorder["reported_priority"]


class TestAmbulanceRecording(unittest.TestCase):
    def test_queued_dispatch_ignores_previous_arrival(self):
        old = {"target": "rn29", "id": "a1", "status": "arrived"}
        new = {"target": "rn29", "id": "a2", "status": "driving"}
        self.assertIsNone(new_trip({"ambulances": [old]}, {"a1"}, "rn29"))
        self.assertEqual(new_trip({"ambulances": [new, old]}, {"a1"}, "rn29"), new)

    def test_ambiguous_or_wrong_target_cannot_count_as_arrival(self):
        new = {"id": "a2", "target": "rn29"}
        with self.assertRaises(ValueError):
            new_trip({"ambulances": [new, {**new, "id": "a3"}]}, set(), "rn29")
        with self.assertRaises(ValueError):
            new_trip({"ambulances": [new]}, set(), "other")

    def test_requires_preemption_and_accepted_event_for_this_request(self):
        request = {"id": "req2", "group": "EW"}
        event = {**request, "cmd": "EMERG", "verdict": "ACCEPTED"}
        signal = {"preempt": "EW", "last_emergency": event}
        self.assertTrue(reported_priority(signal, request))
        self.assertFalse(reported_priority({**signal, "preempt": "none"}, request))
        self.assertFalse(reported_priority(signal, {**request, "id": "req1"}))
        for change in ({"verdict": "REJECTED"}, {"cmd": "EMERG_CLEAR"}, {"group": "NS"}):
            self.assertFalse(reported_priority({**signal, "last_emergency": {**event, **change}}, request))
