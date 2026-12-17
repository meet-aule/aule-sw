#!/usr/bin/env bash
# Backup of Aule's database (families, children, their learning history and
# memories), every hour. Dumps are compressed and encrypted with age. Their
# files and containing directories must stay private to the backup users.
#
#   /etc/aule/aule-backup.sh
#
# The backups' settings are in /etc/aule/backup.env (README.md, «Encrypted
# hourly backups»). AULE_BACKUP_RECIPIENTS names the recipients file: public
# keys only, at least two (the founders' offline key and the restore-test key),
# and age encrypts each dump to all of them. The dump goes pg_dump | gzip | age
# into a .part file renamed when whole: no plaintext is ever written. A
# recipients file named but missing, unreadable or with fewer than two keys
# stops the backup before the dump; there is no plaintext fallback. So do
# post-quantum keys (age1pq1...) mixed with classic ones, and post-quantum keys
# with an age older than 1.3: the server runs the release pinned in
# age.version (install-age.sh). With no recipients file named, the dump is
# plain .sql.gz as before the encryption, and the log says so in one warning
# line.
#
# Files land in /var/lib/aule/backups/aule-sw/YYYY-MM-DD/ as
# aule-<stamp>.sql.gz.age (aule-<stamp>.sql.gz unencrypted), each with its
# .sha256, and only the BACKUP_KEEP_COUNT (168) newest are kept, seven days, by
# aule-backup-prune.sh. The home server pulls them from there every night.
# Tested weekly by aule-restore-check.sh.
#
# With AULE_BACKUP_BUCKET (gs://<bucket>) in the same settings, each new
# encrypted dump is also copied there as the machine's own identity: no key
# file. The bucket deletes it after seven days. A copy that fails ends the run with an error and a log line, after the
# dump is kept and pruned here as always. An unencrypted dump is never copied.
set -euo pipefail
umask 077
KEEP_COUNT="${BACKUP_KEEP_COUNT:-168}"
ROOT=/var/lib/aule/backups/aule-sw
SETTINGS=/etc/aule/backup.env
STATE_DIR=/home/aule-admin/.local/state/aule
now() { date -u +%FT%TZ; }

# The machine may only create objects in the bucket. `gcloud storage cp` reads
# the object first, even a new one, and that read is refused; so the copy is a
# single create through Cloud Storage's JSON API, with ifGenerationMatch=0: an
# object already there is never replaced (412). The token goes to curl in a
# header file, never on its command line.
upload() {
  local file=$1 path=${BUCKET#gs://} bucket name token code
  path=${path%/}
  bucket=${path%%/*}
  name=${path#"$bucket"}
  name=${name#/}
  name="${name:+$name/}$DAY/$(basename "$file")"
  token=$(gcloud --quiet auth print-access-token </dev/null) || return 1
  [ -n "$token" ] || return 1
  code=$(nice -n 19 ionice -c 3 curl --write-out '%{http_code}' --fail --silent --show-error --max-time 300 --output /dev/null \
    --header @<(printf 'Authorization: Bearer %s\n' "$token") \
    --header 'Content-Type: application/octet-stream' \
    --data-binary "@$file" \
    "https://storage.googleapis.com/upload/storage/v1/b/$bucket/o?uploadType=media&ifGenerationMatch=0&name=${name//\//%2F}" </dev/null) || return 1
  [[ $code == 2[0-9][0-9] ]]
}

# Read as the other scripts read their settings: the last NAME= line. A
# settings file that is there and cannot be read could be hiding the recipients.
if [ -e "$SETTINGS" ] && [ ! -r "$SETTINGS" ]; then
  echo "$(now) backup refused: cannot read $SETTINGS" >&2
  exit 1
fi
setting() { [ -e "$SETTINGS" ] || return 0; sed -n "s/^$1=//p" "$SETTINGS" | tail -n 1; }
RECIPIENTS=$(setting AULE_BACKUP_RECIPIENTS)
BUCKET=$(setting AULE_BACKUP_BUCKET)

# Fail closed: a recipients file named and not usable is not a reason to write
# the database in the clear.
if [ -n "$RECIPIENTS" ]; then
  keys=0
  if [ -f "$RECIPIENTS" ] && [ -r "$RECIPIENTS" ]; then
    keys=$(grep -cEv '^[[:space:]]*(#|$)' "$RECIPIENTS" || true)
  fi
  if [ "${keys:-0}" -lt 2 ]; then
    echo "$(now) backup refused: recipients file $RECIPIENTS is missing, unreadable or has fewer than two keys; nothing written" >&2
    exit 1
  fi
  # Post-quantum keys (age1pq1..., or age1tagpq1... from a hardware key) keep a
  # dump that leaves the server safe from a future quantum computer. age
  # refuses to mix them with classic keys, which would undo that, and only
  # reads them from 1.3 on.
  pq=$(grep -cE '^[[:space:]]*age1(tag)?pq1' "$RECIPIENTS" || true)
  if [ "$pq" -gt 0 ] && [ "$pq" -lt "$keys" ]; then
    echo "$(now) backup refused: $RECIPIENTS mixes post-quantum keys (age1pq1...) with classic ones; every key must be post-quantum, made by age-keygen from age 1.3 on; nothing written" >&2
    exit 1
  fi
  if [ "$pq" -gt 0 ]; then
    version=$(age --version 2>/dev/null || true)
    if ! [[ $version =~ ^v?([0-9]+)\.([0-9]+)\. ]] \
      || (( 10#${BASH_REMATCH[1]} == 1 && 10#${BASH_REMATCH[2]} < 3 || 10#${BASH_REMATCH[1]} < 1 )); then
      echo "$(now) backup refused: the post-quantum keys in $RECIPIENTS need age 1.3 or newer, and age here is ${version:-missing}; install the pinned age (infra/server/install-age.sh); nothing written" >&2
      exit 1
    fi
  fi
  encrypt=(age --encrypt --recipients-file "$RECIPIENTS")
  suffix=.sql.gz.age
else
  echo "$(now) warning: no AULE_BACKUP_RECIPIENTS in $SETTINGS; this dump is not encrypted" >&2
  encrypt=(cat)
  suffix=.sql.gz
fi

DAY=$(date -u +%F)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$ROOT/$DAY"
# Refuse a location readable by unrelated users; umask only covers new paths.
for directory in "$ROOT" "$ROOT/$DAY"; do
  [ "$(stat -c %a "$directory")" = 700 ] || { echo 'backup directory must be mode 700' >&2; exit 1; }
done
OUT="$ROOT/$DAY/aule-$STAMP$suffix"
PART="$OUT.part"
trap 'rm -f "$PART"' EXIT

# --clean --if-exists: the dump restores over a database that already has the
# schema. No owners or privileges: the user may differ where it is restored.
# All of it at the lowest priority, the dump inside the container too, so a
# backup never takes CPU or disk from a session in progress.
/etc/aule/aule-compose.sh exec -T postgres \
  nice -n 19 pg_dump -U aule --clean --if-exists --no-owner --no-privileges aule </dev/null \
  | nice -n 19 ionice -c 3 gzip -9 \
  | nice -n 19 ionice -c 3 "${encrypt[@]}" > "$PART"

# An empty or cut-off dump is not a backup.
if [ "$(stat -c %s "$PART")" -lt 4096 ]; then
  echo "$(now) dump suspiciously small: $OUT" >&2
  exit 1
fi
mv "$PART" "$OUT"
(cd "$ROOT/$DAY" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256")
echo "$(now) backup: $OUT ($(du -h "$OUT" | cut -f1))"

# Off the server only encrypted, and never over an object already there. The
# dump and its checksum stay here whatever the copy does.
status=0
if [ -n "$BUCKET" ]; then
  if [ -z "$RECIPIENTS" ]; then
    echo "$(now) upload refused: $OUT is not encrypted, and only an encrypted dump leaves the server; kept here" >&2
    status=1
  elif [[ $BUCKET != gs://?* ]]; then
    echo "$(now) upload refused: AULE_BACKUP_BUCKET is not a gs:// address; $OUT kept here" >&2
    status=1
  elif upload "$OUT"; then
    echo "$(now) uploaded: $(basename "$OUT")"
    if ! mkdir -p "$STATE_DIR" || ! date +%s > "$STATE_DIR/backup-upload.ok.part" ||
      ! mv "$STATE_DIR/backup-upload.ok.part" "$STATE_DIR/backup-upload.ok"; then
      status=1
    fi
  else
    echo "$(now) upload FAILED: $OUT kept here, not in the bucket" >&2
    status=1
  fi
fi

# By count, not by age: when dumps stop, an age limit would delete the last
# good ones; a count keeps them until newer ones replace them.
/etc/aule/aule-backup-prune.sh "$ROOT" "$KEEP_COUNT" "$OUT"
exit "$status"
