"""Host process isolation and isolated TCP gateway lifecycle tests."""

import socket
import sys
from unittest.mock import Mock, call

import pytest

from tazyn_wire import SubprocessTransport, TcpTransport


def test_host_subprocess_has_no_api_or_model_credentials(monkeypatch):
    for key in (
        "TAZYN_OPERATOR_TOKEN",
        "TAZYN_OPERATORS",
        "TAZYN_OFFICIAL_TOKEN",
        "ANTHROPIC_AUTH_TOKEN",
        "OPENAI_API_KEY",
    ):
        monkeypatch.setenv(key, "local-test-secret")
    script = (
        "import os; print('clean' if 'local-test-secret' not in os.environ.values() else 'leaked', flush=True); input()"
    )
    with SubprocessTransport([sys.executable, "-c", script]) as child:
        assert child.hello == "clean"


@pytest.fixture
def connect(monkeypatch: pytest.MonkeyPatch) -> Mock:
    create = Mock(return_value=Mock(spec=socket.socket))
    create.return_value.makefile.return_value.readline.return_value = "HELLO v=1 platform=qnx\n"
    monkeypatch.setattr(socket, "create_connection", create)
    return create


def test_unterminated_state_is_not_a_valid_reply(connect: Mock) -> None:
    sock = connect.return_value
    stream = sock.makefile.return_value
    transport = TcpTransport("test.invalid")
    stream.readline.return_value = "STATE v=1 t=10000 state=NS_GREEN ns=G ew=R"
    with pytest.raises(ConnectionError, match="mid-reply"):
        transport.exchange("QUERY v=1")
    sock.close.assert_called_once()
    stream.write.assert_called_once_with("QUERY v=1\n")


def test_healthy_tcp_uses_nodelay_once_and_quits_only_once(connect: Mock) -> None:
    sock = connect.return_value
    stream = sock.makefile.return_value
    with TcpTransport("test.invalid", 7304, timeout_s=0.5) as transport:
        assert transport.hello == "HELLO v=1 platform=qnx"
        stream.readline.side_effect = ["EVT v=1\n", "STATE v=1\n", "STATE v=1\n"]
        assert transport.exchange("QUERY v=1") == ["EVT v=1", "STATE v=1"]
        assert transport.exchange("QUERY v=1") == ["STATE v=1"]
    transport.close()
    connect.assert_called_once_with(("test.invalid", 7304), timeout=0.5)
    sock.setsockopt.assert_called_once_with(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    assert stream.write.call_args_list == [call("QUERY v=1\n"), call("QUERY v=1\n"), call("QUIT v=1\n")]
    stream.close.assert_called_once()
    sock.close.assert_called_once()


@pytest.mark.parametrize("failure", ["setsockopt", "makefile", "timeout", "eof"])
def test_failed_tcp_setup_releases_every_open_resource(connect: Mock, failure: str) -> None:
    sock = connect.return_value
    stream = sock.makefile.return_value
    if failure in {"setsockopt", "makefile"}:
        getattr(sock, failure).side_effect = OSError("setup failed")
    elif failure == "timeout":
        stream.readline.side_effect = TimeoutError("missing hello")
    else:
        stream.readline.return_value = ""
    with pytest.raises(OSError):
        TcpTransport("test.invalid")
    connect.assert_called_once()
    sock.close.assert_called_once()
    assert stream.close.call_count == int(failure in {"timeout", "eof"})
    stream.write.assert_not_called()


@pytest.mark.parametrize("failure", ["write", "flush", "timeout", "eof"])
def test_failed_tcp_exchange_disconnects_immediately_without_retry_or_quit(connect: Mock, failure: str) -> None:
    sock = connect.return_value
    stream = sock.makefile.return_value
    transport = TcpTransport("test.invalid")
    if failure in {"write", "flush"}:
        getattr(stream, failure).side_effect = BrokenPipeError("send failed")
    else:
        stream.readline.side_effect = ["EVT v=1\n", TimeoutError("read failed") if failure == "timeout" else ""]
    # Cleanup errors must not mask the original failure or prevent socket close.
    sock.shutdown.side_effect = OSError("disconnected")
    stream.close.side_effect = OSError("flush failed")
    with pytest.raises(OSError, match=r"send failed|read failed|gateway closed"):
        transport.exchange("QUERY v=1")
    sock.shutdown.assert_called_once_with(socket.SHUT_RDWR)
    stream.close.assert_called_once()
    sock.close.assert_called_once()
    with pytest.raises(ConnectionError, match="closed"):
        transport.exchange("QUERY v=1")
    transport.close()
    transport.close()
    connect.assert_called_once()
    stream.write.assert_called_once_with("QUERY v=1\n")
    sock.close.assert_called_once()
