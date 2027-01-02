# Server

What runs on aule-prod outside the containers, kept here so a new server can be set up from the repository. The live copies are in `/etc/aule/` (root-owned; the settings file `aule.env` holds the secrets and is not here).

| File | On the server | What it does |
|---|---|---|
| `aule-compose.sh` | `/etc/aule/aule-compose.sh` | `docker compose` for this repository with the server's settings: `sudo -u aule-admin /etc/aule/aule-compose.sh up -d --build <service>`, or CI's images once `/etc/aule/images.env` is there ([Deploying from CI's images](#deploying-from-cis-images)). The tutor is deployed with `agent-swap`, which ends no session ([Deploying the tutor](#deploying-the-tutor)). It passes the console and the device bridge their own env files once they are there |
| `aule-images.sh` | `/etc/aule/aule-images.sh` | Before a deploy from CI's images: checks each image's signed provenance (this repository's CI, on `main`, from that commit) and pins its digest, without which `aule-compose.sh` pulls and starts none of CI's images ([Verifying CI's images](#verifying-cis-images)) |
| `aule-smoke.sh` | (run from the checkout, `/opt/aule-sw/infra/server/aule-smoke.sh`) | What to run right after a deploy: every service up and answering, the worker on the platform's image, and a name read as a child's name is ([After a deploy](#after-a-deploy)) |
| `aule-tutor-cloud.sh` | `/etc/aule/aule-tutor-cloud.sh` | Deploys the tutor to LiveKit's agent hosting with the commit and the settings of the slot that runs here, and says how it is ([The tutor on LiveKit](#the-tutor-on-livekit)) |
| `install-lk.sh`, `lk.version` | `/usr/local/bin/lk` | Installs LiveKit's CLI for it, pinned by version and sha256 |
| `aule-origin-guard.sh`, `aule-origin-guard.service` | `/etc/aule/aule-origin-guard.sh`, `/etc/systemd/system/aule-origin-guard.service` | Keeps this repository's ports behind the Cloudflare Tunnel (8090, 8092) closed to everyone but this machine, from boot; `--cloudflare` is the way back. The store's port (8080) is ufw's |
| `aule-backup.sh` | `/etc/aule/aule-backup.sh` | Backup of the database every hour, compressed and encrypted with age, and copied to a bucket when one is set; plain `.sql.gz` while no recipients file is set ([Encrypted hourly backups](#encrypted-hourly-backups)) |
| `install-age.sh`, `age.version` | `/usr/local/bin/age`, `age-keygen`, `age-inspect` | Installs the age release the backups use, pinned by version and sha256 ([The pinned age](#the-pinned-age)) |
| `aule-backup-prune.sh` | `/etc/aule/aule-backup-prune.sh` | Keeps the 168 newest backups, seven days, and deletes the rest ([Retention](#retention)) |
| `aule-backup-fetch.sh` | `/etc/aule/aule-backup-fetch.sh` | The one command the home server's backup key runs: its nightly fetch, read-only, and a note of when it finished |
| `pull-backups.py` | (the home server, `~/.local/lib/aule/pull-backups.py`) | Its nightly download of the encrypted dumps from the bucket, with a permission that only reads it ([The home server's copy](#the-home-servers-copy)) |
| `RESTORE.md` | `/etc/aule/RESTORE.md` | How to restore one |
| `aule-restore-check.sh` | `/etc/aule/aule-restore-check.sh` | Weekly restore of a new backup into a temporary database, decrypted with the restore-test key |
| `backup-tests.sh` | (run by hand from a machine with both SSH aliases) | Backup and restore tests across both servers |

Each image carries the commit it is built from ([RELEASING.md](../../RELEASING.md)), so
after any new commit a rebuilt service restarts even when its own code did not change.
Name only the services that changed. The tutor is never named: `agent-swap` deploys it,
with sessions open ([Deploying the tutor](#deploying-the-tutor)). No service named, `up`
rebuilds them all, the tutor's two slots included: only when no session is open.

### Deploying the tutor

The tutor runs in one of two slots of `compose.yaml`, `agent` and `agent-b` (containers
`aule-sw-agent-1` and `aule-sw-agent-b-1`). They are one definition: the same image,
settings and agent name, with the second's health endpoint on port 8082 instead of 8081,
since both listen on the host's network. LiveKit gives each new session to a worker
registered under that name, so while both run, both take sessions.

A worker that is stopped tells LiveKit it is full, refuses every new session and lets each
one in progress end (LiveKit Agents' drain). It stops by itself after its last session, at
once if it has none, or after `DRAIN_SECONDS` in `apps/agent/src/aule_agent/worker.py`
(2 h 15 min: the longest a session can run, 120 minutes, and a margin), closing those
left. `stop_grace_period` (2 h 16 min) is how long Docker waits before it kills it.

With sessions open or not:

```sh
sudo -u aule-admin bash -c 'umask 002; /etc/aule/aule-compose.sh <the -f files of every command here> agent-swap'
```

It takes no argument after `agent-swap`; Compose's own options go before it. In order, it:

1. refuses while both slots run: the one the last swap stopped still drains
   (`docker ps --filter name=aule-sw-agent`). Swap once one of them has stopped;
2. refuses when the two slots, as Compose makes them from the files given, differ in
   more than their names, health ports and image names: a file that gives `agent` a
   setting and not `agent-b`. Neither is printed;
3. pulls the other slot's image (CI's images), or builds it here;
4. runs `python -m aule_agent.worker check` in a one-off container of it: its settings,
   and both safety gates answering. If it fails, nothing has changed;
5. starts it and waits up to three minutes for it to be healthy, that is, registered with
   LiveKit. If it is not, it stops it, and the slot that ran goes on serving;
6. stops the slot that ran, in the background: it takes no new session and stops once its
   last one has ended. Its lines go to the system log, `journalctl -t aule-agent-swap`;
7. while the sessions go to [the tutor on LiveKit](#the-tutor-on-livekit), gives that one the
   commit and the settings of the slot it started.

The command ends there, a minute or two after it started, or about five with the last step. `aule-compose.sh` refuses `up`,
`create` and `restart` that name `agent` or `agent-b`: done in place, they would leave no
worker for a new session until the last one in progress ends. `stop agent` drains the slot
as the swap does, but waits for it. Of the two slots, a stopped one stays stopped through a
reboot, as any service stopped by hand.

After the swap, `aule-smoke.sh` ([After a deploy](#after-a-deploy)) names the slots that
serve: one, or both while the other drains. The [watch](../watch/README.md) reads the
same.

**The way back** is another swap, to the previous commit: with CI's images,

```sh
sudo -u aule-admin env AULE_IMAGE_TAG=<previous commit> bash -c 'umask 002; /etc/aule/aule-compose.sh <the -f files> agent-swap'
```

and building here, the checkout brought back to it, then the swap. While the slot the last
swap stopped still drains, no swap runs. To go back before it has drained, end its
sessions first, which the children on it hear as a dropped session:
`/etc/aule/aule-compose.sh <the -f files> stop --timeout 30 <the draining slot>`, then the
swap.

**Memory.** Each slot has the same limit, `AULE_AGENT_MEMORY` (6g in `aule-compose.sh`). A
worker takes about 900 MB idle and about 110 MB more for each session. One slot runs most of
the time, as one worker did before; while one drains, both run, which is about 900 MB more
than one worker for as long as the drain lasts, and each session where it is. The two limits
together are more than the server has: they bound each slot, not both. Check that
`free -m` leaves at least a gigabyte available before the first swap.

**The first time** on a server that ran a single `agent`:

1. Each file given with `-f` on this server that names `agent` gives `agent-b` the same
   (step 2 above checks it). A YAML anchor keeps them one:

   ```yaml
   services:
     agent: &tutor
       environment:
         AULE_EXAMPLE_SETTING: "1"
     agent-b: *tutor
   ```

2. Nothing listens on port 8082: `ss -ltn 'sport = :8082'` prints its header alone.
3. This `aule-compose.sh` into `/etc/aule/`, the previous copy kept, from the checkout at the
   merged commit: `sudo cp -p /etc/aule/aule-compose.sh /etc/aule/aule-compose.sh.before-agent-swap && sudo cp infra/server/aule-compose.sh /etc/aule/aule-compose.sh`.
4. The swap. `agent`, started before it had a grace period, gets agent-b's from the swap;
   its image predates `DRAIN_SECONDS` and drains for LiveKit's default hour, so a session
   still running an hour after this swap is closed.
5. `aule-smoke.sh`, then the watch from this commit (`infra/watch/README.md`), which reads
   the slots' health checks: the first `agent` had none, and the watch passes over it.

The next deploy swaps back to `agent`, and so on.

### Deploying from CI's images

CI builds the five images (`admin`, `agent`, `device-bridge`, `playground`, `platform`) on
every pull request. On a push to `main`, and only once every other job of CI has passed, it
publishes each as `ghcr.io/meet-aule/aule-<app>`, tagged with the commit's first 12 characters
and with `main`, which moves, and signs its provenance. The 12 characters are the `AULE_COMMIT`
the server's checkout gives and the image reports, in `/healthz` too. A commit whose CI failed
has no images, and the server runs none it has not verified
([Verifying CI's images](#verifying-cis-images)).

The server runs them instead of building once `/etc/aule/images.env` is there, readable by
`aule-admin`. It may stay empty; a line `AULE_IMAGE_REGISTRY=<registry>/<owner>`, unquoted,
pulls from somewhere other than `ghcr.io/meet-aule`. Create it once the images can be pulled
([Access to the images](#access-to-the-images)) and this `aule-compose.sh` is in `/etc/aule/`:

```sh
# Once, as root
install -o root -g aule-admin -m 640 /dev/null /etc/aule/images.env
```

From then on every `aule-compose.sh` command runs the images of the checkout's commit, each at
the digest `aule-images.sh` verified for it, and builds none: it refuses `build` and `--build`,
and `up` or `create` without `--no-build`, since Compose builds an image it cannot pull unless
told not to; and until the commit is verified it refuses `pull`, `up`, `create` and `run`.
Deploying a commit is the checkout brought to it, as before, then:

```sh
sudo -H -u aule-admin bash -c 'umask 002; /etc/aule/aule-images.sh && /etc/aule/aule-compose.sh pull <services> && /etc/aule/aule-compose.sh up -d --no-deps --no-build <services>'
```

`pull` fetches while the services run; `up` then only swaps them. `--no-deps` keeps it to the
services named: without it Compose also recreates postgres, on which the platform and the worker
depend, once `compose.yaml` says something else for it, so the wrapper refuses to start those two
without it ([Changing the database's image](#changing-the-databases-image)). A deploy's rules stay: only
the services that changed, `platform worker` together, the tutor with `agent-swap`
([Deploying the tutor](#deploying-the-tutor)), and `aule-smoke.sh` after. Elsewhere in this page, `up -d --build <service>` becomes this line.
`"commit"` in `curl -s 127.0.0.1:8091/healthz` names the platform's commit, and
`docker inspect -f '{{.Config.Image}}' aule-sw-<service>-1` the image a service runs.

**The way back** is the tag that ran before: note the commit `/healthz` names before deploying.
Its images stay in the registry, and their verified digests in `/var/lib/aule/images/`; the
server's disk does not keep old ones for long, so going back may download them again. Bring
the checkout back to that commit and run the same line, or give the tag for one command (a
commit never verified on this server needs `/etc/aule/aule-images.sh <commit>` first):

```sh
sudo -u aule-admin env AULE_IMAGE_TAG=<previous commit> bash -c 'umask 002; /etc/aule/aule-compose.sh pull <services> && /etc/aule/aule-compose.sh up -d --no-deps --no-build <services>'
```

A later command without `AULE_IMAGE_TAG` runs the checkout's commit again, so for a way back
that lasts, move the checkout back too. Commits merged before CI published images have none,
and those merged before it signed them have no attestation, which `aule-images.sh` refuses:
going back to one of them is a build, as below.

**Building here still works.** Without `/etc/aule/images.env`, or with it moved aside
(`sudo mv /etc/aule/images.env /etc/aule/images.env.off`), every command is what it was:
`up -d --build <services>` builds from the checkout, and the images keep their names of before
(`aule-platform`, `aule-sw-<service>`). It is the way when CI has not published a commit or the
registry does not answer; moving the file back returns to CI's images.

#### Access to the images

GitHub may create a new package as private. These images hold only this public repository's
code (the content is mounted when they run, and no build reads a secret), so the simplest is
to make each of the five packages public once, in its settings on GitHub (Package settings,
Change visibility; the organization must allow public packages). The server then pulls them
without signing in. To keep them private instead, sign `aule-admin` in once with a personal
access token (classic) whose only scope is `read:packages`:

```sh
sudo -H -u aule-admin docker login ghcr.io -u <GitHub user> --password-stdin   # the token, then Ctrl-D
```

Docker keeps it in `/home/aule-admin/.docker/config.json`, and `docker logout ghcr.io` takes
it away. Either way, check from the server before creating `images.env`:
`sudo -u aule-admin docker pull ghcr.io/meet-aule/aule-admin:main`.

#### Verifying CI's images

`/etc/aule/aule-images.sh [<commit>]`, run as `aule-admin`, verifies the five images CI
published for a commit (the checkout's when none is given) and pins them. For each app it reads
the digest the registry gives for the commit's tag, the SHA-256 of the image's manifest, and
asks GitHub's CLI for a provenance attestation of that digest:

```sh
gh attestation verify oci://ghcr.io/meet-aule/aule-<app>@sha256:<digest> \
  --repo meet-aule/aule-sw --signer-workflow meet-aule/aule-sw/.github/workflows/ci.yml \
  --source-ref refs/heads/main --source-digest <the whole commit> --deny-self-hosted-runners
```

It passes only for an image this repository's `ci.yml` built and signed on a push to `main`,
from that very commit, on GitHub's own machines; a tag moved to anything else finds no such
attestation. Once all five pass, the script writes their digests to
`/var/lib/aule/images/<tag>.env`, and `aule-compose.sh` then runs each service as
`<image>:<tag>@sha256:<digest>`: Docker pulls and runs that digest alone, so a tag moved later
changes nothing that runs. Without that file for the tag, or with an image missing from it,
`aule-compose.sh` refuses `pull`, `up`, `create` and `run` with CI's images. CI runs the same
script on each commit right after publishing it (the `published` job of `ci.yml`).

Once, as root, before the first deploy that needs it: GitHub's CLI, from GitHub's own package
repository ([its instructions](https://github.com/cli/cli/blob/trunk/docs/install_linux.md)),
and `docker buildx version` answering (Docker's package `docker-buildx-plugin`). Then the
folder for the digests and the script:

```sh
install -d -o aule-admin -g aule-admin -m 755 /var/lib/aule/images
install -o root -g root -m 755 /opt/aule-sw/infra/server/aule-images.sh /etc/aule/aule-images.sh
```

and `aule-admin`'s `gh` signed in with a token that may read this repository's attestations: a
fine-grained personal access token whose resource owner is `meet-aule`, for this repository
only, with the one permission `Attestations: Read-only`:

```sh
sudo -H -u aule-admin gh auth login --with-token   # the token, then Ctrl-D
sudo -H -u aule-admin /etc/aule/aule-images.sh <a commit CI published and signed>
```

`gh auth logout` takes the token away. While the packages are private, `gh` reads them with
Docker's sign-in above. Install this `aule-compose.sh` in `/etc/aule/` after these steps,
the previous copy kept: once `images.env` is there, it starts none of CI's images unverified.

### Changing the database's image

`compose.yaml` pins postgres's image, and Dependabot moves the pin. A deploy leaves the database
as it runs. To move it, with no session open and `/etc/aule/aule-backup.sh` just run, name it:

```sh
sudo -u aule-admin bash -c 'umask 002; /etc/aule/aule-compose.sh pull postgres && /etc/aule/aule-compose.sh up -d --no-deps --no-build postgres'
```

An image on another Debian can sort text in another order, which indexes made before do not
follow: a search can then miss a row, and a unique index let a second one in. Compare the two
versions, and if they differ rebuild the indexes before saying the new version is right, which
by itself only silences the warning:

```sql
select datcollversion, pg_database_collation_actual_version(oid) from pg_database where datname = 'aule';
reindex database aule;
alter database aule refresh collation version;
```

If the image brings a newer pgvector (`select extversion from pg_extension where extname = 'vector'`
against `pg_available_extensions`), read its upgrade notes, then `alter extension vector update;`.

### Before a restart

This repository's tests read a frozen public copy of the bank
(`scripts/prepare-test-content.sh`). The package production loads is in
`meet-aule/aule-content`, whose CI runs this repository's checks on it: `check-content`,
the bank's speech test, and every answer the bank waits for graded as a session grades it
(`apps/platform/src/engine/bank_answers.rs`). A change to `engine/` or `apps/platform` meets
that package only there. So, right after merging to `main` and while the images build, from
a machine that can reach aule-content:

```sh
gh workflow run Check -R meet-aule/aule-content --ref main
gh run list -R meet-aule/aule-content --workflow Check --event workflow_dispatch --limit 1
```

Restart nothing until that run has passed. The same check also runs there every day, against
this repository's `main` as it is then.

### After a deploy

```sh
sudo -u aule-admin env AULE_LIVEKIT_PROBE_URL='https://<project>/' \
  bash /opt/aule-sw/infra/server/aule-smoke.sh '<a name that must be refused>'
```

`aule-smoke.sh` says, a line for each, that the platform answers with its model, LiveKit and
embeddings, that the worker runs the platform's image, that the session page, the team's
console, the voice agent, LiveKit, the device bridge, the database and the public page answer,
and that the readers of a child's name read a name. LiveKit is probed at
`AULE_LIVEKIT_PROBE_URL`, the HTTPS origin of the project the platform uses
([LiveKit Cloud](#using-livekit-cloud-for-rooms)); without it that line fails. A service that
has just started gets a minute. It exits 0 only when no line says `FAIL`.

It only reads: it starts nothing, makes no profile and mails nobody, so it can be run at any
time, with sessions open. The name is read by the platform's own code in its container
(`aule-platform check-names`), with both readers: an ordinary name must be kept and the name
given on the command line refused. Each run asks the two providers about those two names,
which costs under one cent. Neither name is printed, and none is kept in this repository:
give the one that must be refused when you run it.

### Content releases

Install the approved `packages/pe-mathematics` directory from a specific
`aule-content` commit in an immutable directory named for that commit under
`/opt/aule-content/`. Run the target build's `aule-platform check-content`
against the package. Point `/opt/aule-content/current` to the approved directory
and start `platform worker playground` once the open session count is zero.
The installed wrapper resolves the link and Compose mounts that revision
read-only. The tutor checks the board's maps against the same package: when `maps/maps.json`
changed, run `aule-compose.sh agent-swap` too. The platform logs the content version on startup.
To revert the bank, point the link back to the previous revision and start the
same services again. Skill imports upsert existing IDs and keep their history.

The alerts are in `infra/watch`.

## Daily operations handoff

In the team's private operations notes, record the primary operator, the
alternate who can take over, their coverage times, and who to contact if a
check fails or either operator lacks access. At each handoff, record the UTC
time, failed checks, who owns the next action and when they will check again.
Keep names, contact details and access information in the private notes.

| Check | What the incoming operator verifies |
|---|---|
| Open tutoring sessions | Open **En vivo** in the team console and refresh. Record the count only. Before restarting a tutoring service, confirm `select count(*) from sessions where status <> 'ended'` is zero. Defer the restart if the result is unavailable or positive. The tutor itself needs no such wait: `agent-swap` ends no session ([Deploying the tutor](#deploying-the-tutor)). |
| Inside and outside observations | With existing read access, check the contents and modification time of `~/.local/state/aule/watch.failing.observed` on the primary as the watch user and `~/.local/state/aule/watch-outside.failing.observed` on the outside host as its watch user. Both update every five minutes. A fresh blank observation means its checks passed. Escalate a stale or missing observation or a named failure using the [watch guide](../watch/README.md). |
| Restore and offsite copy | Check `/home/aule-admin/.local/state/aule/restore.ok` for a [weekly restore](#weekly-restore) within eight days. The [offsite backup](../watch/README.md#offsite-backup) needs a successful bucket upload within seven hours or, for servers without a bucket, a home fetch within 26 hours. |

For the handoff rehearsal, the alternate runs
`bash infra/server/test-restore-check.sh` from the repository root on a
disposable Linux host with Docker. CI runs the same command in **Platform
(Rust) → Restore a synthetic backup and reject invalid SQL**. The fixture
creates a synthetic pgvector database, restores it, then checks that invalid
SQL removes the success stamp and both runs clean up their test containers.
Record the operator, date, commit and result privately after the alternate
completes the rehearsal. A green CI run records the automated exercise.

## Team console

The team's console (`apps/admin`, compose service `admin`) answers at
https://admin.meetaule.com through its Cloudflare Worker (`infra/edge`), on port
8092.

- **Its own env file**, `/etc/aule/admin.env` (owned by root, group
  `aule-admin`, mode 640), holds `ADMIN_EDGE_SECRET=`, the same value as the
  Worker's `EDGE_SECRET` (`openssl rand -hex 32`). No other service reads it,
  and `aule.env` is not touched. Only once it is there does `aule-compose.sh`
  set `AULE_ADMIN_HOST=0.0.0.0` so the Worker can reach the console; until then
  it listens on loopback. With the secret, the console gives every request
  without it the same 404, except `/healthz` from this machine, and it does not
  start on a public address without one.
- **The origin firewall.** The console (8092) and the playground (8090) are
  reached through the Cloudflare Tunnel alone (`infra/edge/README.md`, «The
  way to the server»): its connectors on this machine hand what they carry to
  those ports on the loopback address, so nothing from outside has a reason
  to arrive at them. `aule-origin-guard.sh` gives each port one jump from raw
  `PREROUTING` to `AULE_LOCAL`, a chain of its own that lets in this machine
  and drops everything else, for IPv4 and IPv6.
  `aule-origin-guard.service` runs it at boot before Docker, so each port is
  closed before anything listens there. It can run any number of times. From
  outside, `curl -m 5 http://<server>:8092/healthz` must time out, and so must
  8090, from a Cloudflare address too; the outside watch asks both, and the
  store's 8080, every five minutes (`infra/watch`).
- **Who owns what there.** Since 2026-11-30 the store keeps nothing in the
  firewall: its `deploy/origin-firewall.sh` is gone from its repository, its
  unit and its weekly `aule-origin-firewall.timer` from this server (the two
  unit files are kept in `/etc/aule/retired`), and its port's jump from the
  raw table. Its port (8080) is closed by ufw alone, which
  has no rule for it: the store listens on the host's network, so ufw's
  default, deny incoming, covers it, and this machine's own address, where the
  tunnel's connectors call, is always let in. The guard never names that
  port; the outside watch asks it with the other two.
- **Cloudflare's ranges.** The chain `AULE_ORIGIN` and the two ipsets it lets
  in (`cf4`, `cf6`) are the guard's own and are for the way back alone.
  Nothing else makes or refreshes them, and a reboot takes them away: at boot
  the guard makes `AULE_LOCAL` and nothing more, needing neither the network
  nor ipset. `--cloudflare` fills both sets itself, every time, before any
  port points at the chain. It takes the lists Cloudflare publishes
  (`https://www.cloudflare.com/ips-v4` and `ips-v6`) when both can be fetched
  and every line reads as a network of its family, no wider than Cloudflare
  has ever published; otherwise the list kept in the script, with its date,
  for both. A set in use is swapped whole and never emptied. When Cloudflare
  changes its ranges, update the kept list and its date.
- **What ufw has to let in.** ufw is read after the raw table, and the guard
  reads it and never changes it. In tunnel-only running ufw's rules for these
  ports decide nothing, since the raw table has already dropped everything
  from outside; in the way back they are the second door. ufw has a rule for
  each of Cloudflare's ranges on 8090, and since 2026-11-30 none for 8092: the
  one it had let anyone in, behind the raw chain, and was taken out. So as the
  server stands, the way back reaches the page and not the team's console, and
  the guard says so. To have the console in it too, give 8092 what 8090 has,
  for Cloudflare's ranges and nobody else:

  ```sh
  for list in ips-v4 ips-v6; do
    curl -fsS "https://www.cloudflare.com/$list" | while read -r range || [ -n "$range" ]; do
      sudo ufw allow proto tcp from "$range" to any port 8092 comment 'Aule team console: Cloudflare only, behind the raw chain'
    done
  done
  ```

  Never a rule without a source for these ports: the raw chain would be all
  that stood between the port and everyone, and it is not there until the
  guard has run. Keep the rules for as long as the way back is kept; to take
  them out, `sudo ufw status numbered`, then `sudo ufw delete <number>` from
  the highest down. ssh is not the guard's and stays as it is.
- **The way back.** `sudo /etc/aule/aule-origin-guard.sh --cloudflare` lets
  Cloudflare's addresses reach both ports as before the tunnel, on a
  machine that has just booted too; it lasts until the guard is run without
  the argument, or the next boot. It is the server's half of going back to the
  earlier way when the tunnel fails; the Workers' half is in
  `infra/edge/README.md`, «The way back». It ends by saying what it left:

  ```
  origin guard: Cloudflare's ranges: 15 IPv4 and 7 IPv6, from the network
  origin guard: raw table: tcp 8090 8092 let in this machine and those ranges, for IPv4 and IPv6, until the next run without --cloudflare or the next boot
  origin guard: 8090: ufw has a rule for 22 of the 22 ranges: open to Cloudflare
  origin guard: 8092: ufw has a rule for 0 of the 22 ranges: still closed to Cloudflare (README.md, «What ufw has to let in»)
  ```

  The first line says «from the list kept in this script» when Cloudflare's
  own could not be fetched or used. A port is open to Cloudflare only where
  both tables say so: «0 of the 22» is a port ufw still closes, and a number
  in between is a port open to those ranges only. If the sets cannot be
  filled (no ipset, not root), no rule is changed, it says so and exits 1:
  no port is pointed at a chain that lets in this machine alone under
  Cloudflare's name. If it stops on an error before those lines, what it had
  done stays, and no port is open to more than Cloudflare: run it again, or
  without the argument. `sudo /etc/aule/aule-origin-guard.sh` closes the ports
  again and says «tunnel only». The store's port has its own way back, in ufw
  (the store's `deploy/README.md`).
- **Rehearsing it.** With the Workers left as they are, every request still
  comes through the tunnel, so opening and closing the raw table for a few
  minutes carries no family's traffic another way:

  ```sh
  sudo /etc/aule/aule-origin-guard.sh --cloudflare    # the lines above
  sudo iptables -t raw -S PREROUTING | grep AULE_     # two jumps to AULE_ORIGIN, none to AULE_LOCAL (ip6tables too)
  sudo iptables -t raw -S AULE_ORIGIN                 # the cf4 set and 127.0.0.0/8 return, then DROP
  sudo ipset list cf4 | grep -c /                     # 15 (cf6: 7)
  sudo ipset test cf4 173.245.48.1                    # is in set: an address of Cloudflare's
  sudo ipset test cf4 <the address you come from>     # is NOT in set
  curl -m 5 http://<server>:8090/session/healthz      # from outside: still times out, and so does 8092
  sudo /etc/aule/aule-origin-guard.sh                 # «tunnel only»
  sudo iptables -t raw -S PREROUTING | grep AULE_     # two jumps to AULE_LOCAL, none to AULE_ORIGIN
  ```

  The pages, a session and the console answer throughout, and the outside
  watch stays quiet: no port answers anyone who is not Cloudflare at any
  moment.
- **Two connectors.** The tunnel is the only way in, so two `cloudflared`
  processes run on this machine with the same token: Cloudflare allows up to
  25 replicas of a tunnel, each holding four connections, and sends a request
  to another when one does not answer. On one machine the second covers a
  restart or a crash of the first, not the machine or its network. It is the
  same container as the first under another name, with a metrics address of
  its own:

  ```sh
  docker run -d --name aule-tunnel-2 --network host --restart unless-stopped \
    --user 65532:65532 --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 192m --pids-limit 96 \
    -v /etc/aule/mobile-tunnel/connector.token:/run/secrets/connector:ro \
    <the image of the first, by its digest> \
    tunnel --no-autoupdate --loglevel warn --metrics 127.0.0.1:<a free port> run --token-file /run/secrets/connector
  ```

  `curl -s 127.0.0.1:<that port>/metrics | grep ha_connections` says 4 once it
  is up, and the tunnel's page in Cloudflare lists two connectors. The watch
  checks it from its next run (`infra/watch`). Update them one at a time.
- **The secret stays.** Through the tunnel every request arrives from this
  machine's own address, so where a request comes from says nothing about who
  sent it. The console starts with no `ADMIN_EDGE_SECRET` when `ADMIN_HOST` is
  a loopback address, which is for local work only: on this server, without
  the secret it would answer whatever comes through the tunnel and count every
  client as one in its sign-in limits. Closing the ports, or having the
  console listen on loopback, never takes the secret away.

```sh
# Once, as root
install -o root -g root -m 750 infra/server/aule-origin-guard.sh /etc/aule/aule-origin-guard.sh
install -o root -g root -m 644 infra/server/aule-origin-guard.service /etc/systemd/system/aule-origin-guard.service
systemctl daemon-reload && systemctl enable --now aule-origin-guard.service
```

It keeps no tutoring state, so it can be rebuilt on its own at any time, with
sessions open (pull and build under `umask 002`, as for every service):

```sh
sudo -u aule-admin bash -c 'umask 002; /etc/aule/aule-compose.sh up -d --build --no-deps admin'
```

A restart signs the team out, and also clears its sign-in limits for a team
member locked out by them. The playground still restarts only when no session
is open (`select count(*) from sessions where status <> 'ended'` is 0): the
console's «En vivo» page says so in one line, «Ninguna sesión abierta: se puede
desplegar.».

**Taking someone off the team.** The team is `AULE_ADMIN_EMAILS` in
`/etc/aule/aule.env`, which the console and the platform each read when they
start. Take the address out, then restart the console alone, with sessions
open:

```sh
sudo -u aule-admin bash -c 'umask 002; /etc/aule/aule-compose.sh up -d --no-deps --no-build admin'
```

That alone shuts them out at once: the console sends them no code, refuses
their passkeys even while the platform still counts them as the team (it
checks the address the platform names), and its restart signs the whole team
out, ending every platform session it held. Restart the platform and its
worker at the next moment with no session open, so that the platform's own list
and its Staff check agree; `--no-deps`, since postgres reads the same file and
would otherwise be recreated:

```sh
sudo -u aule-admin bash -c 'umask 002; /etc/aule/aule-compose.sh up -d --no-deps --no-build platform worker'
```

Their passkeys stay stored and open nothing. To delete them, and every session
they opened, at any time:

```sh
docker exec -i aule-sw-postgres-1 sh -c 'psql -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
delete from team_passkeys where guardian_id = (select id from guardians where email = '<address>');
SQL
```

The first deploy goes in this order:

1. this `aule-compose.sh` into `/etc/aule/`, the previous copy kept;
2. the platform and its worker, with no session open: the console needs their
   routes for the team, and against an older platform it signs nobody in and
   shows wrong pages;
3. the origin guard, then the console's env file;
4. the console, checked on loopback (`/healthz`);
5. the Worker, with its two secrets (`infra/edge/README.md`);
6. a sign-in with a team address;
7. the watch's new checks (`infra/watch/README.md`);
8. only then, with no session open, the playground without its old panel.

Until step 8, no playground rebuild: built from a checkout with the console in
it, the playground loses the old panel at once. Rolling the platform back takes
the console down with it, since the console needs the platform's routes for
the team.

## Device bridge

The device bridge (`apps/device-bridge`, compose service `device-bridge`, container `aule-sw-device-bridge-1`) joins an Aule device to its session's LiveKit room. Devices reach it at `wss://device.meetaule.com/v1/` through its Cloudflare Worker and the tunnel (`infra/edge/README.md`, «Devices»), and reach the platform's device routes the same way.

- **Loopback only.** Its address is fixed in `compose.yaml`, `127.0.0.1:8095`, over whatever its env file says, and it publishes no port. The tunnel's connector reaches it there, as it reaches the others. Nothing from outside can reach a loopback address, so the origin guard does not name 8095 and has no way back for it: the guard is for the ports that once listened on every interface for Cloudflare.
- **Its own env file, and none of the shared one.** `aule.env` holds LiveKit's key and secret, which the bridge refuses to start with: it joins each room with the device's own token. It reads only `/etc/aule/device-bridge.env` (owned by root, group `aule-admin`, mode 640), which holds `AULE_DEVICE_EDGE_SECRET=`, the same value as the devices' Worker's `EDGE_SECRET` and as `AULE_DEVICE_EDGE_SECRET` in `aule.env`. `aule-compose.sh` passes the file once it is there. With the secret, the bridge answers a socket without it with a 404, as the platform's device routes do; `/healthz` stays open to this machine's own check.
- **It asks the platform.** Before it joins a device to a room it asks the platform on `127.0.0.1:8091` whether the token's session is still open (`GET /ota/session/check`, with the edge secret), and refuses the socket if it is over (410) or if the platform does not answer (503). So it needs the platform running to take a device, and a platform from before this check answers 404, which the bridge also refuses: deploy the platform first, then the bridge.
- **Health and logs.** Its health check asks `/healthz` every 30 s (its image has Python and neither wget nor curl). Its logs are capped like every service's (10 MB, three files) and carry a connection id, durations, byte counts, turns and kinds of error, never a token, audio or words. The server's watch checks its container's health and `https://device.meetaule.com/healthz`, which only answers when the Worker, the tunnel and the bridge all work (`infra/watch`).
- **Restarting it** ends the devices' sessions in progress (each device's room waits 120 s for it to come back). Rebuild it alone, with no device session open; it needs no other service to restart:

```sh
sudo -u aule-admin bash -c 'umask 002; /etc/aule/aule-compose.sh up -d --build --no-deps device-bridge'
```

The first deploy goes in this order:

1. the two Workers VPC services, then the devices' Worker without its secret, which answers 503 and forwards nothing (`infra/edge/README.md`, «Devices»);
2. `/etc/aule/device-bridge.env` with `AULE_DEVICE_EDGE_SECRET=$(openssl rand -hex 32)`, mode 640, and this `aule-compose.sh` into `/etc/aule/`, the previous copy kept;
3. the bridge: `up -d --build --no-deps device-bridge`, then `docker inspect -f '{{.State.Health.Status}}' aule-sw-device-bridge-1` is `healthy` and `curl -s 127.0.0.1:8095/healthz` names this commit;
4. the same secret as `AULE_DEVICE_EDGE_SECRET` in `aule.env`, with `AULE_DEVICE_WEBSOCKET_URL=wss://device.meetaule.com/v1/`, then the platform and its worker restarted with no session open (`--no-deps --no-build platform worker`);
5. the Worker's secret, `wrangler secret put EDGE_SECRET -c wrangler.device.jsonc`, and the checks from outside;
6. the watch's two new checks (`infra/watch/README.md`).

The way back: `/etc/aule/aule-compose.sh stop device-bridge` takes devices' voice off (nothing else uses it); taking `AULE_DEVICE_WEBSOCKET_URL` out of `aule.env` and restarting the platform stops naming it to devices. Taking `AULE_DEVICE_EDGE_SECRET` out of both files (and restarting both) stops asking for the secret.

## Encrypted hourly backups

`aule-backup.sh` runs every hour, at a random moment of the five minutes after
:25 (the `sleep` in its crontab line, at the end of [Weekly restore](#weekly-restore)),
and at the lowest CPU and disk priority. It streams `pg_dump | gzip | age` into
`aule-<stamp>.sql.gz.age.part` and renames it `aule-<stamp>.sql.gz.age` when
whole, with its `.sha256` beside it. Only encrypted data reaches disk. Each
configured destination keeps [seven days of backups](#retention).

Its settings are in `/etc/aule/backup.env` (root, group `aule-admin`, mode 640),
read the way `aule-compose.sh` reads `images.env`: the last line of each name.

```
AULE_BACKUP_RECIPIENTS=/etc/aule/backup-recipients.txt
AULE_RESTORE_IDENTITY=/etc/aule/backup-restore-test.key
AULE_BACKUP_BUCKET=gs://<bucket>
```

- `AULE_BACKUP_RECIPIENTS` names a file of post-quantum age public keys
  (`age1pq1…`, hybrid ML-KEM-768 + X25519), one a line, `#` comments allowed:
  the founders' offline key, whose private half is never on a server, and the
  restore-test key. Each dump is encrypted to both, and either opens it. Every
  key must be post-quantum, so that a copy taken off the server today cannot
  be opened by a quantum computer later; age refuses to mix them with classic
  keys (`age1…` without `pq1`). Named but missing, unreadable, with fewer
  than two keys, with post-quantum and classic keys mixed, or with post-quantum
  keys and an age older than 1.3 ([The pinned age](#the-pinned-age)), the
  backup stops before it reads the database and the log says why: there is no
  plaintext dump in its place. Not named, or with no settings file, the dump
  is a plain `aule-<stamp>.sql.gz` as before the encryption, and the log has
  one warning line for it. That is for a server not set up yet.
- `AULE_RESTORE_IDENTITY` names the restore-test key's private half, which
  only the [weekly restore](#weekly-restore) reads. Root's, group `aule-admin`,
  mode 640: the check refuses a key others can read or the group can write.
- `AULE_BACKUP_BUCKET`, optional: each new encrypted dump is also copied to
  `<bucket>/YYYY-MM-DD/aule-<stamp>.sql.gz.age` as the machine's own service
  account (no key file), in one create through Cloud Storage's JSON API with
  `ifGenerationMatch=0`, so an object already there is never replaced.
  (`gcloud storage cp` reads the object first, and a machine that may only
  create objects is refused that read.) The machine may only create objects there, and the bucket deletes
  them after seven days; both are set in the private infrastructure
  repository, not here. A copy that fails is logged as `upload FAILED` and
  ends the run with an error, after the dump is kept and pruned here as
  always; the next hour's dump is copied on its own, and the failed one is not
  tried again. An unencrypted dump is never copied (`upload refused`).

To set it up, as root on the server, with the scripts and `age.version` copied
to /tmp. Install the watch that counts a `.sql.gz.age` as a backup
(`infra/watch`) first, or it alerts seven hours after the last plain dump:

```sh
# The pinned age, checked against its sha256; Debian's is too old (The pinned age)
bash /tmp/install-age.sh
install -o root -g aule-admin -m 750 /tmp/aule-backup-prune.sh /etc/aule/aule-backup-prune.sh
install -o root -g aule-admin -m 750 /tmp/aule-restore-check.sh /etc/aule/aule-restore-check.sh
cp -p /etc/aule/aule-backup.sh /etc/aule/aule-backup.sh.before-encryption
install -o root -g aule-admin -m 750 /tmp/aule-backup.sh /etc/aule/aule-backup.sh
# The restore-test key, post-quantum as age-keygen makes them from 1.4 on;
# the last command prints its public half, age1pq1…
age-keygen -o /etc/aule/backup-restore-test.key
chown root:aule-admin /etc/aule/backup-restore-test.key
chmod 640 /etc/aule/backup-restore-test.key
age-keygen -y /etc/aule/backup-restore-test.key
```

Put that public key and the founders' in `/etc/aule/backup-recipients.txt`
(root, mode 644), and write `backup.env`. The founders' key is post-quantum
too, made on their offline machine with age 1.3 or newer: `age-keygen` from
1.4 on (`age-keygen -pq` in 1.3), and `age-keygen -y` prints its public half,
which starts with `age1pq1`. A classic founders' key made before cannot stay
beside it. Then, as `aule-admin`, make one backup and test it: the first must
write a `.sql.gz.age` with no warning, the second end with `PASS`.

```sh
sudo -u aule-admin /etc/aule/aule-backup.sh
sudo -u aule-admin /etc/aule/aule-restore-check.sh
```

Change the backup's crontab line to the hourly one below, and have the founders
open one dump with their key, away from the server (RESTORE.md). Set the
bucket last. Check the next `uploaded:` line in `aule-backup.log` and the epoch
in `/home/aule-admin/.local/state/aule/backup-upload.ok`. Removing
`AULE_BACKUP_RECIPIENTS` goes back to plain dumps; the restore check, the prune
and the home server's copy take both.

Test without a server, a database or a bucket, on Linux with the pinned age
installed (its `age-keygen` makes the post-quantum keys the tests expect):

```sh
python3 -m unittest discover -s infra/server -p 'test_backup.py' -v
```

### The pinned age

The server, CI and the private infrastructure repository's machines run one
age release, the official Linux amd64 build: `age.version` holds its version
and the sha256 of its archive, and `install-age.sh` downloads it from age's
GitHub release, refuses it unless the sha256 is that one, and installs `age`,
`age-keygen` and `age-inspect` in `/usr/local/bin`, first in the backup's
`PATH` (aule-admin's crontab, [Weekly restore](#weekly-restore)). Debian 13
ships age 1.2.1, which cannot encrypt to post-quantum keys. If an earlier
version of these steps installed it, remove it (`apt-get remove --yes age`)
so that `age` is the pinned one for everyone. `age.version` says how its sha256
was verified: the digest GitHub records for the archive, and the release's
Sigsum proof, a transparency log's record that age's own key signed it.

Each week `.github/workflows/age-release.yml` compares the pin with age's
latest release, and when that is newer opens an issue titled
`age X.Y.Z is out: bump the pin here and in the infra repo`. To move the pin:

1. Read the release notes for changes to keys, recipients or the command line.
2. Download `age-vX.Y.Z-linux-amd64.tar.gz` and its `.proof` from the release,
   check the proof as age's `SIGSUM.md` shows (`sigsum-verify` with age's keys
   and the policy it names), and take the archive's sha256.
3. Put the version and the sha256 in `age.version`, with the date of the check
   in its comment. CI installs it and runs the backup tests and the restore
   check with it.
4. Move the private infrastructure repository's pin to the same two values.
5. Once merged, run `install-age.sh` on the server (with `age.version` beside
   it), then `backup-tests.sh` from a machine with both SSH aliases: its first
   check is that the server's age is the pinned one.

Dumps encrypted to classic keys, made before the keys were post-quantum, are
pruned within seven days, here, on the home server and in the bucket: keep the
classic founders' key until then to open them, then destroy it.

## The home server's copy

With a bucket, the home server takes the dumps from it every night and has no
way into this server. `pull-backups.py` signs a token of ten minutes with a key
made there, which never leaves it, and trades it for a Google token of an hour
that can only list and read the bucket (Workload Identity Federation, so no
service account key; the private infrastructure repository holds the provider,
the key's public half and the permission). It downloads the encrypted dumps it
does not have yet. One gets its name only if its size and MD5 are the bucket's
and it starts as an age file, and its SHA-256 goes beside it for the
[health check](#offsite-copy-health). It writes nothing to the bucket.

Install it as the pull user, on the home server:

```sh
umask 077; mkdir -p ~/.config/aule ~/.local/lib/aule
install -m 750 pull-backups.py ~/.local/lib/aule/
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out ~/.config/aule/backup-pull.key
# The public half, for the provider
~/.local/lib/aule/pull-backups.py public-key ~/.config/aule/backup-pull.key
```

`~/.config/aule/backup-pull.json`, mode 600, says where and as whom:

```json
{
  "bucket": "<bucket, without gs://>",
  "audience": "//iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>",
  "issuer": "<the provider's issuer>",
  "subject": "<the subject its condition names>",
  "key": "/home/<pull user>/.config/aule/backup-pull.key",
  "key_id": "<kid of the public half>"
}
```

and `~/bin/pull-aule-backups.sh`, which the nightly wrapper calls, runs it:

```sh
exec python3 "$HOME/.local/lib/aule/pull-backups.py" \
  "$HOME/.config/aule/backup-pull.json" "$HOME/respaldos/aule-sw"
```

A line `refused: 400` in the log is the token (the key, its id, the issuer, the
subject or the clock), and `refused: 403` the permission on the bucket. To cut
the home server off, delete the provider or the permission.

Test without an account or a network:

```sh
python3 -m unittest discover -s infra/server -p 'test_pull_backups.py' -v
```

## The home server's fetch

For a server without a bucket. The home server copies the backups to itself
every night ([Offsite copy health](#offsite-copy-health)): rsync over SSH, as `aule-admin`,
with a key of its own that can do one thing. Its line in
`/home/aule-admin/.ssh/authorized_keys` ties it to one command and takes
everything else away (`restrict`: no terminal, no forwarding):

```
command="/etc/aule/aule-backup-fetch.sh",restrict ssh-ed25519 <the key> <a comment>
```

`aule-backup-fetch.sh` starts `/usr/bin/rrsync -ro /var/lib/aule/backups/aule-sw`,
which is what the key was tied to before it: rrsync still decides what the key
may ask for, so it reads the backup folder and nothing else, and writes nowhere.
The script takes no argument and gives rrsync nothing of the client's; both
paths are written in it. It then notes the time, as one epoch and nothing else,
in `/home/aule-admin/.local/state/aule/backup-fetch.ok` (mode 600, in a folder
only `aule-admin` enters), and only for a fetch that ran:

- rsync asked to read and ended without an error. A request rrsync refused (a
  write, a path outside the folder, a command that is not rsync) or a fetch cut
  off halfway leaves the earlier time as it was.
- Not a connection test (`ssh … true`, which rrsync answers with success) and
  not a dry run (`rsync -n`): neither copies anything.
- The time is written after the fetch has ended, and the script ends with
  rsync's own result. If it cannot be written (no folder, a full disk), the
  fetch has already worked and the client hears nothing of it.

The home server is also what watches this server from outside, and when it is
off nothing there can say so. A night without a fetch is the one sign of it
that reaches this server, so the watch here reads that time and mails the team
when it is 26 hours old or missing (`infra/watch`). It learns of it up to 26
hours late, since the fetch is nightly.

Install the script first and check it as the user the key logs in as, then
change the key's one line, keeping the file as it was:

```sh
# On the server, with the script copied to /tmp
sudo install -o root -g aule-admin -m 750 /tmp/aule-backup-fetch.sh /etc/aule/aule-backup-fetch.sh
# 0, and no time is written: rrsync answers a connection test, which is not a fetch
sudo -u aule-admin env SSH_ORIGINAL_COMMAND=true /etc/aule/aule-backup-fetch.sh; echo $?
sudo -u aule-admin cp -p /home/aule-admin/.ssh/authorized_keys /home/aule-admin/.ssh/authorized_keys.before-fetch-note
sudo -u aule-admin sed -i 's|^command="/usr/bin/rrsync -ro /var/lib/aule/backups/aule-sw",restrict |command="/etc/aule/aule-backup-fetch.sh",restrict |' /home/aule-admin/.ssh/authorized_keys
# 1: the key's line, and only it, names the script
sudo grep -c '^command="/etc/aule/aule-backup-fetch.sh",restrict ' /home/aule-admin/.ssh/authorized_keys
```

Then run the nightly copy once from the home server (`~/bin/aule-offsite-backup.sh`,
as its pull user). It must end as before, and here
`sudo cat /home/aule-admin/.local/state/aule/backup-fetch.ok` must hold the
time it ended (`date -d @<that number>`). Install the watch that reads it only
after that, or its check alerts from the first run.

To go back, put the previous watch back first (or it alerts 26 hours after the
last noted fetch), then the key's line:

```sh
sudo -u aule-admin sed -i 's|^command="/etc/aule/aule-backup-fetch.sh",restrict |command="/usr/bin/rrsync -ro /var/lib/aule/backups/aule-sw",restrict |' /home/aule-admin/.ssh/authorized_keys
```

The script and the noted time can stay: nothing else reads them.

Test without a server or a key (the fetch with a real rsync runs where `rrsync`
is installed):

```sh
python3 -m unittest discover -s infra/server -p 'test_backup_fetch.py' -v
```

## Offsite copy health

On the offsite host, install the same `offsite-health.py` in both the existing
pull and watch users' `~/.local/lib/aule/` (mode 750), and `aule-offsite-backup.sh`
in the pull user's `~/bin/` (mode 750). No root installation or new privilege is
needed. The wrapper creates `/var/tmp/aule-backup-health`, owned by `aule-agent`,
mode 755. Publisher and reader verify ownership and reject writable or symlinked
status directories. It holds only
`latest.json`, mode 644: a boolean and two timestamps. Keep the backup directory
and SSH credentials' permissions unchanged. Install `aule-backup-prune.sh` in the
pull user's `~/.local/lib/aule/` too (mode 750): after a pull that worked, the
wrapper keeps the same 168 newest dumps there as on the server ([Retention](#retention)).
`~/bin/pull-aule-backups.sh` is the copy itself, [from the
bucket](#the-home-servers-copy) or, without one, [from the
server](#the-home-servers-fetch).

Replace the existing nightly cron command with `~/bin/aule-offsite-backup.sh`,
keeping its schedule and log. The wrapper locks concurrent runs, calls the
existing `~/bin/pull-aule-backups.sh`, then verifies the newest backup file's
SHA-256 and source age before atomically publishing health. Run the publisher
once after a successful copy before updating the external watch, to avoid a
missing-status alert during installation. No mail is sent by the publisher.

This check proves copy integrity and freshness of the newest dump, `.sql.gz` or
`.sql.gz.age`. It does not restore a database, and cannot read an encrypted
one: the home server holds the ciphertext and no key to it.

## Retention

Each server keeps the 168 newest backups, seven days at one an hour; the owner
wants no more. Every gpg-encrypted backup made before (`*.sql.gz.gpg` and their
`.sha256`) was deleted from the server on 2026-12-04, and nothing reads or makes
them any more.

`aule-backup.sh` calls `aule-backup-prune.sh` after each dump, with
`BACKUP_KEEP_COUNT` (default 168, set in the crontab line to change it) and the
dump it just wrote. The nightly wrapper on the home server calls the same script
with 168 after a pull that worked. The script:

- orders dumps by the UTC stamp in their name, `aule-<stamp>.sql.gz.age`,
  `aule-<stamp>.sql.gz` and the older `capricorn-<stamp>.sql.gz` alike, not by
  modification time (the plain dumps made before the encryption are the
  oldest, and are gone seven days after it starts);
- counts only a dump with its `.sha256` beside it, and deletes nothing while
  fewer than the count exist, so a server that stops making backups keeps the
  last ones it made (the 14-day age limit it replaces would have deleted them);
- deletes older dumps with their `.sha256`, then the day folders left empty;
- never deletes the dump just written, nor any other file (a `.part` being
  written stays, and so does its folder);
- refuses a count below 1.

Install it before the backup script that calls it
([Encrypted hourly backups](#encrypted-hourly-backups)). On the home server,
install the script and the new `aule-offsite-backup.sh`
([Offsite copy health](#offsite-copy-health)); the next nightly pull trims the
copy there. The gpg-encrypted copies the home server may still hold are not
dumps the script counts or deletes; remove them once, as the pull user:

```sh
find ~/respaldos/aule-sw -mindepth 2 -maxdepth 2 -type f \( -name '*.sql.gz.gpg' -o -name '*.sql.gz.gpg.sha256' \) -delete
find ~/respaldos/aule-sw -mindepth 1 -maxdepth 1 -type d -empty -delete
```

Test without a server (synthetic folders):

```sh
python3 -m unittest discover -s infra/server -p 'test_backup_prune.py' -v
```

## Weekly restore

Backups are encrypted with age once the recipients file is set
([Encrypted hourly backups](#encrypted-hourly-backups)); until then they are
gzip without encryption, and anyone who can read one can read the database.
Backup files are mode 600 and directories 700 on both hosts. SSH still encrypts
the offsite transfer. Do not make backup directories web-accessible.

Install `aule-restore-check.sh` as `/etc/aule/aule-restore-check.sh`, mode 750,
owned by the existing backup operator. Run it once successfully before enabling
the watch check. Schedule Sundays at 07:10 in the server's current timezone:

```cron
10 7 * * 0 /usr/bin/timeout --kill-after=30s 20m /etc/aule/aule-restore-check.sh >> /home/aule-admin/.local/state/aule/restore.log 2>&1
```

It verifies a primary backup younger than seven hours and its `.sha256`. An
encrypted one (`.sql.gz.age`) is decrypted with the restore-test key that
`AULE_RESTORE_IDENTITY` names, in a pipe: no plaintext file is written, and no
key, a key that cannot open it or one others can read fails the check. It then
restores every SQL statement with `ON_ERROR_STOP` into an isolated Postgres
using the currently running image (no pull). The container has no network or published port, a tmpfs
database, 1 GiB memory limit and no container log. It checks table count, pgvector
and successful migration history, then removes the container and volumes.
It never queries production rows. Failure removes the success stamp; the existing
five-minute watch alerts on failure or a stamp older than eight days.
A hard host failure may require removing the container labeled `aule.restore-check`.

The optional `AULE_BACKUP_ROOT`, `AULE_BACKUP_SETTINGS`, `AULE_RESTORE_STATE`, and
`AULE_POSTGRES_CONTAINER` environment overrides isolate synthetic CI fixtures;
production uses the defaults.
This weekly test does not run the platform's migrations (nor the schema sync from
its entities) or read the home server's copy; `backup-tests.sh` does, by hand (RESTORE.md).

Test without real backups or credentials:

```sh
python3 -m unittest discover -s infra/server -p 'test_*.py' -v
```

`aule-admin`'s crontab on the server:

```
SHELL=/bin/sh
PATH=/usr/local/bin:/usr/bin:/bin
25 * * * * umask 077; sleep "$(shuf -i 0-300 -n 1)"; /usr/bin/flock -n /home/aule-admin/.local/state/aule/aule-backup.lock /etc/aule/aule-backup.sh >> /home/aule-admin/.local/state/aule/aule-backup.log 2>&1
AULE_LIVEKIT_PROBE_URL=https://<project>/
*/5 * * * * /usr/bin/flock -n /home/aule-admin/.local/state/aule/watch.lock /etc/aule/aule-watch.sh 2>&1 | /usr/bin/logger -t aule-watch
17 * * * * /opt/aule/infra/scripts/prune-docker-cache.sh 2>&1 | /usr/bin/logger -t aule-docker-cache
```

### Using LiveKit Cloud for rooms

The rooms are LiveKit Cloud's; the platform stays on the Aule server, and the tutor runs there or [on LiveKit too](#the-tutor-on-livekit). Set `LIVEKIT_URL` and `AULE_LIVEKIT_PUBLIC_URL` to the selected project's secure WebSocket URL and use its matching API credentials. Give the device bridge the same `LIVEKIT_URL` in its own env file. The bridge joins with the device token. Its settings reject LiveKit API credentials.

Put `AULE_DISPATCH_KEY` (32 random bytes encoded as 64 hex characters) in `/etc/aule/dispatch.env`, readable only by the deployment account. Compose passes this separate file to the platform, its worker and the tutor agent. Keep this key independent of the LiveKit credentials. Enable background noise suppression with `AULE_KRISP_NOISE_CANCELLATION=1` on the agent. Disable Agent observability in the Cloud project before creating rooms. Aule also passes `record=False` for each agent session.

Set `AULE_LIVEKIT_PROBE_URL` in the smoke command and both monitoring jobs to the HTTPS origin of the selected project. It has no default, since no LiveKit runs on the server: without it each of them reports the LiveKit check as failed. A healthy probe confirms reachability. Verify room creation, the tutor joining, two-way audio, a device connection and room closure in a synthetic session. Check the project's session insights for the absence of recordings and transcripts. Switch production between sessions. Keep the previous image digests and endpoint/credential set together for rollback.

### The tutor on LiveKit

The tutor can run on LiveKit Cloud's agent hosting, beside the rooms, where sessions do not
share this server's processor and LiveKit adds machines as they come. One file says who takes
the sessions, by its name:

| In `/etc/aule/` | Who takes the sessions |
|---|---|
| `tutor-cloud.env` | The tutor on LiveKit. The platform and its worker read this file after the others: they ask for the agent it names and seal the sessions with its key |
| `tutor-cloud.env.off` | The slot that runs here. The tutor on LiveKit can still be deployed and asked for its state |

The slots never read it, and the one that runs goes on running: it is the way back. The two are
one tutor, so `aule-tutor-cloud.sh deploy` gives LiveKit the commit of that slot, built there with
the same Dockerfile and lock file, and that slot's settings. While the file is in use, `agent-swap`
([Deploying the tutor](#deploying-the-tutor)) ends by doing it, `aule-smoke.sh` fails when the two
run different commits, and the [watch](../watch/README.md) asks for it every five minutes.

```sh
sudo -H -u aule-admin /etc/aule/aule-tutor-cloud.sh deploy   # about three minutes
sudo -H -u aule-admin /etc/aule/aule-tutor-cloud.sh status   # its commit, or what is wrong
```

LiveKit starts a new version beside the one before, which takes no new session and has an hour to
end its own: a session longer than that would be cut by a deploy (none is today).

**What leaves the server.** The settings the script names, which LiveKit keeps encrypted: among
them the keys of the tutor's model and of the safety gate, and AssemblyAI's only when the slot has
`AULE_SPEECH_BACKUP=livekit`. No other provider's. `test_tutor_cloud.py` fails when the agent reads
a setting that is neither given nor said there to stay. The tutor there reaches the platform through
`agent.meetaule.com` ([the edge](../edge/README.md#a-tutor-hosted-elsewhere)).

**The order of its speech** is the slot's. With `AULE_SPEECH_BACKUP=livekit`, Aule's own AssemblyAI
account goes first and LiveKit Inference is the backup; without `ASSEMBLYAI_API_KEY` in the slot the
deploy stops. With any other value, or none, speech goes through LiveKit Inference, with no working
backup, and AssemblyAI's key stays on the server.

**Setting it up**, once:

1. `sudo bash infra/server/install-lk.sh`, which installs LiveKit's CLI at the version and sha256 of
   `lk.version`, and `aule-tutor-cloud.sh` into `/etc/aule/`, as the other scripts.
2. An agent in the project that has the rooms, made with `lk agent create`, which gives its id.
3. `/etc/aule/tutor-cloud.env.off`, owned by root, group `aule-admin`, mode 640:

   ```
   AULE_TUTOR_CLOUD_ID=CA_…
   AULE_AGENT_NAME=aule-tutor-cloud
   AULE_DISPATCH_KEY=<openssl rand -hex 32: its own, not the slots'>
   AULE_PLATFORM_KEY=<openssl rand -hex 32: the AGENT_KEY of its Worker>
   AULE_MAX_OPEN_SESSIONS=<how many agent sessions the project's plan runs at once>
   ```

   The name is not the slots' (`aule-tutor`): under one name both would take sessions sealed for
   the other. Past the plan's sessions, one would open and no tutor would come.
4. `aule-tutor-cloud.sh deploy`, then a session of a team's account sent to it alone
   (`AULE_TRIAL_AGENT_NAME` in `.env.example`).

**Moving the sessions to it**, with none open, since the platform restarts:

```sh
sudo -H -u aule-admin bash -c 'umask 002; mv /etc/aule/tutor-cloud.env.off /etc/aule/tutor-cloud.env && cd /opt/aule-sw && /etc/aule/aule-compose.sh <the -f files of every command here> up -d --no-deps --no-build platform worker'
```

then `aule-smoke.sh`. **The way back** is the same line with the two names the other way round. If
LiveKit is failing do not wait for the open sessions: they have no tutor. Compose reads after this
file any other `env_file` that a file given with `-f` adds to the platform or its worker: if one
sets `AULE_AGENT_NAME` or `AULE_DISPATCH_KEY`, `status` says that they ask for another tutor.
