#!/usr/bin/env bash
# Watches Aule from outside its server, so the team hears of it when the whole
# server (aule-prod) or its network is down and its own watch cannot run.
# Run by this user's cron every five minutes on the home server:
#
#   ~/bin/aule-watch-outside.sh          check, and mail on a change
#   ~/bin/aule-watch-outside.sh --test   send one test mail
#
# It only fetches public pages, and checks that the server's own ports answer
# nobody from outside. A failure is mailed when it starts and then every six
# hours while it lasts, through Resend's HTTP API with the key in
# ~/.config/aule/resend-key (mode 600). The server's own checks are
# /etc/aule/aule-watch.sh on aule-prod.
set -uo pipefail
umask 077

KEY_FILE="$HOME/.config/aule/resend-key"
# The server's public address, kept on this machine and not in the repository
# (one line, mode 600). Without it, the console's port is not checked.
ORIGIN_FILE="$HOME/.config/aule/origin-host"
STATE_DIR="$HOME/.local/state/aule"
STATE="$STATE_DIR/watch-outside.failing"
LAST_MAIL="$STATE_DIR/watch-outside.last-mail"
FROM="Aule <hola@meetaule.com>"
RECIPIENTS='["admin@meetaule.com", "gonzalo@meetaule.com"]'
REMIND_SECONDS=$((6 * 3600))
mkdir -p "$STATE_DIR"

# shellcheck source=infra/watch/aule-watch-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/aule-watch-common.sh" || exit 1
cd /
backup_ok() {
  CHECK_DETAIL="copia o verificación externa fallida, ausente o demasiado antigua"
  python3 "$HOME/.local/lib/aule/offsite-health.py" check /var/tmp/aule-backup-health/latest.json
}

# A port of the server that must not answer from here: the team's console, the
# session page, LiveKit's signalling, and the shop and the landing are reached
# through the Cloudflare Tunnel alone, and the server's firewall lets nobody
# else in: aule-origin-guard for the first three, and ufw, with no rule for it,
# for the shop's.
port_closed() { # port, an address it would answer, what let it through (the origin guard's rule, unless said)
  local origin
  origin=$(tr -d '[:space:]' < "$ORIGIN_FILE")
  if [ -z "$origin" ]; then
    CHECK_DETAIL="no hay dirección del servidor en $ORIGIN_FILE"
    return 1
  fi
  CHECK_DETAIL="el puerto $1 del servidor responde desde fuera: ${3:-falta la regla del cortafuegos de origen}"
  ! curl -s -o /dev/null --connect-timeout 5 --max-time 8 "http://$origin:$1$2"
}

mail() { # subject, body
  [ -r "$KEY_FILE" ] || return 1
  local payload
  payload=$(python3 -c 'import json, sys; print(json.dumps({"from": sys.argv[1], "to": json.loads(sys.argv[2]), "subject": sys.argv[3], "text": sys.argv[4]}))' \
    "$FROM" "$RECIPIENTS" "$1" "$2") || return 1
  # The key goes in through a file descriptor, never on curl's command line,
  # where anyone on the machine could read it with ps.
  curl -fsS --max-time 30 -o /dev/null https://api.resend.com/emails \
    -H @<(printf 'Authorization: Bearer %s\n' "$(cat "$KEY_FILE")") \
    -H "Content-Type: application/json" \
    --data-binary "$payload"
}

when=$(date -u '+%Y-%m-%d %H:%M UTC')

if [ "${1:-}" = "--test" ]; then
  mail "Aule: prueba del vigía externo" "El vigía externo de Aule está activo ($when, desde el servidor de casa). Cada 5 minutos abre la página de sesión, LiveKit y la tienda desde fuera, y comprueba que los puertos de la consola del equipo, la página, LiveKit y la tienda no responden desde fuera; si el servidor entero se cae, llega un correo."
  exit $?
fi

# Keep the outside watch's longer window for transient network failures.
check "página de sesión (playground.meetaule.com)" http https://playground.meetaule.com/session/healthz 15 20
livekit_url=${AULE_LIVEKIT_PROBE_URL:-https://livekit.meetaule.com/}
# The label is also the persisted incident identity. Keep the original host
# on existing installs and name the actual origin after a switch.
livekit_label="audio (LiveKit)"
livekit_help="Comprueba el origen HTTPS configurado en AULE_LIVEKIT_PROBE_URL."
if [[ "$livekit_url" =~ ^https://([a-zA-Z0-9.-]+)(:[0-9]+)?/?$ ]]; then
  livekit_label="audio (${BASH_REMATCH[1]})"
  livekit_help="curl -I --max-time 15 $livekit_url"
fi
check "$livekit_label" http "$livekit_url" 15 20
check "tienda (shop.meetaule.com)" http https://shop.meetaule.com/ 15 20
check "respaldo externo (falló o no se verificó en 26 h)" backup_ok
if [ -r "$ORIGIN_FILE" ]; then
  check "consola cerrada fuera de Cloudflare (puerto 8092)" port_closed 8092 /healthz
  check "página de sesión cerrada desde fuera (puerto 8090)" port_closed 8090 /session/healthz
  check "LiveKit cerrado desde fuera (puerto 7880)" port_closed 7880 /
  check "tienda y portada cerradas desde fuera (puerto 8080)" port_closed 8080 / "ufw lo deja pasar y no debe tener regla para él"
fi

watch_notify "monitor externo" "Para contrastar desde otra conexión:
curl -I --max-time 15 https://playground.meetaule.com/session/healthz
$livekit_help
Si fallan los tres destinos públicos, comprueba el acceso SSH al servidor y la conectividad del proveedor.
Si solo falla el respaldo externo, revisa la última copia y su verificación.
Si un puerto del servidor responde desde fuera, revisa aule-origin-guard en el servidor: sudo iptables -t raw -S PREROUTING (infra/server/README.md). El 8080, de la tienda y la portada, lo cierra ufw al no tener regla para él: sudo ufw status | grep 8080"
