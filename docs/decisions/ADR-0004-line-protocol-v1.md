# ADR-0004: Versioned ASCII line protocol v1 for the controller

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

The controller receives commands from untrusted clients (orchestrator, gateway, CLI) over stdin,
TCP and QNX native message passing. The parser is part of the safety-critical code path: it must be
small, bounded in memory and time, free of third-party dependencies, identical on host and QNX, and
easy to mirror in Python. Humans also need to read and type commands during demos and on-target
tests (`tazyn-ctl "QUERY v=1"`).

## Decision

Use a line-oriented ASCII protocol, version 1, specified in
[EVENT_CONTRACTS.md section 5](../architecture/EVENT_CONTRACTS.md#5-controller-wire-protocol-v1):

- `<VERB> v=1 key=value ...` per line; verbs `[A-Z_]+`, keys `[a-z_]+`, values printable ASCII
  without space or `=`.
- Hard limits: 512-byte line, 128-byte value; duplicate keys, missing or unsupported `v` rejected.
- Every inbound line yields zero or more `EVT` lines and exactly one terminal line (`ACK`, `STATE`,
  `STATS`, `ERR`, `BYE`).
- Two implementations: C++ `src/wire.cpp` and Python `tazyn_wire/codec.py`.
- A **golden session** (`packages/event-schemas/wire/v1/golden_inputs.txt` and
  `golden_session.txt`) is the cross-language contract: both the C++ test (`test_wire.cpp`) and the
  Python tests must reproduce it byte for byte. It is regenerated only with
  `tools/regen_golden.py` and a reviewed diff.

JSON is used on the Python/API side (Pydantic contracts, telemetry frames), not on the controller
side.

## Consequences

- The C++ parser (`wire::parse`) is about 30 lines using only small strings and a `std::map`; no JSON library
  enters the safety-critical code or needs to be cross-compiled for QNX.
- The QNX IPC request is a fixed-size struct holding one line (`LineRequest`, 512 + 1 bytes), so
  message sizes are bounded.
- Free text (optimizer reasons) must be reduced to a token set; rich explanations stay on the Python
  side (`DecisionRecord.reason`).
- No nesting or typed values: every field is a string, and numeric validation is per field. A
  malformed number is reported as `MISSING_FIELD`.
- Two implementations can drift; the golden session and `tests/contracts/test_cross_language.py`
  detect drift only for the paths they cover (several reject codes are not in the golden session).
- Empty values cannot be represented, so the controller writes `-` for an empty value in audit
  details (for example `reason=-` for an accepted `REC` without `reason`). An earlier version emitted
  `reason=` with an empty value, which violated the grammar; see EVENT_CONTRACTS section 5.7.
- `BAD_VERSION` is unreachable over the wire because the parser rejects an unsupported `v` first
  (`ERR code=PARSE detail=UNSUPPORTED_VERSION`).

## Alternatives considered

- **JSON lines**: needs a JSON parser in the controller (dependency, larger attack surface,
  unbounded nesting unless restricted) and makes byte-exact golden comparison sensitive to
  formatting.
- **Binary protocol (packed structs, Protocol Buffers, CBOR)**: harder to read in demos and logs;
  Protocol Buffers adds a code generator and runtime to the safety-critical build.
- **Raw QNX messages only (no text)**: would tie the protocol to QNX and make the host front-end and
  Python tooling a separate protocol.
