#!/bin/bash
# Runs docker compose for Aules tutor server with this servers settings.
export AULE_ENV_FILE=/etc/aule/aule.env
if [ -r /etc/aule/dispatch.env ]; then
  export AULE_DISPATCH_ENV_FILE=/etc/aule/dispatch.env
fi
export AULE_DB_PORT=5434
export AULE_AGENT_MEMORY=6g
export AULE_UID=1001 AULE_GID=1001
export AULE_FCM_KEY_FILE=/etc/aule/firebase.json
# Resolve the selected content revision before Compose compares the mount.
# A new revision then recreates the API and worker on a content-only release.
content_package="${AULE_CONTENT_PACKAGE:-/opt/aule-content/current}"
AULE_CONTENT_PACKAGE="$(realpath -e -- "$content_package" 2>/dev/null || printf '%s\n' "$content_package")"
export AULE_CONTENT_PACKAGE
if [ -r /etc/aule/billing.env ]; then
  export AULE_BILLING_ENV_FILE=/etc/aule/billing.env
fi
# The team console is reached through its Cloudflare Worker, like the playground. It listens on
# every interface only once its own env file is there: that file holds ADMIN_EDGE_SECRET, the
# secret the Worker adds, which the console then requires on every request but the health probe
# from this machine. Until then it stays on loopback. aule-origin-guard.sh keeps its port to
# Cloudflare's addresses.
if [ -r /etc/aule/admin.env ]; then
  export AULE_ADMIN_ENV_FILE=/etc/aule/admin.env AULE_ADMIN_HOST=0.0.0.0
fi
# The device bridge reads only its own env file: the devices' Worker's secret
# (AULE_DEVICE_EDGE_SECRET), the same value as in aule.env. Never aule.env, which holds the LiveKit
# key the bridge refuses to start with. Until the file is there the bridge asks devices for no secret.
if [ -r /etc/aule/device-bridge.env ]; then
  export AULE_DEVICE_BRIDGE_ENV_FILE=/etc/aule/device-bridge.env
fi
# The commit the images are built from, which they report (RELEASING.md). The
# checkout can belong to another user than the one running this, and git then
# refuses to read it unless it is named safe; a setting given here counts.
AULE_COMMIT="${AULE_COMMIT:-$(git -c safe.directory=/opt/aule-sw -C /opt/aule-sw rev-parse --short=12 HEAD 2>/dev/null || echo unknown)}"
export AULE_COMMIT
# The images CI publishes from main (README.md, «Deploying from CI's images»). Once
# /etc/aule/images.env is there, every command runs those of the checkout's commit, tagged
# with its first 12 characters, so that a later `up` of any service keeps to CI's images; a
# command given AULE_IMAGE_TAG runs that tag's. The file may name their registry
# (AULE_IMAGE_REGISTRY=), ghcr.io/meet-aule when it does not. Without the file or the
# setting, every image is built here, as before.
if [ -r /etc/aule/images.env ]; then
  AULE_IMAGE_TAG="${AULE_IMAGE_TAG:-${AULE_COMMIT:0:12}}"
  AULE_IMAGE_REGISTRY="${AULE_IMAGE_REGISTRY:-$(sed -n 's/^AULE_IMAGE_REGISTRY=//p' /etc/aule/images.env | tail -n 1)}"
fi
export AULE_IMAGE_TAG AULE_IMAGE_REGISTRY
# The worker runs the platform's image: starting one of them alone leaves the
# other on old code. On 2 December 2026 the platform alone was deployed, and
# the worker sent alerts and mails from the day before's build for a day. So
# `up` and `create` name both, or neither (every service).
platform=0 worker=0 starting=0 building=0 no_build=0
for arg in "$@"; do
  case "$arg" in
    up | create) starting=1 ;;
    build | --build) building=1 ;;
    --no-build) no_build=1 ;;
    platform) platform=1 ;;
    worker) worker=1 ;;
  esac
done
if [ "$starting" = 1 ] && [ "$platform" != "$worker" ]; then
  echo "aule-compose: the platform and its worker share one image; start them together: ... platform worker" >&2
  exit 2
fi
# With CI's images nothing is built here: the checkout's code would run under the registry's
# name, and Compose builds an image it cannot pull unless it is told not to build.
if [ -n "$AULE_IMAGE_TAG" ] && { [ "$building" = 1 ] || { [ "$starting" = 1 ] && [ "$no_build" = 0 ]; }; }; then
  echo "aule-compose: running CI's images ($AULE_IMAGE_TAG): pull, then up -d --no-build; to build here, without AULE_IMAGE_TAG or /etc/aule/images.env" >&2
  exit 2
fi
cd /opt/aule-sw && exec docker compose -p aule-sw "$@"
