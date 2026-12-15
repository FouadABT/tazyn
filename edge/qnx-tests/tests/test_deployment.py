"""Exercise the POSIX deployment scripts without a network or QNX SDK."""

from __future__ import annotations

import os
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1]


class DeploymentTests(unittest.TestCase):
    """All children run in a temporary sandbox with local stand-ins first on PATH."""

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.env = {**os.environ, "PATH": f"{tmp.name}:/usr/bin:/bin"}
        self.write_exe("scp", "exit 0")
        self.write_exe(
            "ssh",
            """case "$2" in mkdir*) exit 0 ;; esac
printf '%s\\n' "$REPORT"
exit "$SSH_EXIT"
""",
        )
        for command in ("tazyn-ctl", "tazyn-controller", "tazyn-gateway", "tazyn_controller_tests"):
            self.write_exe(command, "exit 0")

    def write_exe(self, name: str, script: str) -> None:
        path = self.directory / name
        path.write_text("#!/bin/sh\n" + script + "\n", encoding="utf-8")
        path.chmod(0o700)

    def run_sh(self, script: str, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["/bin/sh", str(SCRIPTS / script), *args],
            env={**self.env, **env},
            cwd=self.directory,
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )

    def test_ssh_status_and_terminal_result_are_both_required(self) -> None:
        for script, arg, label in (
            ("deploy_and_test.sh", ".", "overall"),
            ("deploy_city.sh", "status", "city_status"),
            ("deploy_city.sh", "link-restore", "link_restore"),
        ):
            success = f"RESULT {label}=PASS"
            for report, exit_code, expected in (
                (success, 0, 0),
                (success, 255, 255),
                ("", 0, 1),
                (f"RESULT {label}=FAIL", 0, 1),
                (success + "ING", 0, 1),
                (success + "\nconnection dropped", 0, 1),
                (success + " (no cut active)", 0, 0),
            ):
                with self.subTest(script=script, report=report, exit_code=exit_code):
                    result = self.run_sh(script, "192.0.2.1", arg, REPORT=report, SSH_EXIT=str(exit_code))
                    self.assertEqual(result.returncode, expected, result.stdout + result.stderr)

    def test_missing_binaries_block_deployment(self) -> None:
        result = self.run_sh("deploy_and_test.sh", "192.0.2.1", "missing")
        self.assertEqual(result.returncode, 3)
        self.assertIn("BLOCKED", result.stderr)

    def test_recorder_cannot_report_pass_after_remote_failure(self) -> None:
        recorder = runpy.run_path(str(SCRIPTS / "record_fault_demo.py"))
        out = self.directory / "capture"
        rec = recorder["Rec"]("http://127.0.0.1:8000", out)
        self.addCleanup(rec.f.close)
        failed = subprocess.CompletedProcess(["sh"], 255, stdout="RESULT city_status=PASS", stderr="ssh interrupted")
        with patch("subprocess.run", return_value=failed), patch("builtins.print"):
            self.assertFalse(recorder["deploy"](rec, "192.0.2.1", "status"))
            self.assertEqual(recorder["finish"](rec, "link", out), 1)
        self.assertIn("RESULT e11_link=FAIL", (self.directory / "capture_summary.txt").read_text())

    def test_recorder_rejects_stale_frames_and_missing_junctions(self) -> None:
        recorder = runpy.run_path(str(SCRIPTS / "record_fault_demo.py"))
        for status, ids, expected in (
            ("running", ["junction:a"], True),
            ("error", ["junction:a"], False),
            ("running", [], False),
            ("running", ["junction:b"], False),
        ):
            with self.subTest(status=status, ids=ids):
                rec = recorder["Rec"]("http://127.0.0.1:8000", self.directory / "poll")
                rec.base = {"junction:a": {}}
                frame = {"signals": [{"id": jid, "controller": {"platform": "qnx"}} for jid in ids]}
                with (
                    rec.f,
                    patch.object(rec, "get", return_value={"status": status, "frame": frame}),
                    patch("builtins.print"),
                ):
                    rec.sample("ambulance")
                self.assertEqual(rec.ok, expected)

    def test_on_target_validates_content_even_when_ipc_succeeds(self) -> None:
        self.write_exe("pidin", "exit 0")
        self.write_exe("uname", "echo QNX lab 8.0.0 test x86pc x86_64")
        self.write_exe("sleep", 'if [ "$1" != 60 ]; then /bin/sleep 0.1; fi')
        self.write_exe(
            "tazyn-controller",
            """echo "INFO name_attach ok name=$8 chid=1"
echo "INFO control_thread policy=$POLICY priority=30 period_ms=50"
if [ "$WARN" = yes ]; then echo "WARN pthread_setschedparam"; fi
while [ ! -e "stop-$8" ]; do /bin/sleep 0.01; done
""",
        )
        self.write_exe(
            "tazyn-ctl",
            """test "$1" = --name || exit 2
case "$3" in
  QUERY*) echo "STATE v=1 t=100 mode=FIXED_TIME ns=R accepted=0 rejected=2 fallbacks=0 fault=none late=0" ;;
  REC*id=t1*) echo "ACK v=1 cmd=REC id=t1 result=REJECTED code=$CODE detail=-" ;;
  REC*id=t2*) echo "ACK v=1 cmd=REC id=t2 result=REJECTED code=TIMING_OUT_OF_BOUNDS detail=-" ;;
  STATS*) echo "STATS v=1 available=true platform=qnx period_us=50000 budget_us=25000 samples=$COUNT misses=1 hist=1" ;;
  QUIT*) touch "stop-$2"; echo "BYE v=1" ;;
  *) exit 2 ;;
esac
""",
        )
        baseline = {"POLICY": "SCHED_FIFO", "WARN": "no", "CODE": "EXPIRED", "COUNT": "1200"}
        for override, failure in (
            ({}, ""),
            ({"POLICY": "SCHED_RR"}, "sched_fifo"),
            ({"WARN": "yes"}, "sched_fifo"),
            ({"CODE": "NONE"}, "expired"),
            ({"COUNT": "0"}, "timing"),
        ):
            with self.subTest(override=override):
                result = self.run_sh("on_target.sh", str(self.directory), **(baseline | override))
                self.assertEqual(result.returncode, int(bool(failure)), result.stdout + result.stderr)
                if failure:
                    self.assertIn(f"RESULT {failure}=FAIL", result.stdout)
                self.assertTrue(result.stdout.endswith("RESULT overall=" + ("FAIL" if failure else "PASS") + "\n"))
