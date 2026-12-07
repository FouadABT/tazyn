# TAZYN Startup Roadmap

Status: plan, not a commitment. As of 2026-12-06.

The only fixed date is the hackathon submission deadline, **15 December 2026**.
Everything after it is sequenced by phase and gated by evidence, not by
calendar. Where a time frame is mentioned it is a target, not a promise.

TAZYN currently has no customers, pilots, partners, funding commitments or
certifications. This roadmap does not assume any.

---

## Phase 0 — Hackathon MVP (until 15 December 2026)

Scope and status: [MVP_SCOPE.md](MVP_SCOPE.md).

Exit criteria: host build and tests passing (done); QNX build and on-target
evidence (not yet done); honest submission that labels host results as host
results.

## Phase 1 — Hardening the prototype (target: first months after the hackathon)

Goal: a controller and toolchain that a qualified third party could review
without finding basic gaps.

- Complete QNX evidence: cross-build, on-target unit tests, timing under load,
  IPC latency, priority-inheritance behaviour, multi-hour soak runs.
- Close known safety gaps: a defined reaction to deadline misses and late
  evaluations (today they are only recorded), persistent and tamper-evident
  audit, restricting which local processes may send `QUIT`/`RESET`/`FAULT`,
  replay protection for emergency requests, explicit green→flash handling
  rules, replay state across restarts.
- Security baseline: authenticated and signed recommendations (HMAC), mTLS on
  the gateway, API authentication with the existing role and permission
  contracts, QNX client credential checks and ability restriction.
- Engineering process: code coverage, static analysis, SBOM, continuous
  integration that builds for QNX with `qcc` (today CI only runs a host-GCC
  syntax preflight of the QNX sources against stub headers, which is not a QNX
  build; dependency audits already run in the `security` workflow).

Exit criteria: all items in [SAFETY_TEST_PLAN.md](../safety/SAFETY_TEST_PLAN.md)
§8 either tested or explicitly accepted with a reason; threats T-01 to T-03
mitigated.

## Phase 2 — Realistic intersection model (target: after Phase 1)

Goal: move from the two-phase demo to the signal structures real
intersections use.

- Configurable phases, signal groups and conflict matrices (the
  `ConflictMatrix` contract already exists in Python; the controller does not
  yet use it).
- Pedestrian phases and clearance, protected and permissive turns, overlaps.
- Timing parameters supplied by a qualified traffic engineer, not demo values.
- Replay of recorded, anonymised detector data (`DataSource.REPLAY`) in
  addition to synthetic simulation.

Exit criteria: scenario and property tests extended to the new model; an
independent review of the controller logic by a traffic-signal engineer.

## Phase 3 — Pilot preparation (no target date)

A field pilot is not possible with software alone. Before TAZYN logic could
influence any real signal, all of the following must be in place:

1. **Certified hardware partner.** A signal-controller or cabinet
   manufacturer whose certified equipment provides the independent safety
   layer — conflict monitor / malfunction management unit, flash transfer,
   hardware watchdog — with TAZYN running as an advisory or tightly bounded
   component inside that architecture. TAZYN does not intend to replace that
   layer.
2. **Municipal and road-authority approvals.** Written approval from the
   authority responsible for the intersection, compliance with the local
   traffic-signal regulations and manual, and the required safety and
   cybersecurity assessments for that jurisdiction.
3. **Field validation.** Bench testing with the partner's hardware,
   hardware-in-the-loop testing, then a monitored shadow mode in which TAZYN
   only *records* what it would have recommended while the existing controller
   keeps full control. Any active pilot follows only after shadow-mode results
   have been reviewed by the authority.
4. **Operations.** Defined responsibilities, incident procedures, data
   protection agreements and insurance appropriate to the pilot.

Exit criteria: all four in place. No date is given because each depends on
third parties.

## Phase 4 — Platform expansion (no target date)

Only after TAZYN Flow has field evidence: extend the platform with the modules
in [FUTURE_MODULES.md](FUTURE_MODULES.md), reusing the same contracts,
provenance rules and safety boundary.

## Standing rules for every phase

- No component of TAZYN is connected to public signals outside an approved,
  supervised pilot with certified hardware.
- No result is published without its provenance (simulated, replayed or
  field; host or QNX).
- No claim of certification, standards compliance, customer or partnership is
  made until it exists in writing.
