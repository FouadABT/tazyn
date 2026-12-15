# syntax=docker/dockerfile:1
# TAZYN host-side services. Build from the repository root:
#   docker build -f infrastructure/docker/Dockerfile --target api -t tazyn-api .
# The controller stage builds AND tests the portable controller with Linux GCC.
# This is a Linux host build — NOT a QNX build.

FROM ubuntu:24.04 AS controller
RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ cmake ninja-build \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY edge/qnx-controller edge/qnx-controller
COPY packages/event-schemas packages/event-schemas
RUN cmake -S edge/qnx-controller -B build/host -G Ninja -DCMAKE_BUILD_TYPE=Release \
 && cmake --build build/host \
 && ctest --test-dir build/host --output-on-failure

FROM python:3.12-slim AS api
RUN pip install --no-cache-dir "uv>=0.9" \
 && useradd --create-home --uid 10001 tazyn
WORKDIR /app
COPY pyproject.toml uv.lock .python-version ./
COPY packages packages
COPY edge/protocol-adapters edge/protocol-adapters
COPY edge/tabletop-esp32 edge/tabletop-esp32
COPY edge/qnx-controller/config edge/qnx-controller/config
COPY services services
COPY simulations simulations
COPY apps/command-center/public/taza/terrain.bin apps/command-center/public/taza/terrain.json apps/command-center/public/taza/
RUN uv sync --all-packages --frozen --no-dev \
 && install -d -o tazyn -g tazyn -m 750 /app/artifacts
# The SUMO wheel links these libraries even for the headless CLI tools.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libatomic1 libexpat1 libgl1 libx11-6 libxext6 libxrender1 \
 && rm -rf /var/lib/apt/lists/*
# Ship only the reviewed recording used by the read-only replay endpoint.
COPY docs/qnx/evidence/2026-12-11_qnx-e11/E11c_ambulance_samples.jsonl docs/qnx/evidence/2026-12-11_qnx-e11/
COPY --from=controller /src/build/host/tazyn-controller-host /usr/local/bin/tazyn-controller-host
ENV TAZYN_REPO_ROOT=/app \
    TAZYN_CONTROLLER_BIN=/usr/local/bin/tazyn-controller-host \
    PATH="/app/.venv/bin:${PATH}"
USER tazyn
RUN test -w /app/artifacts \
 && sumo --version && netconvert --version && duarouter --version \
 && python -c "from tazyn_api.replay import replay_data; replay_data()"
EXPOSE 8000
# Binds 0.0.0.0 INSIDE the container only; compose publishes it on 127.0.0.1.
CMD ["python", "-m", "tazyn_api", "--host", "0.0.0.0", "--port", "8000"]

FROM node:22-slim AS dashboard-build
WORKDIR /web
COPY apps/command-center/package.json apps/command-center/package-lock.json ./
RUN npm ci
COPY apps/command-center ./
RUN npm run build

FROM nginx:1.27-alpine AS dashboard
COPY infrastructure/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=dashboard-build /web/dist /usr/share/nginx/html
EXPOSE 80
