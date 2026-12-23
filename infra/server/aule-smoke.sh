#!/bin/bash
# What to run right after a deploy: every service up and answering, the worker
# on the platform's image, and a name read as a child's name is, by both
# readers, through the platform's own code (`aule-platform check-names`).
#
# It only reads. It starts nothing, changes nothing, makes no profile and mails
# nobody: aule-watch.sh goes on watching afterwards. It holds no secret and
# prints none, nor the names it is given. As aule-admin, on the server, with
# the HTTPS origin of the LiveKit project the platform uses:
#
#   AULE_LIVEKIT_PROBE_URL=https://<project>/ \
#     bash /opt/aule-sw/infra/server/aule-smoke.sh [a name that must be refused]
#
# A service that has just started gets a minute to answer (AULE_SMOKE_WAIT, in
# seconds). One line for each check; the exit code is 0 only when none failed.
set -u

KEPT=${AULE_SMOKE_NAME:-Mati}
REFUSED=${1:-}
ETC=${AULE_SMOKE_ETC:-/etc/aule}
failed=0
deadline=$((SECONDS + ${AULE_SMOKE_WAIT:-60}))

# check <what> <command...>: runs the command until it succeeds or the time is
# up, and says what it printed.
check() {
  local what=$1 detail
  shift
  until detail=$("$@" 2>&1); do
    if [ "$SECONDS" -ge "$deadline" ]; then
      printf 'FAIL  %s%s\n' "$what" "${detail:+: $detail}"
      failed=1
      return
    fi
    sleep 3
  done
  printf 'ok    %s%s\n' "$what" "${detail:+: $detail}"
}

running() {
  [ "$(docker inspect -f '{{.State.Running}} {{.State.Restarting}}' "$1" 2>/dev/null)" = 'true false' ] && return
  echo "not running"
  return 1
}

healthy() {
  local status
  status=$(docker inspect -f '{{.State.Health.Status}}' "$1" 2>/dev/null)
  [ "$status" = healthy ] && return
  echo "${status:-no answer from its health check}"
  return 1
}

# An HTTP 2xx or 3xx, as aule-watch.sh counts an answer.
answers() {
  local code
  code=$(curl -sS -o /dev/null --max-time 10 --connect-timeout 5 -w '%{http_code}' "$1" 2>/dev/null)
  case "$code" in
    2?? | 3??) return ;;
    '' | 000) echo "no answer" ;;
    *) echo "HTTP $code" ;;
  esac
  return 1
}

# The platform's own answer: up, with its model, LiveKit and embeddings, and
# the commit it was built from.
platform() {
  local body part
  body=$(curl -sS --max-time 10 --connect-timeout 5 http://127.0.0.1:8091/healthz 2>/dev/null) || {
    echo "no answer"
    return 1
  }
  for part in ok supervisor livekit embeddings; do
    case "$body" in
      *"\"$part\":true"*) ;;
      *)
        echo "$part is not true"
        return 1
        ;;
    esac
  done
  echo "commit $(printf '%s' "$body" | grep -o '"commit":"[0-9a-f]\{7,40\}"' | cut -d'"' -f4)"
}

# The worker runs the platform's image: deployed alone, one of them keeps the
# build before.
same_image() {
  local worker platform
  worker=$(docker inspect -f '{{.Image}}' aule-sw-worker-1 2>/dev/null)
  platform=$(docker inspect -f '{{.Image}}' aule-sw-platform-1 2>/dev/null)
  # Two images that could not be read are not the same image.
  if [ -z "$worker" ] || [ -z "$platform" ]; then
    echo "their images could not be read"
    return 1
  fi
  [ "$worker" = "$platform" ] && return
  echo "the worker runs another image than the platform"
  return 1
}

# The tutor runs in one of two slots, agent and agent-b, and in both while the one a deploy
# left drains its sessions (README.md: Deploying the tutor). Its health check passes once
# LiveKit has registered it: one slot at least must pass, and none that runs may fail. A
# slot without a check is one started before compose.yaml gave it one.
tutor() {
  local slot status serving=()
  for slot in agent agent-b; do
    running "aule-sw-$slot-1" >/dev/null || continue
    status=$(docker inspect -f '{{.State.Health.Status}}' "aule-sw-$slot-1" 2>/dev/null)
    case "$status" in
      healthy) serving+=("$slot") ;;
      unhealthy)
        echo "$slot is unhealthy"
        return 1
        ;;
    esac
  done
  if [ "${#serving[@]}" = 0 ]; then
    echo "no slot is running and healthy"
    return 1
  fi
  echo "${serving[*]}"
}

# The readers of a child's name, asked in the platform's container with its own
# settings. Its lines say which readers there are and what each name was read
# as; other lines, which could be a log, are left out.
names() {
  local out code said
  out=$(docker exec aule-sw-platform-1 aule-platform check-names "$KEPT" ${REFUSED:+"$REFUSED"} 2>&1)
  code=$?
  said=$(printf '%s\n' "$out" | grep -E '^(readers|the name to (keep|refuse)): ' | paste -sd ';' - | sed 's/;/; /g')
  [ -n "$said" ] || said="nothing was read in the platform's container"
  echo "$said"
  return "$code"
}

check "platform (API, its model, LiveKit, embeddings)" platform
check "worker" running aule-sw-worker-1
check "worker on the platform's image" same_image
check "session page" answers http://127.0.0.1:8090/session/healthz
check "team console" answers http://127.0.0.1:8092/healthz
check "tutor (voice agent)" tutor
# The one the platform asks for once its file is there (README.md: The tutor on LiveKit): up, with
# its way to the platform open, and at the commit of the slot that runs here.
if [ -e "$ETC/tutor-cloud.env" ]; then
  check "tutor on LiveKit" "$ETC/aule-tutor-cloud.sh" status --same
fi
# No default: an address the platform does not use would pass or fail for nothing.
if [ -n "${AULE_LIVEKIT_PROBE_URL:-}" ]; then
  check "LiveKit" answers "$AULE_LIVEKIT_PROBE_URL"
else
  echo "FAIL  LiveKit: AULE_LIVEKIT_PROBE_URL is not set: give it the HTTPS origin of the LiveKit project the platform uses"
  failed=1
fi
check "device bridge" healthy aule-sw-device-bridge-1
check "database" healthy aule-sw-postgres-1
check "public session page" answers https://playground.meetaule.com/session/
check "a child's name, read by the platform" names
if [ -z "$REFUSED" ]; then
  echo "note  no name that must be refused was given: only the one to keep was read"
fi
exit "$failed"
