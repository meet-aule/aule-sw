#!/bin/bash
# The tutor on LiveKit Cloud's agent hosting (README.md, «The tutor on LiveKit»). While
# /etc/aule/tutor-cloud.env is there the platform asks for it, and the slot that runs here is the
# way back. LiveKit gets that slot's commit and settings, so that the two are one tutor:
#
#   aule-tutor-cloud.sh deploy   that commit and those settings, as a new version there
#   aule-tutor-cloud.sh status   exits 0 when it runs there, with its way to the platform open
#   aule-tutor-cloud.sh status --same   and it is at the commit of the slot that runs here
#
# As aule-admin, on the server. No setting's value is printed or given as an argument.
set -euo pipefail
# LiveKit's CLI looks for a file of its own where it is run, and fails in a folder that aule-admin
# may not read, such as the home of whoever came in by SSH.
cd /

FILE=/etc/aule/tutor-cloud.env
# Out of use it is the same file under another name, and it is still deployed and asked for.
note=''
[ -r "$FILE" ] || FILE=$FILE.off note=" (out of use: the server's tutor takes the sessions)"
LK=${AULE_LK:-/usr/local/bin/lk}
REPO=/opt/aule-sw
# The edge's Worker for a tutor that is not on the platform's machine (infra/edge/src/agent.ts).
PLATFORM=https://agent.meetaule.com
# What the tutor there gets of the slot's settings, besides its own (settings, below). Any other
# stays here: a provider's key leaves the server only by being named in this list or, AssemblyAI's,
# in settings. test_tutor_cloud.py holds both to what the agent reads.
SHARED=(
  ANTHROPIC_API_KEY TYPESAFE_API_KEY
  AULE_ASSEMBLYAI_VOICE_ES AULE_BREAK_MINUTES AULE_EARLY_REPLY AULE_JEV_FIRST_READING
  AULE_JEV_IMAGES AULE_JEV_INTENT AULE_LANGUAGE AULE_LLM_MODEL AULE_MODERATION
  AULE_NOTES_AFTER_HISTORY AULE_PROGRESSIVE_BOARD AULE_PUSH_TO_TALK AULE_SESSION_MAX_MINUTES
  AULE_STT AULE_TTS AULE_TTS_VOICE AULE_VOICE_AHEAD
)

fail() {
  echo "aule-tutor-cloud: $*" >&2
  exit 1
}
own() { sed -n "s/^$1=//p" "$FILE" | tail -n 1; }
# of <container> <name>: a setting as that container has it.
of() { docker exec "$1" printenv "$2" </dev/null; }

# The slot that takes sessions here: the last one started, while the one before it drains.
slot() {
  local name started newest='' latest=''
  for name in aule-sw-agent-1 aule-sw-agent-b-1; do
    started=$(docker inspect -f '{{if .State.Running}}{{.State.StartedAt}}{{end}}' "$name" 2>/dev/null) || continue
    if [[ $started > $latest ]]; then latest=$started newest=$name; fi
  done
  [ -n "$newest" ] || fail "no slot of the tutor runs here (docker ps --filter name=aule-sw-agent)"
  echo "$newest"
}

# LiveKit's CLI, with the key the platform makes its rooms with, in its environment alone.
lk() {
  local command=$1
  shift
  LIVEKIT_LEGACY_AUTH=1 LK_NO_SKILLS_PROMPT=1 LIVEKIT_URL=$(of aule-sw-platform-1 LIVEKIT_URL) \
    LIVEKIT_API_KEY=$(of aule-sw-platform-1 LIVEKIT_API_KEY) \
    LIVEKIT_API_SECRET=$(of aule-sw-platform-1 LIVEKIT_API_SECRET) \
    "$LK" agent "$command" --id "$ID" "$@"
}

# NAME='value' lines, only ever into LiveKit's CLI: what the slot has of SHARED, then its own.
# The slot's copy of the agent reads them first, as the one there will: a setting it refuses, or
# a safety gate left without its key, stops here.
settings() {
  AULE_PLATFORM_KEY=$(own AULE_PLATFORM_KEY) AULE_DISPATCH_KEY=$(own AULE_DISPATCH_KEY) \
    docker exec -i -e AULE_PLATFORM_KEY -e AULE_DISPATCH_KEY "$1" python - "$PLATFORM" "${SHARED[@]}" <<'P'
import os, sys
from aule_agent.config import LIVEKIT_KEYS, ConfigError, Settings

platform, *shared = sys.argv[1:]
given = {name: os.environ[name] for name in shared if os.environ.get(name)}
# The slot's order for the speech, read as the agent reads it. With "livekit" Aule's own AssemblyAI
# account goes first and LiveKit Inference is its backup, so the account's key goes too. With any
# other the speech goes through LiveKit Inference and the key stays here: a word takes its place,
# since the agent asks that the setting be there.
order, key = "direct", "stays-on-the-server"
if os.environ.get("AULE_SPEECH_BACKUP", "").strip().lower() == "livekit":
    order, key = "livekit", os.environ.get("ASSEMBLYAI_API_KEY", "").strip()
    if not key:
        sys.exit("aule-tutor-cloud: the slot's AULE_SPEECH_BACKUP needs ASSEMBLYAI_API_KEY, and the slot does not have it")
given |= {
    "AULE_PLATFORM_URL": platform,
    "AULE_PLATFORM_KEY": os.environ["AULE_PLATFORM_KEY"],
    "AULE_DISPATCH_KEY": os.environ["AULE_DISPATCH_KEY"],
    "AULE_SPEECH_BACKUP": order,
    "ASSEMBLYAI_API_KEY": key,
    # Krisp also takes out the voices behind the student, where each session has the processor
    # for it.
    "AULE_KRISP_NOISE_CANCELLATION": "voices",
    # Processes ready for the next sessions, several of which can start at once.
    "AULE_IDLE_PROCESSES": "4",
}
if quoted := [name for name, value in given.items() if any(mark in value for mark in "'\n\r")]:
    sys.exit("aule-tutor-cloud: a quote or a line break in " + ", ".join(quoted))
try:
    read = Settings.from_env(given | {name: os.environ.get(name, "") for name in LIVEKIT_KEYS})
except ConfigError as error:
    sys.exit(f"aule-tutor-cloud: the agent refuses its settings: {error}")
if not read.gates_complete:
    sys.exit(f"aule-tutor-cloud: a safety gate would have no key there: {read.moderation_key_name} is not shared")
for name, value in given.items():
    print(f"{name}='{value}'")
P
}

# The commit that runs there, or what is wrong.
running() {
  local places versions
  if ! places=$(lk status --json 2>/dev/null) || ! versions=$(lk versions --json 2>/dev/null); then
    echo "LiveKit does not say how it is"
    return 1
  fi
  PLACES=$places VERSIONS=$versions python3 - <<'P'
import json, os, sys
agents = json.loads(os.environ["PLACES"]).get("agents", [])
places = [place for agent in agents for place in agent.get("agentDeployments", [])]
down = [str(place.get("status")) for place in places if place.get("status") != "Running" or not place.get("replicas")]
if down or not places:
    print("LiveKit says: " + (", ".join(down) or "deployed nowhere"))
    sys.exit(1)
versions = json.loads(os.environ["VERSIONS"]).get("versions", [])
current = next((version for version in versions if version.get("current")), {})
print(current.get("attributes", {}).get("commit", "unknown"))
P
}

# Its way to the platform, as it goes: the Worker's key, then the platform's own refusal of a
# request that names no session. The key goes in a line of configuration, not as an argument.
reaches() {
  local answer
  answer=$(printf 'header = "X-Aule-Agent-Key: %s"\n' "$(own AULE_PLATFORM_KEY)" |
    curl -sS --max-time 10 --config - "$PLATFORM/v1/agent/session" 2>/dev/null) || true
  [[ $answer == *'"missing or wrong credentials"'* ]] && return
  echo "it does not reach the platform through $PLATFORM"
  return 1
}

# In use, the platform and its worker ask for it by its name and seal its sessions with its key.
# They read the file when they start.
asked() {
  local service name
  for service in platform worker; do
    for name in AULE_AGENT_NAME AULE_DISPATCH_KEY; do
      [ "$(of "aule-sw-$service-1" "$name" || true)" = "$(own "$name")" ] && continue
      echo "the $service has another $name than $FILE: start the platform and its worker again"
      return 1
    done
  done
}

status() {
  local commit slots
  commit=$(running) || {
    echo "$commit"
    return 1
  }
  reaches || return 1
  [ -n "$note" ] || asked || return 1
  if [ "${1:-}" = --same ]; then
    slots=$(of "$(slot)" AULE_COMMIT) || return 1
    if [ "$commit" != "$slots" ]; then
      echo "it runs commit $commit and the slot here $slots: aule-tutor-cloud.sh deploy"
      return 1
    fi
  fi
  echo "commit $commit$note"
}

deploy() {
  local slot commit name key given there extra deadline said
  slot=$(slot)
  name=$(own AULE_AGENT_NAME)
  [[ $name =~ ^[a-z][a-z0-9-]+$ ]] || fail "$FILE names no agent (AULE_AGENT_NAME)"
  # Both tutors under one name would share the sessions, each sealed for one of the two.
  [ "$name" != "$(of "$slot" AULE_AGENT_NAME || echo aule-tutor)" ] || fail "$FILE gives it the name of the server's tutor"
  for key in AULE_DISPATCH_KEY AULE_PLATFORM_KEY; do
    [[ $(own "$key") =~ ^[0-9a-f]{64}$ ]] || fail "$FILE has no $key of 64 hex characters"
  done
  commit=$(of "$slot" AULE_COMMIT) || true
  [[ $commit =~ ^[0-9a-f]{12}$ ]] || fail "the slot does not say its commit"
  given=$(settings "$slot") || exit 1
  WORK=$(mktemp -d)
  trap 'rm -rf "$WORK"' EXIT
  # LiveKit builds it (it takes a ready image from its Enterprise projects alone), with the
  # Dockerfile and the lock file CI builds the slot's image with. Its CLI looks for the lock file
  # at the top.
  git -c safe.directory="$REPO" -C "$REPO" archive "$commit" contracts apps/agent/Dockerfile apps/agent/src \
    apps/agent/pyproject.toml apps/agent/uv.lock | tar x -C "$WORK"
  cp "$WORK/apps/agent/pyproject.toml" "$WORK/apps/agent/uv.lock" "$WORK/"
  # The maps are all the tutor reads of the content package (aule_agent/visuals.py). Its name is
  # in the image: without one the worker would take the name of the server's tutor.
  docker exec "$slot" sh -c 'cat "$AULE_CONTENT_DIR/maps/maps.json"' </dev/null >"$WORK/maps.json"
  {
    cat "$WORK/apps/agent/Dockerfile"
    # The folders COPY makes take the file's mode: with 644 nobody but root could open them, and
    # the tutor told the students it had no map. The build reads them as the tutor's own user, so
    # LiveKit takes no version without them.
    echo 'COPY --chmod=755 maps.json /app/content/maps/maps.json'
    echo "RUN AULE_CONTENT_DIR=/app/content python -c 'from aule_agent import visuals; assert visuals.maps()'"
    echo "ENV AULE_COMMIT=$commit AULE_AGENT_NAME=$name AULE_CONTENT_DIR=/app/content AULE_HEALTH_HOST=0.0.0.0"
  } >"$WORK/Dockerfile"
  if ! printf '%s\n' "$given" | lk deploy --secrets-file /dev/stdin --no-default-attributes \
    --attribute "commit=$commit" --yes "$WORK" >"$WORK.log" 2>&1; then
    tail -n 30 "$WORK.log" >&2
    fail "LiveKit did not take the new version, and the one before goes on (the whole log: $WORK.log)"
  fi
  rm -f "$WORK.log"
  # A deploy adds settings and changes them. One no longer given is taken out there too.
  there=$(lk secrets --json 2>/dev/null) || fail "LiveKit has the new version, and does not say which settings it kept"
  extra=$(THERE=$there python3 -c '
import json, os, sys
there = {secret["name"] for secret in json.loads(os.environ["THERE"])["secrets"]}
print(*sorted(there - {line.split("=", 1)[0] for line in sys.stdin}))' < <(printf '%s\n' "$given"))
  if [ -n "$extra" ]; then
    echo "aule-tutor-cloud: taking out what it is no longer given: $extra"
    printf '%s\n' "$given" | lk update-secrets --overwrite --secrets-file /dev/stdin --yes "$WORK" >/dev/null 2>&1 ||
      fail "LiveKit has the new version, and still the settings $extra"
  fi
  deadline=$((SECONDS + ${AULE_TUTOR_CLOUD_WAIT:-180}))
  until said=$(status --same); do
    [ "$SECONDS" -lt "$deadline" ] || fail "LiveKit has the new version and it does not serve yet: $said"
    sleep 5
  done
  echo "aule-tutor-cloud: $name serves on LiveKit, $said"
}

[ -r "$FILE" ] || fail "there is no /etc/aule/tutor-cloud.env, in use or .off (README.md, «The tutor on LiveKit»)"
[ -x "$LK" ] || fail "LiveKit's CLI is not at $LK: install-lk.sh"
ID=$(own AULE_TUTOR_CLOUD_ID)
[[ $ID =~ ^CA_[A-Za-z0-9]+$ ]] || fail "$FILE does not say which agent it is (AULE_TUTOR_CLOUD_ID)"
case "$*" in
  deploy) deploy ;;
  status) status ;;
  'status --same') status --same ;;
  *) fail "give it deploy, status or status --same" ;;
esac
