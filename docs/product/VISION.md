# TAZYN — Urban Intelligence Platform

**Cities that think. Systems that respond.**

Status: early-stage prototype. This document states intent and design
principles. Where it mentions capabilities, it says whether they exist in this
repository today. TAZYN has no customers, pilots, partners or certifications.

---

## 1. Problem

City infrastructure — traffic signals, transit, roads, environmental sensors,
emergency response — is run by separate systems that rarely share data and
often cannot react to what is happening now. Traffic signals are a clear
example: many intersections run fixed timing plans, so a plan tuned for
average demand cannot respond to a sudden queue, an incident or an approaching
emergency vehicle.

Adding "intelligence" to such systems creates a second problem. Machine
learning, optimization and cloud services are useful for estimating demand and
proposing changes, but they are not deterministic, they can be wrong, and they
can be attacked. When they directly control physical equipment, their
failures become physical failures.

TAZYN's thesis is that both problems can be addressed together: let
intelligence *propose*, and let a small, deterministic, verifiable component
at the edge *decide* — and fall back to a known-safe behaviour when the
intelligence is missing or wrong.

## 2. Principles

| Principle | What it means | Where it shows in the code today |
|---|---|---|
| **Safety boundary** | Intelligence is advisory. Only a deterministic controller decides what physical equipment does, and it validates every input against its own limits. | Implemented for TAZYN Flow: the optimizer sends recommendations; `Controller::submit()` validates and may reject them ([SAFETY_BOUNDARIES.md](../safety/SAFETY_BOUNDARIES.md)). |
| **Edge-first** | Decisions that affect safety are made next to the equipment, not in a remote service. Cloud and city-level services add value but are not on the critical path. | The controller core is self-contained C++ with no network or OS dependency; a QNX front-end keeps networking in a separate gateway process (written, not yet built or run on QNX). |
| **Offline operation** | Losing the network, the optimizer or a sensor must lead to a defined, safe behaviour, not to undefined behaviour. | The controller runs a fixed plan without input and falls back to it when optimizer contact is lost (watchdog), verified on the development host. |
| **Explainability** | Every decision has a recorded reason that a person can read: why a plan was proposed, why it was accepted or rejected, why the mode changed. | Stable reject codes (`EXPIRED`, `TIMING_OUT_OF_BOUNDS`, ...); audit events for every transition and decision; the optimizer's reason string is recorded with each recommendation. |
| **Privacy by design** | Collect the minimum: aggregate counts and queue estimates rather than identities; keep raw sensor data at the edge; record provenance for every value. | The prototype processes only simulated counts and no personal data. Every data-bearing message carries a `DataSource` provenance field. Raw-sensor handling does not exist yet. |
| **Honest provenance** | A user must always know whether data is simulated, replayed or real, and which controller produced it. | The dashboard always shows a "SIMULATION" banner, the controller type (host build vs QNX) and "Field equipment: none". |

## 3. Products

| Product | Purpose | State in this repository |
|---|---|---|
| **TAZYN Flow** | Real-time adaptive traffic signal intelligence: demand estimation, advisory timing proposals, deterministic validation and fallback. | MVP for the hackathon. Working end-to-end against a simulated intersection on the development host. See [MVP_SCOPE.md](MVP_SCOPE.md). |
| **TAZYN Edge** | The edge runtime: the deterministic controller core, its platform front-ends, and the protocol adapters that connect it to the rest of the platform. | Portable C++ core and host front-end built and tested. QNX front-end, gateway and CLI written against QNX SDP 8.0 documentation but not yet compiled with `qcc` or run (a host-GCC syntax preflight against stub headers passes; that is not a QNX build). |
| **TAZYN Command** | Operator dashboard: live state, decisions, safety events, benchmarks, fault-injection controls for demonstrations. | Implemented as a local web app (`apps/command-center`). Simulation only. |
| **TAZYN Core** | City-level API and shared contracts (identifiers, provenance, versioned schemas) that all products use. | FastAPI service (`services/city-api`) and contracts (`packages/domain-contracts`). No authentication yet; binds to loopback. |

Future modules (Transit, Roads, Environment, Response, Utilities) are
described in [FUTURE_MODULES.md](FUTURE_MODULES.md). None are implemented.

## 4. Relationship to QNX

TAZYN is not a QNX product, and its brand does not depend on any single
technology. QNX is one technology used inside **TAZYN Edge**: the planned
deployment target for the controller is QNX SDP 8.0, because its real-time
scheduling, process isolation and native message passing suit a controller
that must run on time and stay separate from networked components. The same
controller core builds on general-purpose hosts for development and testing.

Using a real-time operating system does not make an application safe. Safety
has to come from the controller design, its verification, and the field
equipment around it. No QNX build or on-target result exists in this
repository yet.

## 5. What TAZYN will not do

- Let an AI model, LLM or cloud service directly switch signals or any other
  physical equipment.
- Present simulated or modeled results as field results.
- Connect its prototype to public signals. Any field use would require a
  certified hardware partner, the approval of the responsible road authority,
  and independent validation (see [STARTUP_ROADMAP.md](STARTUP_ROADMAP.md)).
