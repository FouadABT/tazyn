"""SUMO child environments and startup failure handling."""

import os
import sys
from unittest.mock import Mock

import pytest

from tazyn_city import sumo_env


def test_sumo_tools_and_traci_exclude_credentials(monkeypatch, tmp_path):
    for key in ("TAZYN_OPERATOR_TOKEN", "TAZYN_OPERATORS", "TAZYN_OFFICIAL_TOKEN", "ANTHROPIC_API_KEY", "OTHER_TOKEN"):
        monkeypatch.setenv(key, "local-test-secret")
    log = tmp_path / "tool.log"
    probe = "import os; assert 'local-test-secret' not in os.environ.values(); print(os.environ['SUMO_HOME'])"
    sumo_env.run_logged([sys.executable, "-c", probe], log)
    assert log.read_text(encoding="utf-8").strip() == str(sumo_env.sumo_home())
    launcher = Mock()
    monkeypatch.setattr(sumo_env.subprocess, "Popen", launcher)
    monkeypatch.setattr(sumo_env, "getFreeSocketPort", lambda: 1234)
    init = Mock()
    monkeypatch.setattr(sumo_env.traci, "init", init)
    sumo_env.start_sumo(["sumo"], "sample")
    assert "local-test-secret" not in launcher.call_args.kwargs["env"].values()
    assert os.environ["TAZYN_OPERATOR_TOKEN"] == "local-test-secret"
    init.assert_called_once_with(1234, host="127.0.0.1", label="sample", proc=launcher.return_value)
    launcher.return_value.kill.assert_not_called()


def test_failed_traci_connection_reaps_child(monkeypatch):
    launcher = Mock()
    launcher.return_value.poll.return_value = None
    monkeypatch.setattr(sumo_env.subprocess, "Popen", launcher)
    monkeypatch.setattr(sumo_env, "getFreeSocketPort", lambda: 1234)
    monkeypatch.setattr(sumo_env.traci, "init", Mock(side_effect=ConnectionError))
    with pytest.raises(ConnectionError):
        sumo_env.start_sumo(["sumo"], "sample")
    launcher.return_value.kill.assert_called_once()
    launcher.return_value.wait.assert_called_once()
