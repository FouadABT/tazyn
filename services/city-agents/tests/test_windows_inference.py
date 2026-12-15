"""Read-only model access when the demo API runs inside WSL."""

import json
import subprocess

import pytest

from tazyn_agents import inference as ai


def test_windows_local_model_keeps_input_off_command_line_and_no_external_addresses(monkeypatch):
    monkeypatch.setenv("TAZYN_WINDOWS_AI", "1")
    monkeypatch.setenv("TAZYN_LOCAL_AI_URL", "http://127.0.0.1:18080/v1")
    monkeypatch.setenv("HTTP_PROXY", "irrelevant")

    def run(cmd, **kw):
        assert cmd[0] == "/mnt/c/Windows/System32/curl.exe"
        assert cmd[1] == "--disable" and "--location" not in cmd
        assert cmd[cmd.index("--noproxy") + 1] == "*"
        assert set(kw["env"]) <= {"WSL_INTEROP", "WSL_DISTRO_NAME"}
        if cmd[-1].endswith("/models"):
            assert kw["input"] == b""
            return subprocess.CompletedProcess(cmd, 0, b'{"data":[{"id":"demo"}]}200')
        assert cmd[-1] == "http://127.0.0.1:18080/v1/chat/completions"
        assert "test input" not in str(cmd)
        assert json.loads(kw["input"])["messages"][1]["content"] == "test input"
        return subprocess.CompletedProcess(cmd, 0, b'{"choices":[{"message":{"content":"draft"}}]}200')

    monkeypatch.setattr(ai.subprocess, "run", run)
    monkeypatch.delenv("TAZYN_LOCAL_AI_MODEL", raising=False)
    assert ai.local_status() == (True, "demo")
    assert ai.local_complete("rules", "test input", "demo", 7) == ("draft", "demo")
    with pytest.raises(ai.Unavailable):
        ai._windows_loopback("other/path", None)
    monkeypatch.setenv("TAZYN_LOCAL_AI_URL", "http://127.0.0.1:18004/v1")
    assert not ai.local_status()[0]


@pytest.mark.parametrize("reply", [b"{}302", b"{}500", b"[]200", b" " * 256001 + b"200"])
def test_windows_local_rejects_redirects_error_and_bad_responses(monkeypatch, reply):
    monkeypatch.setenv("TAZYN_WINDOWS_AI", "1")
    monkeypatch.setattr(ai.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess([], 0, reply))
    assert ai.local_status()[0] is False
