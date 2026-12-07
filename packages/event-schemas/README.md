# event-schemas

- `json/` — generated JSON Schemas for every contract (do not edit by hand; regenerate with `uv run python -m tazyn_contracts.schemas`).
- `wire/v1/golden_inputs.txt` + `golden_session.txt` — the cross-language contract for controller wire protocol v1,
  verified by both `edge/qnx-controller/tests/test_wire.cpp` and `edge/protocol-adapters/tests/test_golden.py`.
  Regenerate only for intentional changes: `python tools/regen_golden.py`, then review the diff line by line.
