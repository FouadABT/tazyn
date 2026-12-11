"""Small HTTP helpers shared by the bridge and the polling node (no serial import, so a Raspberry Pi node does
not need pyserial)."""

from __future__ import annotations

import urllib.parse
import urllib.request
from typing import Any

LOOPBACK = {"127.0.0.1", "localhost", "::1"}
MAX_BODY = 4 * 1024 * 1024  # city state
MAX_REPLY = 4 * 1024  # device command / report replies


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:  # never follow redirects
        return None


def opener() -> urllib.request.OpenerDirector:
    """No proxies, no redirects."""
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def check_api(api: str, allow_remote: bool) -> None:
    parsed = urllib.parse.urlparse(api)
    if parsed.scheme not in ("http", "https"):
        raise SystemExit(f"--api must be an http(s) URL, got {api!r}")
    if parsed.hostname not in LOOPBACK and not allow_remote:
        raise SystemExit(
            "--api is not on this machine and the API has no authentication; "
            "use --allow-remote-api on an isolated lab network only"
        )
