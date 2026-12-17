FROM ghcr.io/actions/actions-runner:2.339.0@sha256:10b27a808cadac719f97ba54e0aad3f97de2809fae33a9d7c0e7173147952359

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
