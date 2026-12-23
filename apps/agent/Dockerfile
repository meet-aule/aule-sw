# Build from the repository root: docker build -f apps/agent/Dockerfile .
FROM python:3.14-slim@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604 AS packages
COPY --from=ghcr.io/astral-sh/uv:0.13.6@sha256:af22a52f5eafef3d78e551599d405c02df61919d18028f0cea8eda93bc9986d0 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY apps/agent/pyproject.toml apps/agent/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

FROM python:3.14-slim@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604
RUN useradd --system --uid 10001 --home-dir /tmp aule
# The packages are 900 MB and change with uv.lock; the tutor's own code is 3 MB and changes with
# most commits. Each in its layer, so that a deploy downloads and stores only what changed.
COPY --from=packages /app/.venv /app/.venv
COPY contracts /app/contracts
COPY apps/agent/src /app/src
RUN python -m compileall -q /app/src
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONPATH=/app/src \
    AULE_CONTRACTS_DIR=/app/contracts \
    HOME=/tmp \
    PYTHONUNBUFFERED=1
USER aule
# The commit it is built from (RELEASING.md). Last, so a new one rebuilds no layer.
ARG AULE_COMMIT=unknown
ENV AULE_COMMIT=$AULE_COMMIT
CMD ["python", "-m", "aule_agent.worker", "start"]
