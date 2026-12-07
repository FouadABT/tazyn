# Security Policy

## Scope and status

TAZYN is a **research prototype**. It controls **simulated** traffic signals only and must never be
connected to public traffic-signal equipment. It is not certified for any safety or security standard.

Known, documented gaps (see [docs/safety/THREAT_MODEL.md](docs/safety/THREAT_MODEL.md)):

- **T-01** — `tazyn-gateway` (QNX) has no authentication or encryption. Use it only on an isolated lab network.
- **T-03** — the city API has no authentication. It binds to `127.0.0.1` by default; do not expose it.

## Reporting a vulnerability

Please report suspected vulnerabilities **privately** using GitHub's
"Report a vulnerability" (private security advisory) on this repository once it is public.
Do not open a public issue for security problems. Include affected component, version/commit,
reproduction steps and impact. We aim to acknowledge reports within 5 working days.

Safety concerns (e.g. a way to make the controller show conflicting greens) are treated as
security-critical — report them the same way.

## Secrets

- No secrets are required to build or run the MVP. `.env` files are git-ignored; only `.env.example` is tracked.
- Never commit QNX license files, SDK files or target images (enforced by `.gitignore` and the Claude Code hooks).
- CI runs secret scanning (gitleaks) on every push and pull request.
