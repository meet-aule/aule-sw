#!/usr/bin/env bash
# Keeps the KEEP newest database dumps under ROOT/YYYY-MM-DD/ and deletes the
# older ones with their checksums, then the day folders left empty. Called by
# aule-backup.sh on the server and by aule-offsite-backup.sh on the home server.
#
#   aule-backup-prune.sh ROOT KEEP [PROTECT]
#
# Dumps are ordered by the UTC stamp in their name, not by mtime: a copy or a
# touch changes the time, never the name. Every name the backup script has
# written counts, in one order: aule-<stamp>.sql.gz.age (encrypted),
# aule-<stamp>.sql.gz and the older capricorn-<stamp>.sql.gz. Only a dump with
# its .sha256 beside it counts towards KEEP, and with fewer than KEEP of those
# nothing is deleted. Any other file (a dump being written, *.part) is left
# alone. PROTECT, the dump just written, is never deleted.
set -euo pipefail
shopt -s nullglob

[ "$#" -ge 2 ] && [ "$#" -le 3 ] || { echo 'usage: aule-backup-prune.sh ROOT KEEP [PROTECT]' >&2; exit 2; }
root=$1 keep=$2 protect=${3:-}
[[ $keep =~ ^[1-9][0-9]{0,5}$ ]] || { echo "backup prune: keep count must be at least 1, not '$keep'" >&2; exit 2; }
[ -d "$root" ] && [ ! -L "$root" ] || { echo 'backup prune: no backup directory' >&2; exit 1; }

name='^(aule|capricorn)-([0-9]{8}T[0-9]{6}Z)\.sql\.gz(\.age)?(\.sha256)?$'
days=("$root"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9])

stamps=()
for day in "${days[@]}"; do
  [ -L "$day" ] && continue
  for dump in "$day"/*.sql.gz "$day"/*.sql.gz.age; do
    [[ ${dump##*/} =~ $name ]] || continue
    [ -f "$dump" ] && [ ! -L "$dump" ] && [ -f "$dump.sha256" ] && [ ! -L "$dump.sha256" ] || continue
    stamps+=("${BASH_REMATCH[2]}")
  done
done
[ "${#stamps[@]}" -ge "$keep" ] || exit 0

# Fixed-width UTC stamps sort in time order as text.
cutoff=$(printf '%s\n' "${stamps[@]}" | sort -r | sed -n "${keep}p")
removed=0
for day in "${days[@]}"; do
  [ -L "$day" ] && continue
  for file in "$day"/*.sql.gz "$day"/*.sql.gz.sha256 "$day"/*.sql.gz.age "$day"/*.sql.gz.age.sha256; do
    [[ ${file##*/} =~ $name ]] || continue
    [[ ${BASH_REMATCH[2]} < $cutoff ]] || continue
    if [ -n "$protect" ] && { [ "$file" = "$protect" ] || [ "$file" = "$protect.sha256" ]; }; then continue; fi
    rm -f -- "$file"
    [ -n "${BASH_REMATCH[4]}" ] || removed=$((removed + 1))
  done
  rmdir -- "$day" 2>/dev/null || true
done
echo "backup prune: kept the $keep newest, removed $removed older"
