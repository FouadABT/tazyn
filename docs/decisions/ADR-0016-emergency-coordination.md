# ADR-0016 · Approve one simulated detour at a time

- **Status** Proposed
- **Date** 2026-12-13

## Context

An emergency trip can move after a traffic operator has reviewed a route. The city API queues actions while a single worker owns SUMO. Network observations, the operator's decision and the result of a simulator command can therefore refer to different moments.

## Decision

Keep proposals on the simulation thread. Each proposal identifies one run, ambulance, route version, path, turn, closure revision and expiry. The API authenticates a Taza operator, checks city limits and reserves the decision until the next worker response. The worker rechecks the operator's authorization and current conditions before asking SUMO to change the route. A matching readback confirms application. Preserve the decision and any failed confirmation in the run history.

Each intersection's controller continues to own priority decisions. A same-direction request can wait while another vehicle holds that request identity. A different direction is presented to the controller for its actual verdict. A separate cancellation acknowledgement prevents an attempted clear from being reported as confirmed.

## Consequences

All staff screens can follow the same run even if a browser drops frames. The worker tolerates stale proposals without transferring authorization to a replacement path. An operator may have to review another proposal after a closure changes elsewhere. Run history and duplicate suppression last for the current process and run. Service restart requires fresh evidence and fresh authorization. Local operator tokens give a limited demonstration of identity and permission checks. Durable audit storage and organization-wide authentication need separate design.

## Alternatives considered

Sending a complete new path from the dashboard would require an additional trust and validation boundary. Letting SUMO automatically reroute emergency vehicles would bypass human approval. Blocking the simulator until an operator responds could break realtime pacing. The chosen approach holds only affected simulated vehicles and keeps stepping.

See [emergency coordination](../architecture/EMERGENCY.md) and [the smart-signal bridge](ADR-0012-city-smart-signal-bridge.md).
