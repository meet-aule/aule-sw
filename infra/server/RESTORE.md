# Restoring Aule's database

Backups are made every hour by `/etc/aule/aule-backup.sh` into `/var/lib/aule/backups/aule-sw/YYYY-MM-DD/` on the server, and pulled every night at 04:40 to `~aule-agent/respaldos/aule-sw/` on the home server. Both keep the 168 newest dumps, seven days. Each is a `.sql.gz.age`, a gzip dump encrypted with age to two post-quantum keys (`age1pq1…`), the founders' offline key and the restore-test key on the server, with a `.sha256` beside it, mode 600 in private directories. Opening one takes age 1.3 or newer: the server has the release pinned in `infra/server/age.version`, installed by `install-age.sh` (README.md, «The pinned age»), not Debian's 1.2.1. Dumps from before the keys were post-quantum, if any are left, open with the classic founders' key. Dumps made before the recipients file was set are plain `.sql.gz`, which need no key. When the server has a bucket, each encrypted dump is also there for seven days, without its `.sha256`: age refuses a changed or cut-off file. The gpg-encrypted `.sql.gz.gpg` backups made before were all deleted from the server on 2026-12-04.

## Restore

A backup can be older than the code, and restoring it over newer tables fails (they depend on what it drops). So the schema is emptied first, and the platform brings the restored data up to date by itself when it starts.

1. Check the file: `sha256sum -c aule-STAMP.sql.gz.age.sha256` (`aule-STAMP.sql.gz.sha256` for a plain one).
2. Stop what writes to the database:
   `ssh aule-prod 'sudo -u aule-admin /etc/aule/aule-compose.sh stop platform worker agent'`
   (`agent-b` when that is the tutor's slot that runs: `docker ps --filter name=aule-sw-agent`)
3. Empty the schema:
   `ssh aule-prod "sudo -u aule-admin /etc/aule/aule-compose.sh exec -T postgres psql -U aule -d aule -c 'drop schema public cascade; create schema public;'"`
4. Restore it on the server, decrypted with the restore-test key in the pipe:

       sudo -u aule-admin sh -c 'age -d -i /etc/aule/backup-restore-test.key /var/lib/aule/backups/aule-sw/DAY/aule-STAMP.sql.gz.age | gzip -dc | /etc/aule/aule-compose.sh exec -T postgres psql -v ON_ERROR_STOP=1 -U aule -d aule'

   A plain `.sql.gz` needs no key: `gzip -dc` it as it is. With the founders'
   offline key instead (the server's key lost, or a copy from the home server
   or the bucket), decrypt on the machine that holds it, with age 1.3 or newer
   there too (`age --version`), and send the SQL over SSH, never to a file:

       age -d -i <founders' key> aule-STAMP.sql.gz.age | gzip -dc | ssh aule-prod 'sudo -u aule-admin /etc/aule/aule-compose.sh exec -T postgres psql -v ON_ERROR_STOP=1 -U aule -d aule'

   `age -d -i <founders' key> aule-STAMP.sql.gz.age | gzip -t` only checks that the key opens it.

5. Start them again; the platform applies the migrations newer than the backup,
   and the entities add the tables and columns the backup does not have:
   `ssh aule-prod 'sudo -u aule-admin /etc/aule/aule-compose.sh start platform worker agent'`,
   with the slot stopped in step 2

   A schema change made by hand after the backup was taken (the platform's
   README, "Changing the schema") is not in it: make it again, before step 5
   if the platform's entities need it to start.

### Backups from before the baseline

On 2026-11-20 migrations 0001 to 0016 were collapsed into `0017_baseline.sql`. A backup taken before that records migrations 1 to 16. Restored as above, the platform sees all sixteen, marks the backup as having run the baseline instead (its schema is the same, nothing in it changes), and migrates on from there.

A backup older than migration 16 (some of 1 to 16 missing) is refused at start with an error that says so. Migration 16 went live on 2026-11-20 at 18:05 UTC, so **every backup taken before 2026-11-20 19:02 UTC is in this case**. Restore it in two steps: run the platform image tagged `pre-baseline` (git tag `pre-baseline`) once against it, which brings it to 16, take a backup of that, and restore that backup with the current image. With seven days kept, no backup on either server is from before the cutover once each has pruned its copy.

## Test

`infra/server/aule-restore-check.sh` restores the newest primary backup weekly
on the server, decrypting an encrypted one with the restore-test key; see
README.md for isolation, checks and alerts.

`infra/server/backup-tests.sh` is the manual test, run by hand from a machine
with both SSH aliases. It checks every primary and offsite checksum, and that
the newest offsite copy matches its original; freshness of new copies is
checked by the automated watch.

It restores the newest primary backup twice, the oldest primary backup kept,
and the newest offsite backup, and has the running platform image migrate each.
Postgres rejects any SQL error. Row counts from the first restore are compared
with a live sample (concurrent writes can change that sample); the second
restore must match the first exactly.

Each run owns a separate database and internal network, without published ports.
The database uses a memory filesystem with swap disabled and container logging
disabled; SQL errors are not printed because they can contain row values. Dumps
flow through pipes and are never written to the machine running the test; an
encrypted one, the home server's copy too, is decrypted on the server with the
restore-test key.
Cleanup runs on success, failure and interrupt. A lost SSH connection or forced
kill can still require an operator to remove the resources named for that run.
Production services and database contents are not changed.
