"""uv run python -m tazyn_api [--host 127.0.0.1] [--port 8000]"""

from __future__ import annotations

import argparse
import logging
import time

import uvicorn


def main() -> None:
    ap = argparse.ArgumentParser(prog="tazyn_api")
    ap.add_argument("--host", default="127.0.0.1", help="bind address (default: loopback only)")
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    if args.host not in ("127.0.0.1", "localhost", "::1"):
        logging.warning("binding to %s: the MVP API has NO authentication — use only on an isolated network", args.host)
    logging.basicConfig(
        level=logging.INFO,
        format='{"ts":"%(asctime)s.%(msecs)03dZ","level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}',
        datefmt="%Y-%m-%dT%H:%M:%S",
    )
    logging.Formatter.converter = time.gmtime  # structured logs use UTC, like every persisted timestamp
    uvicorn.run("tazyn_api.app:app", host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
