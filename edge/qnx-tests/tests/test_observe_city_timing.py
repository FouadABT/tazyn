# SPDX-License-Identifier: Apache-2.0
"""Local tests for the QNX timing observer. No SSH session, SDK or running city required."""

import json
import runpy
import subprocess
import tempfile
import tomllib
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "observe_city_timing.py"
observer = runpy.run_path(str(SCRIPT))
config = tomllib.loads((SCRIPT.parents[2] / "simulations/cities/taza/city.toml").read_text(encoding="utf-8"))
ROWS = {
    j["id"]: (
        f"STATS v=1 available=true platform=qnx period_us=50000 budget_us=25000 samples={i} "
        f"misses=0 late_min_us=42 late_max_us=42 late_mean_us=42 hist=0:{i}:0:0:0:0:0"
    )
    for i, j in enumerate(config["smart_junction"], start=1)
}
BLOCKS = [f"== tazyn_{key.removeprefix('junction:').replace('-', '_')}\n{line}\n" for key, line in ROWS.items()]
SUCCESS = "RESULT city_status=PASS\n"
REPORT = "date=fixture\n" + "".join(BLOCKS) + SUCCESS


class ObserverTests(unittest.TestCase):
    def test_uses_only_the_read_only_status_command(self) -> None:
        for host in ("10.1.2.3", "172.31.1.2", "192.168.1.2"):
            with self.subTest(host=host):
                command = observer["status_command"](host, "/tmp/tazyn-lab_1", "qnxuser")
                self.assertEqual(command[0:2], ["ssh", "-n"])
                self.assertIn("BatchMode=yes", command)
                self.assertIn("StrictHostKeyChecking=yes", command)
                self.assertIn("ConnectTimeout=3", command)
                self.assertEqual(
                    command[-5:],
                    [f"qnxuser@{host}", "sh", "/tmp/tazyn-lab_1/city_on_target.sh", "/tmp/tazyn-lab_1", "status"],
                )

    def test_rejects_non_lab_hosts_and_unexpected_command_arguments(self) -> None:
        for host in ("127.0.0.1", "172.32.0.1", "192.0.2.1", "guest.local", "::1"):
            with self.subTest(host=host), self.assertRaises(ValueError):
                observer["status_command"](host, "/tmp/tazyn", "qnxuser")
        for directory, user in (
            ("/tmp/tazyn/../other", "qnxuser"),
            ("/tmp/tazyn extra", "qnxuser"),
            ("/tmp/tazyn", "-option"),
            ("/tmp/tazyn", "user name"),
        ):
            with self.subTest(path=directory, user=user), self.assertRaises(ValueError):
                observer["status_command"]("10.1.2.3", directory, user)

    def test_maps_all_taza_service_names_independent_of_order(self) -> None:
        self.assertEqual(len(ROWS), 5)
        report = "date=fixture\n" + "".join(reversed(BLOCKS)) + SUCCESS
        self.assertEqual(observer["measurements"](report), ROWS)

    def test_rejects_partial_ambiguous_or_unsuccessful_reports(self) -> None:
        for report in (
            REPORT.removesuffix(SUCCESS),
            REPORT.replace("PASS", "FAIL"),
            REPORT + "connection dropped\n",
            REPORT.replace(BLOCKS[0], ""),
            REPORT.replace(BLOCKS[0], BLOCKS[1]),
            REPORT.replace("== tazyn_", "== tazyn_unknown_", 1),
            REPORT.replace("STATS v=1", "STATS v=2", 1),
            REPORT.replace("STATS v=1", "STATS v=1 " + "x" * 1024, 1),
        ):
            with self.subTest(report=report), self.assertRaises(ValueError):
                observer["measurements"](report)

    def test_refresh_publishes_a_complete_sample_atomically(self) -> None:
        command = ["mock-status"]
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "qnx-timing.json"
            destination.write_bytes(b"previous")
            replace = Path.replace
            started = datetime.now(UTC)

            def publish(source: Path, target: Path) -> Path:
                self.assertEqual(target, destination)
                self.assertEqual(target.read_bytes(), b"previous")
                self.assertEqual(source.parent.parent, target.parent)
                sample = json.loads(source.read_text(encoding="utf-8"))
                self.assertEqual(sample["controllers"], ROWS)
                observed = datetime.fromisoformat(sample["observed_at"])
                self.assertEqual(observed.tzinfo, UTC)
                self.assertLessEqual(started, observed)
                self.assertLessEqual(observed, datetime.now(UTC))
                return replace(source, target)

            with (
                patch("subprocess.run", return_value=subprocess.CompletedProcess(command, 0, REPORT)) as run,
                patch.object(Path, "replace", autospec=True, side_effect=publish) as commit,
            ):
                observer["observe"](command, destination)
            run.assert_called_once_with(command, timeout=8, text=True, stdout=subprocess.PIPE, check=True)
            commit.assert_called_once()
            self.assertEqual(json.loads(destination.read_bytes())["controllers"], ROWS)
            self.assertEqual(list(destination.parent.iterdir()), [destination])

    def test_failed_poll_or_publish_preserves_prior_contents_and_timestamp(self) -> None:
        command = ["mock-status"]
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "qnx-timing.json"
            previous = b'{"observed_at":"2020-01-01T00:00:00Z","controllers":{}}'
            destination.write_bytes(previous)
            for outcome, error in (
                (subprocess.CalledProcessError(255, command, REPORT), subprocess.CalledProcessError),
                (subprocess.TimeoutExpired(command, 8), subprocess.TimeoutExpired),
                (subprocess.CompletedProcess(command, 0, SUCCESS), ValueError),
                (subprocess.CompletedProcess(command, 0, REPORT), PermissionError),
            ):
                with (
                    self.subTest(error=error),
                    patch("subprocess.run", side_effect=[outcome]),
                    patch.object(Path, "replace", side_effect=PermissionError("destination locked")),
                    self.assertRaises(error),
                ):
                    observer["observe"](command, destination)
                self.assertEqual(destination.read_bytes(), previous)
                self.assertEqual(list(destination.parent.iterdir()), [destination])
