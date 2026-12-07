# city-api — TAZYN Core API (modular monolith)

FastAPI app serving TAZYN Command: scenario list, live simulation session, fault injection, benchmarks and the
`/ws/telemetry` stream. Binds **127.0.0.1:8000** by default. **No authentication** (threat T-03) — local use only.

```bash
uv run python -m tazyn_api                       # host controller (portable build, NOT QNX)
TAZYN_QNX_GATEWAY=<qnx-ip>:7300 uv run python -m tazyn_api   # live session via tazyn-gateway (lab network only; unverified on real QNX)
```

Endpoints: `GET /api/health`, `GET /api/meta`, `GET /api/scenarios`, `POST /api/session/{start,stop,speed,inject}`,
`GET /api/session/state`, `POST /api/benchmarks/run`, `GET /api/benchmarks/latest`, `WS /ws/telemetry`. OpenAPI at `/docs`.
