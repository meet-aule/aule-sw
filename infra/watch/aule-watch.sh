#!/usr/bin/env bash
# Watches Aule's services on this server and mails the team when something
# stops working, and again when everything works again. Run by aule-admin's
# cron every five minutes:
#
#   /etc/aule/aule-watch.sh          check, and mail on a change
#   /etc/aule/aule-watch.sh --test   send one test mail
#
# A failure is mailed when it starts and then every six hours while it lasts.
# The mail goes through the platform's own SMTP settings in /etc/aule/aule.env
# and says only which checks failed: nothing about a family or a child.
# When this whole server is down nothing here runs; aule-watch-outside.sh on
# the home server watches the public pages from outside.
set -uo pipefail
umask 077

ENV=/etc/aule/aule.env
BACKUP_SETTINGS=/etc/aule/backup.env
STATE_DIR=/home/aule-admin/.local/state/aule
STATE="$STATE_DIR/watch.failing"
LAST_MAIL="$STATE_DIR/watch.last-mail"
RECIPIENTS=(admin@meetaule.com gonzalo@meetaule.com)
REMIND_SECONDS=$((6 * 3600))
# The Cloudflare Tunnel's connectors on this machine (cloudflared, on the host's
# network): the only way the public pages, the team's console and the devices
# come in (infra/edge). The second runs beside the first, with the same token,
# so that one restarting leaves the other serving; it is checked once it exists.
TUNNEL=aule-family-mobile-tunnel
TUNNEL_SPARE=aule-tunnel-2
# While this file is there the platform asks for the tutor on LiveKit, and the one that runs
# here is the way back (infra/server/README.md: The tutor on LiveKit).
TUTOR_CLOUD=/etc/aule/tutor-cloud.env
TUTOR_CLOUD_SCRIPT=/etc/aule/aule-tutor-cloud.sh
mkdir -p "$STATE_DIR"

# shellcheck source=infra/watch/aule-watch-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/aule-watch-common.sh" || exit 1
# Resolve the helper before changing directory; relative invocations work too.
# find and friends need a working directory this user can read.
cd /

healthy() {
  local status
  status=$(docker inspect -f '{{.State.Health.Status}}' "$1" 2>/dev/null)
  case "$status" in
    healthy) return 0 ;;
    unhealthy|starting) CHECK_DETAIL="Docker: $status" ;;
    *) CHECK_DETAIL="Docker: estado de salud no disponible" ;;
  esac
  return 1
}
running() {
  CHECK_DETAIL="Docker: contenedor detenido o no disponible"
  [ "$(docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]
}
# The tunnel's connector must be running and hold at least one connection to
# Cloudflare. It says how many at its own metrics address, which is read from
# the arguments it was started with (--metrics), so the port is written in one
# place only, and asked on this machine's own address. No connection is read
# once more before it counts: the connector reconnects by itself. Nothing but
# that number is read, and nothing of the arguments is kept.
tunnel_ok() {
  local container=$1 address port connections try
  CHECK_DETAIL="Docker: contenedor detenido o no disponible"
  [ "$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null)" = true ] || return 1
  CHECK_DETAIL="cloudflared: sus argumentos no dicen dónde publica sus métricas (--metrics)"
  address=$(docker inspect -f '{{range .Args}}{{println .}}{{end}}' "$container" 2>/dev/null |
    awk 'after { print; exit } $0 == "--metrics" { after = 1 } index($0, "--metrics=") == 1 { print substr($0, 11); exit }')
  port=${address##*:}
  [[ "$address" == *:* && "$port" =~ ^[1-9][0-9]{0,4}$ ]] || return 1
  for try in 1 2; do
    connections=$(curl -sS --max-time 5 "http://127.0.0.1:$port/metrics" 2>/dev/null |
      awk '$1 == "cloudflared_tunnel_ha_connections" { print $2; exit }')
    if [[ "$connections" =~ ^[0-9]+$ ]]; then
      CHECK_DETAIL="cloudflared: $connections conexiones con Cloudflare"
      [ "$connections" -gt 0 ] && return 0
    else
      CHECK_DETAIL="cloudflared: no respondió con sus métricas"
    fi
    [ "$try" = 1 ] && sleep 2
  done
  return 1
}
reports_ok() {
  local overdue
  CHECK_DETAIL="no se pudo consultar la cola de informes"
  overdue=$(docker exec --env 'PGOPTIONS=-c statement_timeout=5000 -c default_transaction_read_only=on' \
    aule-sw-postgres-1 psql -X -qAt -v ON_ERROR_STOP=1 -U aule -d aule -c \
    "select count(*) from jobs where done_at is null
       and (attempts >= 5 or run_at < now() - interval '15 minutes')") || return 1
  [[ "$overdue" =~ ^[0-9]+$ ]] || return 1
  CHECK_DETAIL="$overdue trabajos atrasados o sin reintentos"
  [ "$overdue" = 0 ]
}
# The tutor's model provider, asked once with the agent's own key: one token
# out, about a millionth of a dollar. A lack of credit or a refused key is then
# known before a family's session meets it (on 2026-11-25 the credit ran out
# mid-session and the tutor went silent). Only the outcome is read, and an
# answer that is neither is asked once more before it counts.
MODEL_PROBE='
import anthropic
try:
    anthropic.Anthropic(max_retries=0, timeout=20).messages.create(
        model="claude-haiku-5-5", max_tokens=1, extra_body={"thinking": {"type": "disabled"}},
        messages=[{"role": "user", "content": "ok"}])
    print("ok")
except anthropic.BadRequestError as error:
    print("credit" if "credit balance" in str(error).lower() else "error")
except (anthropic.AuthenticationError, anthropic.PermissionDeniedError):
    print("key")
except Exception:
    print("error")
'
# The tutor runs in one of two slots, and in both while the one a deploy left drains its
# sessions (infra/server/README.md: Deploying the tutor). Its health check passes once
# LiveKit has registered it: one slot at least must pass, and none that runs may fail. A
# slot without a check is one started before compose.yaml gave it one. The model is asked
# from a slot that runs, the healthy one if there is one.
TUTOR_SLOTS=(aule-sw-agent-1 aule-sw-agent-b-1)
TUTOR=""
tutor_ok() {
  local slot status healthy="" unhealthy=""
  TUTOR=""
  for slot in "${TUTOR_SLOTS[@]}"; do
    [ "$(docker inspect -f '{{.State.Running}}' "$slot" 2>/dev/null)" = true ] || continue
    TUTOR=${TUTOR:-$slot}
    status=$(docker inspect -f '{{.State.Health.Status}}' "$slot" 2>/dev/null)
    case "$status" in
      healthy) healthy=$slot ;;
      unhealthy) unhealthy=$slot ;;
    esac
  done
  [ -z "$healthy" ] || TUTOR=$healthy
  CHECK_DETAIL="Docker: $unhealthy unhealthy"
  [ -z "$unhealthy" ] || return 1
  CHECK_DETAIL="Docker: ningún tutor en marcha y sano (${TUTOR_SLOTS[*]})"
  [ -n "$healthy" ]
}
model_ok() {
  local outcome try
  CHECK_DETAIL="Docker: ningún tutor en marcha al que preguntarle"
  [ -n "$TUTOR" ] || return 1
  for try in 1 2; do
    outcome=$(docker exec "$TUTOR" python -c "$MODEL_PROBE" 2>/dev/null)
    case "$outcome" in
      ok) return 0 ;;
      credit) CHECK_DETAIL="Anthropic: la organización se quedó sin crédito"; return 1 ;;
      key) CHECK_DETAIL="Anthropic: rechazó la clave del tutor"; return 1 ;;
    esac
    [ "$try" = 1 ] && sleep 5
  done
  CHECK_DETAIL="Anthropic no respondió a una pregunta mínima"
  return 1
}
# The tutor on LiveKit: LiveKit says it runs, and its way to the platform is open. The script says
# what is wrong without any setting's value, and is asked once more before it counts.
tutor_cloud_ok() {
  local said try
  for try in 1 2; do
    said=$(timeout 60 "$TUTOR_CLOUD_SCRIPT" status 2>&1) && return 0
    [ "$try" = 1 ] && sleep 5
  done
  CHECK_DETAIL="aule-tutor-cloud.sh status: ${said:-sin respuesta}"
  return 1
}
disk_ok() {
  local used
  CHECK_DETAIL="no se pudo medir el disco"
  used=$(df --output=pcent / | tail -1 | tr -dc 0-9)
  [[ "$used" =~ ^[0-9]{1,3}$ ]] || return 1
  used=$((10#$used))
  [ "$used" -le 100 ] || return 1
  CHECK_DETAIL="$used % usado; umbral: 85 %"
  [ "$used" -lt 85 ]
}
# A backup every hour (aule-backup.sh), encrypted or not: one younger than
# seven hours, the window the weekly restore and the home server's check use.
backup_ok() {
  CHECK_DETAIL="no se encontró una copia .sql.gz ni .sql.gz.age de las últimas 7 h"
  [ -n "$(find /var/lib/aule/backups/aule-sw \( -name '*.sql.gz' -o -name '*.sql.gz.age' \) -mmin -420 -print -quit)" ]
}
# A restore test every week (aule-restore-check.sh): one younger than eight
# days. The clock is read again, after the stamp: the test and this watch start
# on the same minute, and a test that ends while the watch runs is stamped
# later than the time the watch began.
restore_ok() {
  local stamp current
  CHECK_DETAIL="falta una prueba de restauración válida de los últimos 8 días"
  stamp=$(cat "$STATE_DIR/restore.ok") || return 1
  current=$(date +%s)
  [[ "$stamp" =~ ^[1-9][0-9]{9}$ && "$current" =~ ^[1-9][0-9]{9}$ ]] && [ "$stamp" -le "$current" ] && [ $((current - stamp)) -lt $((8 * 86400)) ]
}
offsite_ok() {
  local file=$1 action=$2 hours=$3 stamp current
  CHECK_DETAIL="no hay registro de ninguna $action: falta $STATE_DIR/$file"
  stamp=$(cat "$STATE_DIR/$file") || return 1
  current=$(date +%s)
  CHECK_DETAIL="el registro de la última $action no es una hora válida"
  [[ "$stamp" =~ ^[1-9][0-9]{9}$ && "$current" =~ ^[1-9][0-9]{9}$ ]] && [ "$stamp" -le "$current" ] || return 1
  CHECK_DETAIL="última $action completa: $(watch_time "$stamp"), hace $(((current - stamp) / 3600)) h; umbral: $hours h"
  [ $((current - stamp)) -lt $((hours * 3600)) ]
}

# What production runs keeps up with main. The platform's /healthz names the
# commit it was built from; a commit merged to main more than a day ago and not
# in it is a deploy nobody ran, since aule-sw is deployed by hand. The worker
# runs the platform's image: on 2026-12-02 only the platform was deployed and
# the worker kept the day before's build. A platform that does
# not answer is the platform check's to report, not this one's.
REPO=/opt/aule-sw
# Only what goes into the images counts: a commit to the docs or to a script
# installed by hand changes nothing a deploy would.
DEPLOYED=(apps engine contracts curriculum compose.yaml)
deploy_ok() {
  local running behind first now worker platform
  local git=(git -c safe.directory="$REPO" -C "$REPO")
  worker=$(docker inspect -f '{{.Image}}' aule-sw-worker-1 2>/dev/null)
  platform=$(docker inspect -f '{{.Image}}' aule-sw-platform-1 2>/dev/null)
  # Two reads that both failed are equal too: one that could not be read is no match.
  CHECK_DETAIL="no se pudo leer la imagen del worker o la de la plataforma"
  [ -n "$worker" ] && [ -n "$platform" ] || return 1
  CHECK_DETAIL="el worker no corre la misma imagen que la plataforma"
  [ "$worker" = "$platform" ] || return 1
  running=$(curl -sS --max-time 5 http://127.0.0.1:8091/healthz 2>/dev/null |
    grep -o '"commit":"[0-9a-f]\{7,40\}"' | cut -d'"' -f4)
  [ -n "$running" ] || return 0
  # A fetch that fails compares with the last one fetched.
  timeout 30 "${git[@]}" fetch -q origin main >/dev/null 2>&1
  CHECK_DETAIL="el commit en producción ($running) no está en main"
  "${git[@]}" merge-base --is-ancestor "$running" origin/main 2>/dev/null || return 1
  behind=$("${git[@]}" rev-list --count "$running..origin/main" -- "${DEPLOYED[@]}" 2>/dev/null)
  [[ "$behind" =~ ^[0-9]+$ ]] || return 1
  [ "$behind" = 0 ] && return 0
  first=$("${git[@]}" log --reverse --format=%ct "$running..origin/main" -- "${DEPLOYED[@]}" 2>/dev/null | head -1)
  now=$(date +%s)
  CHECK_DETAIL="$behind commits de main sin desplegar; no se pudo leer cuándo entraron"
  [[ "$first" =~ ^[1-9][0-9]{9}$ ]] || return 1
  CHECK_DETAIL="$behind commits de main sin desplegar; el más antiguo entró hace $(((now - first) / 3600)) h; umbral: 24 h"
  [ $((now - first)) -lt $((24 * 3600)) ]
}

mail() { # subject, body
  local url from msg rcpt=()
  url=$(grep -m1 '^AULE_SMTP_URL=' "$ENV" | cut -d= -f2-)
  from=$(grep -m1 '^AULE_MAIL_FROM=' "$ENV" | cut -d= -f2- | grep -o '[^<> ]*@[^<> ]*')
  [ -n "$url" ] && [ -n "$from" ] || return 1
  for to in "${RECIPIENTS[@]}"; do rcpt+=(--mail-rcpt "$to"); done
  msg=$(mktemp)
  {
    printf 'From: Aule <%s>\r\n' "$from"
    printf 'To: %s\r\n' "$(IFS=,; echo "${RECIPIENTS[*]}")"
    # The subject may have accents: encoded as the mail standard asks.
    printf 'Subject: =?UTF-8?B?%s?=\r\n' "$(printf '%s' "$1" | base64 -w0)"
    printf 'Date: %s\r\n' "$(date -R)"
    printf 'MIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n'
    printf '%s\r\n' "$2"
  } >"$msg"
  # The address may hold the mail password: it goes to curl as a config line on
  # its standard input, never on the command line, where ps would show it.
  local quoted=${url//\\/\\\\}
  printf 'url = "%s"\n' "${quoted//\"/\\\"}" | curl -fsS --max-time 30 --ssl-reqd --config - --mail-from "$from" "${rcpt[@]}" --upload-file "$msg" >/dev/null
  local sent=$?
  rm -f "$msg"
  return $sent
}

host=$(hostname)
when=$(date -u '+%Y-%m-%d %H:%M UTC')

if [ "${1:-}" = "--test" ]; then
  mail "Aule: prueba de alertas" "Las alertas de $host están activas ($when). Revisan cada 5 minutos: plataforma, página, consola del equipo, tutor (el de este servidor y, si atiende las clases, el de LiveKit), modelo del tutor (crédito y clave), LiveKit, puente de dispositivos (en el servidor y en device.meetaule.com), túnel de Cloudflare, base de datos, worker, embeddings, página pública, consola pública, tienda, disco, respaldo cada 6 horas, su restauración semanal, que el servidor de casa descargue los respaldos cada noche y que producción no quede atrás de main. Si algo falla llega un correo, y otro cuando vuelve a funcionar."
  exit $?
fi

check "plataforma (API)" http http://127.0.0.1:8091/healthz
check "página de sesión" http http://127.0.0.1:8090/session/healthz
check "consola del equipo" http http://127.0.0.1:8092/healthz
check "consola pública (admin.meetaule.com)" http https://admin.meetaule.com/healthz
check "tutor (agente de voz)" tutor_ok
if [ -e "$TUTOR_CLOUD" ]; then check "tutor en LiveKit (atiende las clases)" tutor_cloud_ok; fi
check "modelo del tutor (Anthropic: crédito o clave)" model_ok
check "LiveKit (audio)" livekit_ok
check "puente de dispositivos" healthy aule-sw-device-bridge-1
check "dispositivos públicos (device.meetaule.com)" http https://device.meetaule.com/healthz
check "túnel de Cloudflare (entrada pública)" tunnel_ok "$TUNNEL"
if docker inspect "$TUNNEL_SPARE" >/dev/null 2>&1; then check "túnel de Cloudflare (segundo conector)" tunnel_ok "$TUNNEL_SPARE"; fi
check "base de datos" healthy aule-sw-postgres-1
check "worker (informes y avisos)" running aule-sw-worker-1
check "informes (atrasados más de 15 min o sin reintentos)" reports_ok
check "embeddings (memoria)" running aule-sw-embeddings-1
check "página pública (playground.meetaule.com)" http https://playground.meetaule.com/session/
check "tienda (shop.meetaule.com)" http https://shop.meetaule.com/
check "disco (85 % o más usado)" disk_ok
check "respaldo (ninguno en 7 h)" backup_ok
check "restauración (falló o sin prueba en 8 días)" restore_ok
bucket=
if [ -e "$BACKUP_SETTINGS" ] && ! bucket=$(sed -n 's/^AULE_BACKUP_BUCKET=//p' "$BACKUP_SETTINGS" | tail -n 1); then
  check "configuración de respaldos ilegible" false
elif [ -n "$bucket" ]; then
  check "respaldo externo (sin subida al bucket en 7 h)" offsite_ok backup-upload.ok subida 7
else
  check "servidor de casa (no descargó los respaldos en 26 h)" offsite_ok backup-fetch.ok descarga 26
fi
check "despliegue (main sin desplegar 24 h, o worker con otra imagen)" deploy_ok

help="Para comprobar los contenedores:
ssh aule-prod
docker ps
Consulta los logs del contenedor afectado con: docker logs --since 15m --tail 80 <contenedor>"
if [[ " ${failing[*]} " == *"página pública"* && " ${failing[*]} " != *"página de sesión"* ]]; then
  help="La página local respondió. Revisa DNS, TLS y el proxy o la conectividad pública antes de reiniciar la aplicación.
curl -I --max-time 15 https://playground.meetaule.com/session/

$help"
fi
if [[ " ${failing[*]} " == *"túnel de Cloudflare"* ]]; then
  help="El túnel es la única entrada de las páginas, la consola del equipo y los dispositivos. Con un conector caído el otro sigue atendiendo; sin ninguno, nada de eso responde (infra/edge/README.md dice cómo volver a la ruta anterior).
docker ps --all --filter name=tunnel
docker logs --since 15m --tail 80 $TUNNEL
docker logs --since 15m --tail 80 $TUNNEL_SPARE

$help"
fi
if [[ " ${failing[*]} " == *"tutor en LiveKit"* ]]; then
  help="Las clases las atiende el tutor que corre en LiveKit, y ninguna puede empezar mientras falle. El tutor de este servidor sigue en marcha y puede atenderlas: como aule-admin, en /opt/aule-sw,
mv $TUTOR_CLOUD $TUTOR_CLOUD.off
/etc/aule/aule-compose.sh -f compose.yaml -f /etc/aule/compose.anthropic.yaml -f /etc/aule/compose.livekit-cloud.yaml up -d --no-deps --no-build platform worker
Qué tiene el de LiveKit: $TUTOR_CLOUD_SCRIPT status (infra/server/README.md, «The tutor on LiveKit»).

$help"
fi
if [[ " ${failing[*]} " == *"dispositivos"* ]]; then
  help="Los dispositivos Aule entran por device.meetaule.com: su Worker lleva sus rutas a la plataforma y su voz al puente de dispositivos, por el túnel. Si falla solo «dispositivos públicos», el puente responde en el servidor: revisa el Worker aule-device y el túnel (infra/edge/README.md, «Devices»). Ningún dispositivo puede empezar una sesión mientras dure.
docker ps --all --filter name=device-bridge
docker logs --since 15m --tail 80 aule-sw-device-bridge-1
curl -sS --max-time 5 http://127.0.0.1:8095/healthz

$help"
fi
if [[ " ${failing[*]} " == *"despliegue"* ]]; then
  help="Producción no corre lo que hay en main desde hace más de un día, o el worker corre otra imagen que la plataforma. Despliega como aule-admin, con la plataforma y el worker juntos (el script rechaza uno solo), y el tutor con agent-swap, que no corta ninguna sesión:
/etc/aule/aule-compose.sh -f compose.yaml -f /etc/aule/compose.anthropic.yaml up -d --build --no-deps platform worker playground
/etc/aule/aule-compose.sh -f compose.yaml -f /etc/aule/compose.anthropic.yaml agent-swap
Para ver qué falta: git -C /opt/aule-sw log --oneline \$(curl -s 127.0.0.1:8091/healthz | grep -o '[0-9a-f]\{12\}')..origin/main

$help"
fi
if [[ " ${failing[*]} " == *"servidor de casa"* ]]; then
  help="El servidor de casa no ha descargado los respaldos de este servidor en las últimas 26 horas. Lo más probable es que esté apagado o sin conexión. Mientras siga así, el vigía externo no vigila Aule desde fuera y la copia de los respaldos fuera de este servidor no se actualiza. Ningún otro correo avisa de esto: los enviaría el propio servidor de casa.
Qué revisar:
- que el servidor de casa esté encendido y con internet, y que se pueda entrar en él;
- allí, que el vigía externo y la copia de cada noche sigan en el cron de sus usuarios, y qué dice el registro de la copia;
- si está encendido y la copia falla, su propio vigía habrá avisado del «respaldo externo»: empieza por ese correo;
- si allí todo está bien, que en este servidor la llave de la copia siga atada a /etc/aule/aule-backup-fetch.sh en el authorized_keys de aule-admin (infra/server/README.md).
La alerta se cierra sola cuando el servidor de casa completa una descarga: la de cada noche, o una lanzada a mano.

$help"
fi
watch_notify "$host" "$help"
