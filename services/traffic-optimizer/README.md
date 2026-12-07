# traffic-optimizer — advisory signal-timing strategies

`fixed-time` (baseline, proposes nothing) and `queue-weighted` (explainable demand-to-discharge rule). Strategies
return a `Proposal` or `Withheld`; they **never** actuate signals — the controller validates every proposal.
Data-quality gate: unknown, stale or low-confidence observations ⇒ `Withheld`. Extension point: `Strategy.propose()`.
