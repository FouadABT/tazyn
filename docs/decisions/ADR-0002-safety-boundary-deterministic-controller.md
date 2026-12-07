# ADR-0002: Safety boundary: deterministic controller, advisory intelligence

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

TAZYN wants to use data-driven and, later, learning-based optimisation for signal timing. Such
components are hard to verify, depend on sensor data of unknown quality, and run on networked,
general-purpose infrastructure. Language models are also of interest for operator assistance.
A wrong signal aspect (two conflicting greens, a skipped clearance) is a safety hazard, so the
component that decides aspects must be small, deterministic and testable exhaustively.

## Decision

1. **Only the deterministic controller decides signal aspects.** The portable C++ core
   (`edge/qnx-controller`, class `Controller`) owns the state machine. Its transition table
   (`kAllowedTransitions`) contains no green-to-green edge and no edge that skips a yellow or all-red
   interval; any state may only additionally go to `FAULT_ALL_RED`.
2. **Everything else is advisory and untrusted.** The optimizer (`tazyn_optimizer`) returns a
   `Proposal` or `Withheld`; the orchestrator sends proposals as `REC` lines. Emergency requests
   (`EMERG`), heartbeats, resets and fault injection arrive the same way. The controller validates
   every command (version, id, replay, timestamps, TTL, confidence, green bounds, step size, cycle
   length, emergency conflicts) and answers with a stable reject code.
3. **LLMs and agents never actuate.** They may explain data to operators; they never produce `REC`,
   `EMERG`, `RESET` or `FAULT` commands. No LLM is used at runtime in this repository.
4. **The controller is deterministic.** It never reads a clock; every call receives `now` on the
   controller time base. Identical input sequences give identical outputs and audit trails
   (property test `identical_inputs_produce_identical_audit_trail`).
5. **Fail safe and fall back.** Clock regression, illegal transitions, conflicting outputs and
   invalid configuration latch `FAULT_ALL_RED` (red flashing) until an operator `RESET`. Loss of
   optimizer contact in `ADAPTIVE` mode switches to `FALLBACK` (fixed plan) after
   `comm_timeout_ms`, and so does expiry of the accepted plan (heartbeats alone never keep
   `ADAPTIVE`). Missing or untrustworthy input makes the optimizer withhold rather than guess.
   (An earlier version also latched a `transition_storm` fault after more than 16 catch-up
   transitions in one evaluation; that mechanism was removed when the controller moved to at most
   one transition per evaluation, see the consequences below.)
6. **Defence in depth.** The optimizer also respects the bounds it knows (`Bounds`), and an
   independent Python `SafetyMonitor` re-checks aspects and transitions from outside the controller.
   Neither is relied on for correctness.

## Consequences

- The optimizer can be replaced or extended (MPC, RL, coordination are planned extension points)
  without changing the safety argument, as long as it only speaks through `REC`.
- Every rejected command is observable (`EVT REC_REJECTED`, `ACK ... code=...`, `rejected` counter)
  and shown in the dashboard; scenario `s6-invalid-recommendation` checks that eight kinds of invalid
  recommendations are rejected with the expected codes.
- A recommendation only changes the *next* green; the current green keeps the duration locked at its
  start. Adaptive response is therefore delayed by up to one phase.
- Emergency priority cannot shorten yellow or all-red; worst-case time to serve is bounded by
  `2 * (yellow_ms + all_red_ms) + min_green_ms` plus one evaluation step.
- The controller performs at most one transition per evaluation, effective at the evaluation time,
  so every interval is displayed for at least its configured duration and at most one evaluation
  period longer; a late evaluation is audited (`LATE_EVALUATION`) instead of being replayed in the
  past. Timing precision therefore depends on the evaluation period of the front-end.
- The boundary is only as strong as the controller's input validation and its deployment: the TCP
  gateway and the API currently have no authentication (see
  [ADR-0006](ADR-0006-qnx-native-ipc-gateway-split.md), [ADR-0007](ADR-0007-python-fastapi-modular-monolith.md)).
- This boundary is a software design property of a simulation prototype. It is not a certified
  safety function; a field deployment would add approved controllers and hardware interlocks
  ([DEPLOYMENT_MODEL.md](../architecture/DEPLOYMENT_MODEL.md), section 3).

## Alternatives considered

- **Optimizer sets aspects directly**: removes the verifiable boundary; any optimizer defect or bad
  sensor input becomes a safety defect.
- **Validate in the optimizer or API only**: puts the safety checks in the largest, least
  deterministic and network-exposed components.
- **LLM-driven control with guardrails**: output is not deterministic or verifiable at the level
  required for signal aspects; rejected for actuation, acceptable only for explanation.
