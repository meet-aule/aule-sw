# Watch

Two scripts that mail the team when Aule stops working, and again when it works again. They hold no secrets: each reads its mail credentials from a file on its own machine.

| Script | Runs on | What it checks | Mails through |
|---|---|---|---|
| `aule-watch.sh` | the server (`/etc/aule/aule-watch.sh`, owned and run by `aule-admin`'s cron every 5 minutes) | the platform, the session page, the team's console (on loopback and at admin.meetaule.com), the voice agent (whichever of its two slots runs: one healthy at least, none unhealthy; `infra/server/README.md`, Deploying the tutor), the tutor on LiveKit while the sessions go to it (LiveKit says it runs, its way to the platform is open, and the platform asks for it; `infra/server/README.md`, The tutor on LiveKit), the tutor's model provider (one one-token question with the agent's key, from a slot that runs, so a lack of credit or a refused key is mailed before a session meets it), LiveKit (at `AULE_LIVEKIT_PROBE_URL`), the device bridge (its container's health) and the devices' way in (`https://device.meetaule.com/healthz`, through their Worker and the tunnel), the Cloudflare Tunnel's connector, the database, the worker, embeddings, the public page, the shop, disk use under 85 %, a backup younger than 7 hours (taken every hour, encrypted or not), the [offsite backup](#offsite-backup), and that production keeps up with main: no commit of `main` undeployed for more than 24 hours (read from the platform's `/healthz` and a `git fetch` in `/opt/aule-sw`), and the worker on the platform's image | the platform's own SMTP settings in `/etc/aule/aule.env` |
| `aule-watch-outside.sh` | the home server (`~/bin/aule-watch-outside.sh`, its user's cron every 5 minutes) | the public session page, LiveKit (at `AULE_LIVEKIT_PROBE_URL`) and the shop, from outside: the case where the whole server or its network is down; and that the ports of the team's console (8092), the session page (8090) and the shop and the landing (8080) on the server answer nobody from outside, once the server's address is in `~/.config/aule/origin-host` (one line, mode 600; kept off the repository, and the check is skipped without it) | Resend's HTTP API, with the key in `~/.config/aule/resend-key` (mode 600) |

A failure is mailed when it starts and then every six hours while it lasts; a recovery is mailed once. Subjects distinguish `ALERTA`, `RECORDATORIO` and `RECUPERADO`, name the monitor and keep the first failing check visible on a phone. The body lists every failure, successful-check counts, Lima/UTC times and the observed incident duration. It contains no response bodies, raw stderr, application logs or family data. `--test` sends one real test mail.

Both scripts source `aule-watch-common.sh` from their own directory. HTTP probes
retry once after two seconds on the primary monitor (ten-second total timeout
per attempt). The outside monitor retains its twenty-second retry delay and
fifteen-second total timeout. Both use a five-second connection timeout.
A persistent failure reports the HTTP status, curl error category,
elapsed time and attempt count. The existing success criterion remains HTTP
2xx/3xx; this verifies reachability, not an authenticated tutoring session. Queue
and disk failures include only counts/percentages. Troubleshooting instructions
are read-only; recovery mail does not recommend a restart or deployment.

Only a successful send updates the last notified state and time. If delivery
fails, the next check retries the current change, including a recovery; it does
not wait six hours. A successful send means the mail service accepted it, not
that it reached an inbox. Existing state files are kept on upgrade.

Separate `.observed`, `.since` and `.recovered` files beside each `.failing` file
track observations even when mail delivery fails. Durations describe the whole
incident while at least one check is failing, with five-minute sampling, not
the exact outage length of each component. Retrying a recovery mail preserves
the original observed recovery time. An incident already open during upgrade
has an unknown start time, reported as such. Changing an HTTP diagnostic alone
does not send extra mail; reminders show the newest diagnostic.

The server also checks the review queue, even if its worker container is running.
An unfinished job alerts when it exhausts all five attempts or its scheduled run
is more than 15 minutes overdue. Future retries and completed jobs do not alert.
The database query is read-only, has a five-second statement timeout and returns
only a count; a failed query alerts too. It never retries a job or changes its data.

LiveKit runs in a LiveKit Cloud project, not on the server, so both watches
probe the HTTPS origin of the project the platform uses, which each cron job
gives as `AULE_LIVEKIT_PROBE_URL` ([LiveKit
Cloud](../server/README.md#using-livekit-cloud-for-rooms)). There is no
default: without it the LiveKit check fails and says the setting is missing.
The outside watch names that origin in the check's name.

The device bridge is checked twice: its container's own health (`aule-sw-device-bridge-1`, its `/healthz` on loopback), and `https://device.meetaule.com/healthz`, which answers only when the devices' Worker, the tunnel and the bridge all work. Either one failing means no device can start a session; the alert names both read-only commands. Install the version with these two checks only once both answer (`infra/server/README.md`, «Device bridge»), or they alert from the first run.

The public pages, the team's console and the devices come in through the
Cloudflare Tunnel alone, whose connectors run on the server (`cloudflared` in the
container `aule-family-mobile-tunnel` and, beside it, `aule-tunnel-2`, on the
host's network; `infra/edge/README.md`). With no connector nothing of that
answers, so the server's watch checks each: its container is running, and it
holds at least one connection to Cloudflare (`cloudflared_tunnel_ha_connections`,
four when all is well). The second is checked once its container exists, and is
named apart in the mail, since with one down the other still serves. The connector says so at its own metrics address, which the watch
reads from the arguments the container was started with (`--metrics`) and asks on
the loopback address, so the port is written in one place; a connector started
without `--metrics`, or one on a network of its own, alerts as one whose state
cannot be read. No connection, or no answer, is read once more after two seconds
before it counts, since the connector reconnects by itself. Only that number is
read: nothing else of the metrics or of the container's arguments is kept or
mailed. The alert's help names the container and two read-only commands.

Run the delivery regression tests without contacting a server or sending mail:

```sh
python3 -m unittest discover -s infra/watch -p 'test_*.py' -v
```

To install or update after deployment review, copy the shared helper first and
install the script under the existing cron lock. Install the version that checks
the team's console only once the console answers on the server and at
admin.meetaule.com, or its two checks alert from the first run. Install the version that reads
the tutor's two slots right after the first `agent-swap`: the one before it probes port 8081
and asks the model in `aule-sw-agent-1`, which stops once it has drained. Keep the previous files for
rollback; do not delete state files or change credentials/recipients. On the server:

```sh
scp infra/watch/aule-watch{,-common}.sh aule-prod:/tmp/
ssh aule-prod 'sudo flock /home/aule-admin/.local/state/aule/watch.lock sh -c "install -o aule-admin -g aule-admin -m 640 /tmp/aule-watch-common.sh /etc/aule/aule-watch-common.sh && install -o aule-admin -g aule-admin -m 750 /tmp/aule-watch.sh /etc/aule/aule-watch.sh"'
# cron lines, in aule-admin's crontab:
# AULE_LIVEKIT_PROBE_URL=https://<project>/
# */5 * * * * /usr/bin/flock -n /home/aule-admin/.local/state/aule/watch.lock /etc/aule/aule-watch.sh 2>&1 | /usr/bin/logger -t aule-watch
```

On the outside host, install the helper in `~/bin/aule-watch-common.sh` (mode
640) and the script in `~/bin/aule-watch-outside.sh` (mode 750), as its cron user,
under the existing `~/.local/state/aule/watch-outside.lock`, with the same
`AULE_LIVEKIT_PROBE_URL` line in that user's crontab. Install the helper
before the script there too. Validate with `bash -n` and compare file checksums;
the next scheduled run exercises the unchanged delivery route. Do not run
`--test` without approval to send that message. Rollback restores the previous
script and helper under the same lock; legacy scripts ignore the new state files.

The shop and the landing's port (8080) is closed by ufw alone, which has no rule
for it; the other two by the origin guard. The outside watch's mail says which.

## Offsite backup

With `AULE_BACKUP_BUCKET` set in `/etc/aule/backup.env`, the primary watch
checks `backup-upload.ok` in the watch state directory. The
[hourly backup](../server/README.md#encrypted-hourly-backups) records the time
only after Cloud Storage accepts the encrypted dump. The time must be valid,
no later than now and less than seven hours old. Check `aule-backup.log`.
On upgrade, let one upload finish before switching the watch.

Without a bucket the primary watch checks `backup-fetch.ok` instead.
The [nightly fetch](../server/README.md#the-home-servers-fetch) must have
finished within 26 hours. The outside watch reads the [verification
result](../server/README.md#offsite-copy-health) from `/var/tmp/aule-backup-health/latest.json`.

The weekly restore check must finish successfully within eight days. Only
`.sql.gz` and `.sql.gz.age` files count toward the local backup check.
