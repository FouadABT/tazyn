"""Cross-cutting contract conventions: identifiers, time, versioning, provenance.

Conventions (see docs/architecture/EVENT_CONTRACTS.md):

* Identifiers are ``<kind>:<slug>`` strings, e.g. ``int:demo-4way-01``. Slugs are
  lowercase ``[a-z0-9-]``; IDs are stable and never reused.
* Persisted/event timestamps are timezone-aware UTC (``datetime`` with tzinfo=UTC),
  serialised as ISO-8601 with ``Z``. Local time is a presentation concern only.
* Controller-side durations/times are integer milliseconds on the controller's
  monotonic time base (``*_ms`` fields); they are never mixed with wall-clock time.
* Every event/message carries ``schema_version``; consumers reject versions they
  do not understand.
* Every data-bearing message carries ``source`` provenance so a UI can never
  present simulated data as real-world data.
"""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, datetime
from enum import StrEnum
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

SCHEMA_VERSION = 1

_ID_RE = re.compile(r"^[a-z]{2,8}:[a-z0-9][a-z0-9-]{0,62}$")


def _check_id(value: str) -> str:
    if not _ID_RE.match(value):
        raise ValueError(f"invalid identifier {value!r}; expected '<kind>:<slug>' with slug [a-z0-9-]")
    return value


def _check_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None or value.utcoffset().total_seconds() != 0:
        raise ValueError("timestamps must be timezone-aware UTC")
    return value


EntityId = Annotated[str, AfterValidator(_check_id)]
UtcTimestamp = Annotated[datetime, AfterValidator(_check_utc)]


def utc_now() -> datetime:
    return datetime.now(UTC)


def deterministic_id(kind: str, *parts: object) -> str:
    """Stable ID derived from its inputs (used for simulation entities and runs).

    The same scenario + seed always yields the same IDs, which keeps simulation
    output diffable and reproducible.
    """
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:16]
    return f"{kind}:{digest}"


class DataSource(StrEnum):
    """Where a piece of information came from. Displayed on every UI view."""

    SIMULATION = "simulation"  # produced by the TAZYN simulator
    HOST_CONTROLLER = "host-controller"  # portable controller running on a dev host (NOT QNX)
    QNX_CONTROLLER = "qnx-controller"  # tazyn-controller running on a QNX 8.0 target
    REPLAY = "replay"  # recorded data played back
    FIELD = "field"  # real field equipment (NOT supported in this MVP)


class Contract(BaseModel):
    """Base for all contracts: strict, immutable, explicit version."""

    model_config = ConfigDict(extra="forbid", frozen=True, use_enum_values=False)

    schema_version: int = Field(default=SCHEMA_VERSION, ge=1, le=SCHEMA_VERSION)
