FROM ghcr.io/actions/actions-runner:2.339.1@sha256:c42d2486c3e48af611257202bf1616cceaa916d5b56d5a1c84a5a138d206e84f

USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential cmake pkg-config libssl-dev libcjson-dev libmbedtls-dev python3 python3-venv python-is-python3 zstd \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/hostedtoolcache \
    && chown runner:runner /opt/hostedtoolcache

ENV RUNNER_TOOL_CACHE=/opt/hostedtoolcache
COPY --chmod=755 entrypoint.sh /usr/local/bin/aule-runner
USER runner
WORKDIR /home/runner
ENTRYPOINT ["/usr/local/bin/aule-runner"]
