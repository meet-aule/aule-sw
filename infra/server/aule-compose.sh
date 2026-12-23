#!/bin/bash
# Runs docker compose for Aules tutor server with this servers settings.
export AULE_ENV_FILE=/etc/aule/aule.env
if [ -r /etc/aule/dispatch.env ]; then
  export AULE_DISPATCH_ENV_FILE=/etc/aule/dispatch.env
fi
# While it is there, the platform and its worker ask for the tutor on LiveKit in place of the slot
# that runs here (README.md, «The tutor on LiveKit»).
if [ -r /etc/aule/tutor-cloud.env ]; then
  export AULE_TUTOR_CLOUD_ENV_FILE=/etc/aule/tutor-cloud.env
fi
export AULE_DB_PORT=5434
export AULE_AGENT_MEMORY=6g
export AULE_UID=1001 AULE_GID=1001
# The key that sends pushes, on a server that keeps one (AULE_FCM_PROJECT in .env.example needs none).
if [ -r /etc/aule/firebase.json ]; then
  export AULE_FCM_KEY_FILE=/etc/aule/firebase.json
fi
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
# Each of CI's images runs at the digest aule-images.sh verified for the tag (README.md,
# «Verifying CI's images»): what CI attested for that commit, whatever the tag names later.
# Only that file sets them; a tag without all five pulls and starts nothing (below).
pinned=0
for app in ADMIN AGENT DEVICE_BRIDGE PLAYGROUND PLATFORM; do unset "AULE_IMAGE_DIGEST_$app"; done
if [[ ${AULE_IMAGE_TAG:-} =~ ^[0-9a-f]{12}$ ]] && [ -r "/var/lib/aule/images/$AULE_IMAGE_TAG.env" ]; then
  while IFS='=' read -r name digest; do
    if [[ $name =~ ^AULE_IMAGE_DIGEST_(ADMIN|AGENT|DEVICE_BRIDGE|PLAYGROUND|PLATFORM)$ ]] && [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]; then
      export "$name=$digest"
    fi
  done <"/var/lib/aule/images/$AULE_IMAGE_TAG.env"
  pinned=1
  for app in ADMIN AGENT DEVICE_BRIDGE PLAYGROUND PLATFORM; do
    name=AULE_IMAGE_DIGEST_$app
    [ -n "${!name:-}" ] || pinned=0
  done
fi
# The worker runs the platform's image: starting one of them alone leaves the
# other on old code. On 2 December 2026 the platform alone was deployed, and
# the worker sent alerts and mails from the day before's build for a day. So
# `up` and `create` name both, or neither (every service).
platform=0 worker=0 postgres=0 starting=0 upping=0 restarting=0 building=0 no_build=0 no_deps=0 slot=0 swapping=0
for arg in "$@"; do
  case "$arg" in
    up) starting=1 upping=1 ;;
    create) starting=1 ;;
    restart) restarting=1 ;;
    build | --build) building=1 ;;
    --no-build) no_build=1 ;;
    --no-deps) no_deps=1 ;;
    platform) platform=1 ;;
    worker) worker=1 ;;
    postgres) postgres=1 ;;
    agent | agent-b) slot=1 ;;
    agent-swap) swapping=1 ;;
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
# The platform and the worker depend on postgres, and `up` recreates what they depend on too when
# compose.yaml says something else for it. On 23 December 2026 deploying the two moved the
# database to another Debian that way, with sessions minutes away: its indexes on text kept the
# old system's order until they were rebuilt. The database changes only when it is named.
if [ "$upping" = 1 ] && [ "$platform" = 1 ] && [ "$postgres" = 0 ] && [ "$no_deps" = 0 ]; then
  echo "aule-compose: this would also recreate postgres if compose.yaml changed it: add --no-deps, or name postgres to change it on purpose (infra/server/README.md: Changing the database's image)" >&2
  exit 2
fi
# Nor is anything pulled or started by a tag alone: only at the digests verified for it.
if [ -n "$AULE_IMAGE_TAG" ] && [ "$pinned" = 0 ]; then
  for arg in "$@"; do
    case "$arg" in
      pull | up | create | run | agent-swap)
        echo "aule-compose: CI's images of $AULE_IMAGE_TAG are not verified here: /etc/aule/aule-images.sh <commit> first" >&2
        exit 2
        ;;
    esac
  done
fi
# The tutor runs in one of two slots, agent and agent-b (compose.yaml). Stopped, a slot takes
# no new session and lets those in progress end, which can take as long as a session: Docker
# waits for it. Recreating the slot that runs would leave no tutor for a new session all that
# time, or, for a slot from before it drained, end the sessions in progress. So `up`, `create`
# and `restart` name neither slot: `agent-swap` starts the other one first. (`up` of every
# service starts both slots at once, so a new session still finds one.)
if { [ "$starting" = 1 ] || [ "$restarting" = 1 ]; } && [ "$slot" = 1 ]; then
  echo "aule-compose: the tutor is deployed with agent-swap, which starts its other slot before this one stops: aule-compose.sh [-f ...] agent-swap" >&2
  exit 2
fi
cd /opt/aule-sw || exit 1
[ "$swapping" = 1 ] || exec docker compose -p aule-sw "$@"

# agent-swap: Compose's own options (-f ...) go before it, nothing after it.
options=()
for arg in "$@"; do
  [ "$arg" = agent-swap ] && break
  options+=("$arg")
done
if [ "${#options[@]}" != $(($# - 1)) ]; then
  echo "aule-compose: agent-swap takes no argument; Compose's own options (-f ...) go before it" >&2
  exit 2
fi
compose() { docker compose -p aule-sw "${options[@]}" "$@"; }
running() { [ "$(docker inspect -f '{{.State.Running}}' "aule-sw-$1-1" 2>/dev/null)" = true ]; }
# A slot as Compose would run it, but for its name, the port of its health check and its
# image's name, which differ between the two. Compared, never printed: it holds the values
# of the settings files.
slot_config() {
  local config
  config=$(compose config "$1") || return 1
  printf '%s\n' "$config" | sed -e "s/^  $1:\$/  agent:/" -e '/^ *AULE_HEALTH_PORT: /d' -e '/^ *image: /d'
}
# Stopping a slot takes as long as its last session: it runs on in a session of its own, its
# lines in the system log (journalctl -t aule-agent-swap), so that this command can end. Docker
# gives it as long as the slot just started has, from compose.yaml, which a slot started before
# it said so has not.
drain() {
  local grace
  grace=$(docker inspect -f '{{.Config.StopTimeout}}' "aule-sw-$new-1" 2>/dev/null)
  if ! [[ "$grace" =~ ^[1-9][0-9]*$ ]]; then
    echo "aule-compose: how long $new waits for its sessions could not be read, so $1 was not stopped: stop it with --timeout set to compose.yaml's stop_grace_period" >&2
    return 1
  fi
  setsid bash -c '"$@" 2>&1 | logger -t aule-agent-swap' aule-agent-swap \
    docker compose -p aule-sw "${options[@]}" stop --timeout "$grace" "$1" </dev/null >/dev/null 2>&1 &
  echo "aule-compose: $1 takes no new session and stops once its last one has ended, in $((grace / 60)) minutes at most"
}

for tool in setsid logger; do
  command -v "$tool" >/dev/null || { echo "aule-compose: agent-swap needs $tool" >&2; exit 1; }
done
if running agent && running agent-b; then
  echo "aule-compose: agent and agent-b both run: the one the last swap stopped is still draining its sessions and stops by itself (docker ps --filter name=aule-sw-agent). Swap once one of them has stopped" >&2
  exit 2
fi
if running agent; then
  old=agent new=agent-b
elif running agent-b; then
  old=agent-b new=agent
else
  old='' new=agent
fi
# A file given with -f that changes one slot and not the other would run the tutor otherwise
# than before: another LiveKit, other keys, no noise suppression.
if ! agent=$(slot_config agent) || ! agent_b=$(slot_config agent-b); then
  echo "aule-compose: Compose could not read the tutor's slots: nothing was changed" >&2
  exit 1
fi
if [ "$agent" != "$agent_b" ]; then
  echo "aule-compose: agent and agent-b would not run alike: give agent-b whatever each file given with -f gives agent (infra/server/README.md: Deploying the tutor). Nothing was changed" >&2
  exit 2
fi
# With CI's images nothing is built here, as above.
if [ -n "$AULE_IMAGE_TAG" ]; then
  compose pull "$new" || exit 1
else
  compose build "$new" || exit 1
fi
# Whether a child's session could start on it now: its settings, and both safety gates
# answering. In a container of its own, before LiveKit can send it a session.
if ! compose run --rm --no-deps "$new" python -m aule_agent.worker check; then
  echo "aule-compose: $new's check failed: nothing was changed${old:+; $old goes on serving}" >&2
  exit 1
fi
# Healthy is registered with LiveKit, which from then on sends it new sessions too.
if ! compose up -d --no-deps --no-build --wait --wait-timeout 180 "$new"; then
  echo "aule-compose: $new was not healthy in time (docker logs aule-sw-$new-1)${old:+; $old goes on serving}" >&2
  if running "$new"; then drain "$new"; fi
  exit 1
fi
echo "aule-compose: $new takes new sessions"
code=0
[ -z "$old" ] || drain "$old" || code=1
# While the platform asks for the tutor on LiveKit, that one gets the commit and the settings of
# the slot just started, which is its way back.
if [ -n "${AULE_TUTOR_CLOUD_ENV_FILE:-}" ]; then
  /etc/aule/aule-tutor-cloud.sh deploy || code=1
fi
exit "$code"
