"""Small, read-only projection of the reviewed E11c recording. Never feeds a live controller."""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

from fastapi import APIRouter, HTTPException

from tazyn_orchestrator.paths import repo_root

router = APIRouter()
SOURCE = "docs/qnx/evidence/2026-12-11_qnx-e11/E11c_ambulance_samples.jsonl"


@lru_cache(maxsize=1)
def replay_data() -> dict[str, Any]:
    samples = []
    try:
        with (repo_root() / SOURCE).open(encoding="utf-8") as f:
            for line in f:
                row = json.loads(line)
                h, m, s = map(int, row["clock"].split(":"))
                samples.append(
                    {
                        "clock": row["clock"],
                        "t_s": h * 3600 + m * 60 + s,
                        "ambulances": row["ambulances"],
                        "signals": row["signals"],
                    }
                )
        if not samples:
            raise ValueError("no samples")
    except (OSError, KeyError, TypeError, ValueError) as exc:
        raise HTTPException(503, "The E11c recording is unavailable. Start a new simulation instead.") from exc
    return {"source": SOURCE, "samples": samples}


@router.get("/api/city/replay")
def recorded_ambulance() -> dict[str, Any]:
    return replay_data()
