"""Taza demo operators. Only SHA-256 fingerprints cross the simulation queue."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
from dataclasses import dataclass

from fastapi import HTTPException, Request

from tazyn_contracts.platform import Permission

from .policy import city_policy, rank_options

_PERMISSIONS = frozenset((Permission.APPROVE_EMERGENCY_DETOUR, Permission.VERIFY_CLOSURE))


def _fingerprint(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def _operators() -> dict[str, bytes]:
    """Single operator or unique named tokens for a shared lab. Fail closed on invalid config."""
    try:
        raw = os.environ.get("TAZYN_OPERATORS")
        pairs = json.loads(raw) if raw else {"operator:taza": os.environ.get("TAZYN_OPERATOR_TOKEN")}
        if not isinstance(pairs, dict) or not all(
            re.fullmatch(r"[a-zA-Z0-9_.:-]{1,64}", actor)
            and isinstance(key, str)
            and key.strip()
            and key != os.environ.get("TAZYN_OFFICIAL_TOKEN")
            for actor, key in pairs.items()
        ):
            return {}
        result = {actor: _fingerprint(key) for actor, key in pairs.items()}
        return result if len(set(result.values())) == len(result) else {}
    except (ValueError, TypeError):
        return {}


@dataclass(frozen=True)
class OperatorCheck:
    actor: str
    fingerprint: bytes
    permission: Permission
    approval: bool

    def __call__(self) -> str | None:
        current = _operators().get(self.actor)
        if self.permission not in _PERMISSIONS or not current or not hmac.compare_digest(current, self.fingerprint):
            return "The operator no longer has permission for this action"
        # A route preview reports modeled free-flow time only. It cannot establish mandatory
        # citywide traffic limits, regardless of whether an unrelated comparison job succeeded.
        if self.approval:
            try:
                blocked = rank_options({"detour": {}}, city_policy())["blocked"]
            except (OSError, ValueError):
                return "The city policy could not be verified"
            if blocked:
                return " ".join(blocked["detour"])
        return None


def require_operator(request: Request, permission: Permission, *, approval: bool = False) -> OperatorCheck:
    if request.app.state.city.run_info.get("city") != "taza":
        raise HTTPException(409, "A Taza simulation must be running")
    keys = _operators()
    if not keys:
        raise HTTPException(503, "Configure a dedicated Taza operator token on the API host")
    token = request.headers.get("x-tazyn-operator")
    if not token:
        raise HTTPException(401, "A traffic operator token is required")
    fingerprint = _fingerprint(token)
    actor = next((name for name, key in keys.items() if hmac.compare_digest(key, fingerprint)), None)
    if actor is None or permission not in _PERMISSIONS:
        raise HTTPException(403, "This credential cannot authorize this action")
    check = OperatorCheck(actor, fingerprint, permission, approval)
    if reason := check():
        raise HTTPException(409, reason)
    return check
