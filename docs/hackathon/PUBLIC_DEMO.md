# TAZYN Flow public demo

[City map](https://tazyn.uccen.com/#city) · [QNX replay](https://tazyn.uccen.com/#qnx) · [Road lab](https://tazyn.uccen.com/#roads)

The visitor entry is independent of the lab dashboard. See [ADR-0023](../decisions/ADR-0023-public-replay.md). Visitors may have to press Play if their device requests reduced motion.

```mermaid
flowchart LR
    subgraph Local["Local build only"]
        H[SUMO and five host controllers] --> D[Projected traffic snapshots]
        Q[Reviewed QNX 8.0 E11c trace] --> R[Emergency replay]
        G[Taza geometry and road studies] --> S[Static build]
        D --> S
        R --> S
        M[Edited tabletop clip] --> S
    end
    S --> N[Dedicated read-only Nginx site]
    N --> C[Cloudflare HTTPS]
    C --> B[Browser playback and route comparison]
```

## Content and limitations

* **City map** plays a loop of 110 host-simulation frames at one-second intervals. The map interpolates movement, shows parking estimates and supports five intersections. A flat or 2.5D view is available for devices without 3D support. The parked and incoming counts are modeled.
* **QNX replay** uses [E11c](../qnx/evidence/2026-12-11_qnx-e11/E11c_ambulance_summary.txt), a separate virtualized QNX 8.0 recording. It shows the accepted and cleared reservation at RN29. The AI explanation summarizes earlier local Qwen3-4B analysis. No inference service is reachable from the site.
* **Road lab** runs the existing hypothetical link study in the browser. The default example compares the total time of 46 modeled trips. A visitor can adjust speed, merge gap and the share of eligible trips switching routes.
* **Hardware demo** uses the edited, silent 120.7-second paired recording with on-screen captions. It includes only the simulated city and tabletop setup. A failed status check caused the early reopening in take C. The controller and ESP32 are never contacted from the browser. See [tabletop evidence](../qnx/evidence/2026-12-15_tabletop/README.md).

## Build on the development host

Use the local workspace dependencies, SUMO and a built host controller. The exporter starts a temporary loopback TraCI session and projected data goes under `artifacts/public-demo/data`. The video input is a local filming artifact, deliberately excluded from source control.

```powershell
python tools/tazyn.py build
uv run python tools/export_public_demo.py
Copy-Item -LiteralPath artifacts/implementation-qnx/demo-20261215/TAZYN-Flow-QNX-ESP32.mp4 -Destination artifacts/public-demo/tabletop.mp4
npm --prefix apps/command-center run build:demo
```

The deployable root is **only** `artifacts/public-demo/site`. The build uses [an explicit asset list](../../apps/command-center/public-demo.mjs). Review the projected recordings and approved clip before uploading. Keep raw recordings, test logs, source, credentials, API and gateway files outside the release.

## Hosting

The [site configuration](../../infrastructure/nginx/tazyn.uccen.com.conf) expects the existing server's Cloudflare source mapping and its dedicated certificate. The HTTP webroot for renewal is `/var/lib/tazyn-acme`. The host already runs a Certbot timer. Nginx serves files only from `/var/www/tazyn-flow/current`, a link into the versioned releases directory. There is no new listening port, backend, service container or reverse proxy to the lab.

For an update, stage a new versioned directory, verify its checksum and point only the TAZYN link at that release with an atomic rename. Retain the previous release for rollback. Revert by atomically restoring its link. A static-only update needs no Nginx reload. The initial release has no previous public demo. To withdraw it, replace only this site's HTTPS content location with a maintenance response, retain the HTTP challenge and validate with `nginx -t` before a graceful reload.

## Checks on 15 December 2026

Windows 11 x64, Clang 22.1.8, Python 3.12.6 and Node 22.21.0. Logs are local under `artifacts/public-demo/`.

| Check | Result | Local log |
|---|---|---|
| `python tools/tazyn.py lint` | Passed on host after sandbox cache failure, including 28 current schemas | `lint-host.log` |
| `python tools/tazyn.py test` with `VITEST_MAX_WORKERS=2` | 4 host CTest groups, 516 Python tests with six warnings and 229 Vitest tests passed. New QNX target run blocked in the Windows wrapper. | `test.log` |
| `npm --prefix apps/command-center run build:demo` | Passed with a bundle-size warning for the lazy 3D renderer | `build.log` |
| Public HTTPS and hashes | HTML, app JS, network, traffic, QNX replay and terrain matched the local release. Video byte-range probe returned 206. API and WebSocket paths gave 404, POST gave 405. | `public-check.log` |

Browser checks on the deployed site covered 3D and flat switching, following the simulated ambulance, the ESP32 clip, QNX priority details, the recorded analysis and changing the road speed from 30 to 40 km/h. These checks concern a web demonstration, with no claim of safety certification or live field operation.
