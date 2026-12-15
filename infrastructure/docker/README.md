# Local host simulation

From the repository root, build the host controller, API and dashboard and start
them on loopback.

```bash
docker compose -f infrastructure/docker/compose.yaml up --build
```

Open <http://127.0.0.1:5310> and check <http://127.0.0.1:8000/api/health>.
The Docker build runs the controller tests on Linux. The API runs as the
unprivileged `tazyn` user and writes generated simulation files under
`/app/artifacts`. The default Compose configuration has no persistent volume.

To check packaging without exposing a port, build the API alone. The build
checks the artifact directory, invokes the headless SUMO, netconvert and duarouter
programs and loads the historical [E11c recording](../../docs/qnx/evidence/2026-12-11_qnx-e11/E11c_ambulance_summary.txt).

```bash
docker build -f infrastructure/docker/Dockerfile --target api -t tazyn-api:local .
docker run --rm --network none tazyn-api:local python -c 'from tazyn_api.app import app; from tazyn_api.replay import replay_data; print(app.title, len(replay_data()["samples"]))'
```

The recording is a read-only replay. For a live QNX session, follow the
[QEMU lab instructions](../../docs/qnx/QNX_QEMU.md#9-the-taza-city-on-the-qnx-target)
on a host that can reach the isolated guest.
