#!/usr/bin/env bash
# What the home server's backup key runs on this server: the command it is tied
# to in aule-admin's authorized_keys (README.md, «The home server's fetch»).
#
#   command="/etc/aule/aule-backup-fetch.sh",restrict ssh-ed25519 <key> <comment>
#
# It serves the fetch through rrsync as before, read-only and inside the backup
# folder, and then notes when a fetch finished. The home server is also what
# watches this server from outside, so a night without a fetch is the one sign
# this server gets that it is off: aule-watch.sh reads the note and mails the
# team. The note is a time and nothing else.
#
# Nothing the client sends is used here but to tell a fetch from another
# request; rrsync alone decides what the key may read.
set -uo pipefail

ROOT=/var/lib/aule/backups/aule-sw
RRSYNC=/usr/bin/rrsync
MARKER=/home/aule-admin/.local/state/aule/backup-fetch.ok

# A fetch is rsync asking to read, and not as a dry run. rrsync also answers
# "true" (a connection test) with success, and that copies nothing. rsync sends
# its one-letter options before the "." that ends them, in one word or several:
# the letters up to "e", with "n" among them for a dry run.
is_fetch() {
  local words word
  [[ "${SSH_ORIGINAL_COMMAND:-}" == "rsync --server --sender "* ]] || return 1
  read -ra words <<<"$SSH_ORIGINAL_COMMAND"
  for word in "${words[@]:3}"; do
    [ "$word" = . ] && break
    [[ "$word" == -[!-]* ]] || continue
    word=${word%%e*}
    [[ "$word" != *n* ]] || return 1
  done
  return 0
}

# Written beside and renamed, so the watch never reads half a time. mktemp
# makes the file the owner's alone.
record() {
  local temporary
  temporary=$(mktemp "$MARKER.XXXXXX") || return
  if printf '%s\n' "$(date +%s)" >"$temporary" && mv -f "$temporary" "$MARKER"; then return; fi
  rm -f "$temporary"
}

"$RRSYNC" -ro "$ROOT"
status=$?
# Only a fetch that rsync ended without an error counts: not one rrsync
# refused, nor one cut off halfway. By now the fetch is over and its result is
# rsync's: a note that cannot be written changes nothing for the client, and
# says nothing to it.
if [ "$status" = 0 ] && is_fetch; then
  record </dev/null >/dev/null 2>&1
fi
exit "$status"
