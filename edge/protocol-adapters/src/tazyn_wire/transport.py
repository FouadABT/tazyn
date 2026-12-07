"""Transports that carry wire-protocol lines to a controller.

* SubprocessTransport — the host controller binary over stdin/stdout (dev/CI).
* TcpTransport        — tazyn-gateway on a QNX target (lab network only).

Both read the controller's HELLO line first so callers can record which
implementation and platform actually answered (provenance).
"""

from __future__ import annotations

import socket
import subprocess
from abc import ABC, abstractmethod
from collections.abc import Sequence
from pathlib import Path

from .codec import TERMINAL_VERBS


class Transport(ABC):
    hello: str = ""

    @abstractmethod
    def exchange(self, line: str) -> list[str]:
        """Send one line; return all response lines up to and including the terminal line."""

    @abstractmethod
    def close(self) -> None: ...

    def __enter__(self) -> Transport:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    @staticmethod
    def _is_terminal(line: str) -> bool:
        return line.split(" ", 1)[0] in TERMINAL_VERBS


class SubprocessTransport(Transport):
    def __init__(self, argv: Sequence[str | Path]) -> None:
        self._argv = [str(a) for a in argv]
        self._proc = subprocess.Popen(  # noqa: S603 - argv is built by our own code, no shell
            self._argv,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self.hello = self._readline()

    def _readline(self) -> str:
        assert self._proc.stdout is not None
        line = self._proc.stdout.readline()
        if not line:
            err = self._proc.stderr.read() if self._proc.stderr else ""
            raise ConnectionError(f"controller process exited (code={self._proc.poll()}): {err.strip()}")
        return line.rstrip("\r\n")

    def exchange(self, line: str) -> list[str]:
        assert self._proc.stdin is not None
        try:
            self._proc.stdin.write(line + "\n")
            self._proc.stdin.flush()
        except (BrokenPipeError, OSError) as exc:
            raise ConnectionError("controller process is not accepting input") from exc
        out: list[str] = []
        while True:
            r = self._readline()
            out.append(r)
            if self._is_terminal(r):
                return out

    def close(self) -> None:
        if self._proc.poll() is None:
            try:
                assert self._proc.stdin is not None
                self._proc.stdin.write("QUIT v=1\n")
                self._proc.stdin.flush()
                self._proc.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                self._proc.kill()
                self._proc.wait(timeout=2)
        for s in (self._proc.stdin, self._proc.stdout, self._proc.stderr):
            if s:
                s.close()


class TcpTransport(Transport):
    """Client for tazyn-gateway. NO authentication yet — isolated lab networks only."""

    def __init__(self, host: str, port: int = 7300, timeout_s: float = 2.0) -> None:
        self._sock = socket.create_connection((host, port), timeout=timeout_s)
        self._file = self._sock.makefile("rw", encoding="ascii", newline="\n")
        self.hello = self._readline()

    def _readline(self) -> str:
        line = self._file.readline()
        if not line:
            raise ConnectionError("gateway closed the connection")
        return line.rstrip("\r\n")

    def exchange(self, line: str) -> list[str]:
        self._file.write(line + "\n")
        self._file.flush()
        out: list[str] = []
        while True:
            r = self._readline()
            out.append(r)
            if self._is_terminal(r):
                return out

    def close(self) -> None:
        try:
            self._file.write("QUIT v=1\n")
            self._file.flush()
        except OSError:
            pass
        self._file.close()
        self._sock.close()
