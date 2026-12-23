# Edge

Five Cloudflare Workers run from strict TypeScript in [`src/`](src/). Each has
its own `wrangler.<name>.jsonc`. The shop and landing page are deployed from
[aule-store](https://github.com/meet-aule/aule-store).

| Worker | Public host | Origin |
| --- | --- | --- |
| Playground | `playground.meetaule.com` | Tunnel binding `ORIGIN` to the browser server. The mobile API has its own HTTPS origin. |
| Admin | `admin.meetaule.com` | Tunnel binding `ORIGIN` to the team console. |
| Device | `device.meetaule.com` | Tunnel bindings `PLATFORM` and `BRIDGE`. |
| Agent | `agent.meetaule.com` | Tunnel binding `PLATFORM`, for a tutor hosted elsewhere. |
| OTA | `ota.meetaule.com` | Static firmware assets. |

## The way to the server

The tunnel connectors run on the server and reach playground (8090), admin
(8092), platform (8091) and the device bridge (8095) on loopback. A missing or
failing binding stops the request at the edge. See [server
operations](../server/README.md) for the firewall.

No Worker carries LiveKit: browsers, the device bridge and the tutor connect
to the LiveKit Cloud project directly. See [LiveKit
Cloud](../server/README.md#using-livekit-cloud-for-rooms) for the endpoint,
credentials and probes.

The console and device Workers overwrite `X-Edge-Secret` with their own
`EDGE_SECRET`. The matching origin settings are `ADMIN_EDGE_SECRET` and
`AULE_DEVICE_EDGE_SECRET`. The console also gets the address Cloudflare saw
as `X-Client-IP`. A local TCP peer alone does not identify the Worker.

The proxies strip the analytics cookies named in
[`stripAnalyticsCookies`](src/playground.ts) and pass a WebSocket's 101 back
with its socket. Device requests lose every cookie. The Workers keep logs of
errors with invocation logs and traces disabled. The HTTP behaviour and
transport headers are covered by the Node and Python tests.

The playground replaces any incoming `X-Aule-Speech-Locale`. On session
creation it looks up Cloudflare's country in the
[Deepgram locale table](../../contracts/speech/deepgram-regions.json).
Unlisted countries use the session's selected language.

### The page's files, near the family

The page's scripts, styles and fonts carry their content's hash in their
address (`app.js?v=<hash>`). The page's Worker keeps those in the Cloudflare
location that answers the family, and asks the server for one only the first
time there. The page itself, the API and everything else go to the server every
time. A deploy needs no purge: a changed file has another address.

### Checking a deploy

From the repository root, with dependencies installed:

```sh
pnpm --filter @aule/playground exec tsc -p ../../infra/edge
python3 -m unittest discover -s infra/edge -v
node --test apps/playground/test/edge.test.ts apps/playground/test/device-edge.test.ts \
  apps/playground/test/edge-signin-limit.test.ts apps/playground/test/ota-edge.test.ts
```

For each reviewed Worker, run `wrangler deploy --dry-run -c
infra/edge/wrangler.<name>.jsonc` against the approved inputs. Record the
currently active version, then deploy and verify one Worker at a time.
Use synthetic requests for smoke tests.

| Worker | Public smoke test |
| --- | --- |
| Playground | GET `/session/healthz` returns 200 with HSTS. An anonymous GET `/session/api/v1/me` returns the platform's 401 JSON. |
| Admin | GET `/healthz` returns 200. |
| Device | GET `/healthz` reaches the bridge and returns 200. A GET `/v1/` without an upgrade returns 426. POST `{}` as JSON to `/ota/` reaches the platform check-in. |
| OTA | [Check the version and downloaded asset](#publish-a-reviewed-release). |

### The way back

If a code change fails its smoke test, roll back to the recorded Worker
version with `wrangler rollback <version-id> -c infra/edge/wrangler.<name>.jsonc`.
For a tunnel outage, restore the connectors first. The [server firewall
runbook](../server/README.md) covers the historical direct-origin fallback
for the playground and console. Only use the fallback with an approved
network change and the corresponding older Worker versions.

## Family mobile API

`/session/api/v1` and its subpaths use a dedicated HTTPS origin. The playground
Worker sends the guardian's bearer and JSON with its own
`X-Aule-Mobile-Origin` credential. The server checks the credential and the
local connector before handling any mobile route. It sends the platform
the bearer and the body content type.

- Configure the dedicated hostname's tunnel with path
  `^/session/api/v1(/.*)?$` to `http://127.0.0.1:8090` and a 404 catch-all.
- Set `MOBILE_API_ORIGIN` to the protected HTTPS origin in the Worker. Match
  its `MOBILE_API_ORIGIN_SECRET` to the server's private file named by
  `AULE_MOBILE_ORIGIN_ENV_FILE`. Use a random 32-byte hex value and the
  platform's secret input mechanisms.
- Before activation, verify the origin returns 404 without the credential and
  anonymous platform 401 JSON with it. After activation, repeat the anonymous
  request at the public mobile API and check browser routes separately.

During recovery the Worker can return an uncached 503 for the mobile API by
removing `MOBILE_API_ORIGIN`. Preserve the connector and credential checks
on the server.

## Sign-in limits per client

The web and mobile APIs share a limit of five sign-in starts and ten checks per
minute per client. The binding keys use the IPv4 address, the IPv6 /64 or one
shared unknown. Cloudflare counts per location. If a counter is unavailable,
the request continues to the platform's own per-address limits. The browser
route also sets `X-Aule-Client-IP` from Cloudflare for the server's client limit.

## Photo uploads per client

A phone sends the homework's photo to `/session/api/capture/photo` with a code
and no sign-in. The Worker lets each client send six a minute, counted and
refused as a sign-in's steps are (429 with the page's `too_many_attempts`); the
server holds the code's own rules.

## Devices

| Request | Binding | Rate limit |
| --- | --- | --- |
| POST `/ota/` or `/ota/activate` | `PLATFORM` | 30/minute per client, shared |
| POST `/ota/session` | `PLATFORM` | 10/minute per client, shared with the socket |
| GET `/v1/` or `/v1` with WebSocket upgrade | `BRIDGE` | 10/minute per client, shared with session requests |
| GET `/healthz` | `BRIDGE` | None |

The Worker requires HTTPS, rejects queries and caps stated request bodies at
16 KiB. It forwards only the listed routes, overwrites the edge credential
and preserves the WebSocket upgrade.

### Setting it up

Create the two VPC services against the existing tunnel with
`wrangler vpc service create`. Point the platform service to port 8091 and
the bridge to 8095. The provisioned bindings are in
[`wrangler.device.jsonc`](wrangler.device.jsonc). Install the matching
`EDGE_SECRET` through Wrangler and use the smoke checks above.

## A tutor hosted elsewhere

The tutor on the server asks the platform on loopback. One hosted on LiveKit
Cloud goes through `agent.meetaule.com`, whose Worker forwards only the
agent API (`/v1/agent/session` and the routes under it that the agent calls).
A request needs the Worker's `AGENT_KEY` in `X-Aule-Agent-Key`, which stops
there, and the session's own bearer, which the platform checks. Without the
key every address answers 401. Only the bearer, the body, its type and the
user agent go on.

Set the same 32 random bytes in hex as the Worker's `AGENT_KEY` (`wrangler
secret put`) and as the hosted tutor's `AULE_PLATFORM_KEY`,
which it gets from the server ([The tutor on
LiveKit](../server/README.md#the-tutor-on-livekit)). Smoke test: GET
`/v1/agent/session` answers the Worker's 401 `unauthorized` without the key,
and the platform's own 401 with the key and no bearer. Deleting the secret
closes the way.

## OTA firmware

`POST /ota/` accepts a JSON check-in of up to 16 KiB. Only an older,
valid numeric version for board `aule-v0.2` gets a firmware URL. Unknown
boards get the UTC clock. A current or newer version gets an empty URL.
`GET /` and `/healthz` report the firmware version.
`GET` and `HEAD /firmware/aule-v0.2-X.Y.Z.ota.bin` serve immutable application
bytes with Content-Length. The Worker reaches only the assets binding,
reads board and version, and keeps neither. Use the device origin for
activation, room credentials and voice.

### Publish a reviewed release

Download the approved `aule-vX.Y.Z` release and its checksum file from
[aule-fw](https://github.com/meet-aule/aule-fw). Verify its commit and CI.
`prepare_ota.py` checks the digest, ESP application header, chip, project
and embedded version before updating the asset manifest.

```sh
gh release download aule-vX.Y.Z --repo meet-aule/aule-fw \
  --pattern '*.ota.bin' --pattern SHA256SUMS --dir /path/to/reviewed-release
python3 infra/edge/prepare_ota.py --version X.Y.Z --release-dir /path/to/reviewed-release
wrangler deploy --dry-run -c infra/edge/wrangler.ota.jsonc
```

Keep the existing `.ota-assets/firmware/` files or repopulate them from
their reviewed releases so previous immutable URLs keep working. The
manifest and assets ship with the Worker version. A code-only rollout
reuses the current manifest and all published images.

Check `/healthz` after activation. Send a synthetic older version to
`/ota/`, verify the returned image's SHA-256 and length, and check that
current/newer versions, other boards and private API paths cannot obtain an
update. A Worker rollback stops offering that release. Verify flashing and
device rollback separately on an Aule v0.2 board.
