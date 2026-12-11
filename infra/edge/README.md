# Edge

The three Cloudflare proxy Workers in front of the server: `playground.meetaule.com` (the session page and its API), `livekit.meetaule.com` (LiveKit's signalling, WebSocket included; audio and video go straight to the server on its UDP and TCP ports) and `admin.meetaule.com` (the team's console, `apps/admin`). A fourth, `device.meetaule.com`, is where an Aule device signs in and speaks ([Devices](#devices)); the firmware updater at `ota.meetaule.com` reaches no server ([OTA firmware](#ota-firmware)). All three reach the server through the Cloudflare Tunnel that runs on it (their `ORIGIN` binding, [below](#the-way-to-the-server)) and by no other way: the earlier one, the server's address over plain http, is gone from them. The server's ports for them answer that machine alone (`infra/server/README.md`).

The console's Worker forwards every address as it came, the bare one included, and hands back whatever the console answers without following it; the console has its own sign-in and redirects nobody. It is reachable only at `admin.meetaule.com`: it has no workers.dev address and no preview URLs (`"workers_dev": false`, `"preview_urls": false`). It answers a plain http request itself with a 403, so the page, a code or the session's cookie never cross between the browser and Cloudflare unencrypted, and it adds two headers of its own over whatever the request carried: `X-Edge-Secret`, its secret `EDGE_SECRET`, without which the console gives every address the same 404 (the console's `ADMIN_EDGE_SECRET` is the same value), and `X-Client-IP`, the address Cloudflare saw (`CF-Connecting-IP`), which the console counts its sign-in limits by. Without `EDGE_SECRET` the Worker answers 503 and forwards nothing. From Cloudflare to the server the request travels through the tunnel, encrypted; only if the tunnel cannot be reached during the change-over does it go in plain http, where the secret shows the console the request came through this Worker but hides nothing on the way (`infra/server/README.md`).

Nothing is served in plain http. The page's and LiveKit's Workers answer a request that comes in http themselves, with a 301 to the same address in https (the same host, path and query, on https's own port), and nothing of it reaches the server; a WebSocket asked for in plain `ws` does not follow that answer, and fails. What is not a browser's is refused instead of sent on its way, so a client set to http fails at once and does not send its credential in the clear on every call: the app's API under `/session/api/v1` with a 403, as the console, and the updater with a 426. Every answer the three forwarding Workers give over https carries `Strict-Transport-Security: max-age=31536000`, set over whatever the server sent: a year, for that host alone. It has no `includeSubDomains` and no `preload`, because the other hosts of `meetaule.com` are not these Workers' to commit (the shop and the brand site have their own Worker); adding either is a decision for the whole zone. It is not sent over plain http, where a browser must not take it (RFC 6797, section 7.2). A WebSocket's 101 goes back as the server gave it. The app's API answers, which keep only the server's status, type and body, also say `X-Content-Type-Options: nosniff`. `apps/playground/test/edge.test.mjs` runs the Workers through these cases and `test_edge.py` checks that they deploy the same two functions; this takes effect when the Workers are deployed again.

None of the Workers writes a line per request to Cloudflare's logs (`"invocation_logs": false`): the browser sends its LiveKit room token in the address it connects to, and a sign-in's way back carries its code in the address too. Errors and uncaught exceptions are still logged, and traces, whose spans would carry the same addresses, stay off. `test_edge.py` checks both; the change takes effect when the Workers are deployed again.

The proxy Workers take the analytics cookies of the brand site and the shop out of every request before it reaches the server: Google Analytics' (`_ga`, and any whose name starts with `_ga_`), PostHog's (below) and `aule_consent`, the visitor's answer about them. Google's tag sets its cookies for all of `meetaule.com` although the store asks for one host only, PostHog keeps the visitor's ID there on purpose so that both sites count one visitor, and the store keeps the answer both sites share there as well; so the browser sends them to the children's app, to LiveKit and to the team's console too. PostHog's are the cookies posthog-js names itself (read in its version 1.447.12), `<key>` being the project key: `ph_<key>_posthog`, which keeps the visitor's anonymous ID and session, and `ph_<key>_posthog_cpm` beside it; `__ph_opt_in_out_<key>`, PostHog's own consent record, if it is told to keep that in a cookie; and `__ph_cookie_support_<ID>` and `dmn_chk_<ID>`, which it sets and deletes at once to learn what the browser allows. Only those shapes go, exactly and with their case: a name made of `ph_`, a key and `_posthog` or `_posthog_cpm`, or one that starts with one of the other three prefixes. A name that merely has `ph` in it stays. posthog-js also lets a site give these cookies names of its choosing (`persistence_name`, `consent_persistence_name`, `opt_out_capturing_cookie_prefix`), and those would get through, so the store must not use them unless this list changes with it; a newer posthog-js should be read against this list before the store moves to it. A Cookie header with none of them goes on byte for byte. When one or more go, the other cookies go on in their order, joined again with `; ` and without empty pairs, and a request left with none goes without the header; since a Worker reads the header as UTF-8 text, a byte in it that is not UTF-8 then reaches the server as U+FFFD (Aule's own cookies are plain ASCII). Nothing else changes, WebSocket upgrades included. This keeps the cookies from the server only: Cloudflare still receives them, since its edge is where they are taken out, and in the browser any script on the page can still read them. `apps/playground/test/edge.test.mjs` runs each of them through the cases and `test_edge.py` checks that they all deploy the same function; this too takes effect when the Workers are deployed again.

From the repository root, check the Worker types with `pnpm --filter @aule/playground exec tsc -p ../../infra/edge`.

```sh
cd infra/edge
# Provision and verify the mobile route below before activating the playground Worker.
wrangler deploy --dry-run -c wrangler.playground.jsonc      # builds it and uploads nothing; lists its bindings
wrangler deploy -c wrangler.playground.jsonc
wrangler deploy -c wrangler.livekit.jsonc                   # with no session open
wrangler deploy -c wrangler.admin.jsonc
wrangler secret put EDGE_SECRET -c wrangler.admin.jsonc     # the console's ADMIN_EDGE_SECRET
```

## The way to the server

A Cloudflare Tunnel runs from the server to Cloudflare: its connector (`cloudflared`, on the host's network; two of them, for when one restarts) keeps the connections open from inside, and three Workers VPC services lead through it to the server's own ports on that machine: the page's to `127.0.0.1:8090`, the console's to `127.0.0.1:8092` and LiveKit's signalling to `127.0.0.1:7880`. Each Worker has its service as the binding `ORIGIN` (`vpc_services` in its wrangler file; neither the service's id nor the address inside the tunnel is a secret) and sends every request through it, so nothing between Cloudflare and the server crosses the internet unencrypted, and the server has no port open for them: its firewall lets only that machine reach those three (`infra/server/README.md`). The binding fixes where a request goes: the host and port a Worker writes only name the `Host` the server sees, which neither server reads where it has its public address set.

The page's and the console's Workers pass a request's parts on (`toServer`, the same function in both): the headers each sets and takes out, the console's secret and client address, the body as it arrives, and an answer handed back and never followed. LiveKit's signalling is a WebSocket, and a socket's upgrade passes a VPC service: its Worker hands the binding a Request built from the browser's, which is what carries the upgrade, and gives the 101 back untouched. The audio and video never went through a Worker and do not go through the tunnel: they reach the server on its own media ports (7881/tcp, 7882/udp). The app's API keeps its own protected way (below), which ends at the same connectors.

There is no second way. If the tunnel cannot be reached, or will not open a socket, the binding's `fetch` throws (`connection_refused`, `destination_unavailable`, `http_upgrade_failed` and the like) and the request fails, as one to a server that is down does: Cloudflare answers with its own error page and the exception is in the Worker's logs. A Worker deployed without its binding answers 503 itself. The server's watch mails the team when a connector stops or holds no connection to Cloudflare, and the outside watch when the pages stop answering or one of the three ports answers from outside (`infra/watch`).

A request the tunnel carried arrives at the server from the loopback address, as the app's API connector's and the machine's own health checks do. Nothing is let in for that: the app's API still needs the Worker's credential, which the page's Worker takes out of whatever a browser sends and never adds on this way (`apps/playground/src/passthrough.ts`); the console still answers only its Worker's secret, but `/healthz`, and counts its sign-in limits by the client address the Worker passes on, not by where a request arrives from (`apps/admin/src/server.ts`), so `ADMIN_EDGE_SECRET` stays although nothing from outside reaches its port. `apps/playground/test/edge-tunnel.test.ts` and `apps/admin/test/edge-tunnel.test.ts` run each Worker in front of its real server joined that way.

### Checking a deploy

An answer says the tunnel carried it, there being no other way. Deploy one Worker at a time and check each before the next; LiveKit's with no session open, since a session is how it is checked.

From the repository root, check the Worker types with `pnpm --filter @aule/playground exec tsc -p ../../infra/edge`.

```sh
cd infra/edge
wrangler deploy --dry-run -c wrangler.playground.jsonc      # lists env.ORIGIN as a VPC Service; uploads nothing
wrangler deploy -c wrangler.playground.jsonc
curl -sS -o /dev/null -D - https://playground.meetaule.com/session/healthz   # 200, with Strict-Transport-Security
curl -sS -o /dev/null -D - https://playground.meetaule.com/session/api/v1/me # the app's own way: 401 JSON

wrangler deploy --dry-run -c wrangler.admin.jsonc
wrangler deploy -c wrangler.admin.jsonc
curl -sS -o /dev/null -D - https://admin.meetaule.com/healthz                # 200

wrangler deploy --dry-run -c wrangler.livekit.jsonc
wrangler deploy -c wrangler.livekit.jsonc
curl -sS -o /dev/null -D - https://livekit.meetaule.com/                     # 200 "OK", with Strict-Transport-Security
curl -sS -o /dev/null -w '%{http_code}\n' https://livekit.meetaule.com/rtc/validate   # 401: LiveKit itself, asked with no token
```

LiveKit's is the voice's way in, so it is checked with a real session: start one on the page, speak and hear the tutor, reload in the middle and carry it on («Seguir con la sesión»), and let one run its whole length. `wrangler tail -c <file> --status error` shows a request that failed in a Worker while it is watched.

### The way back

If the tunnel itself fails and cannot be brought back (both connectors restarted, Cloudflare's side of it down), the earlier way can be opened again, in two steps that are each one command:

1. On the server, let Cloudflare's addresses reach the ports again: `sudo /etc/aule/aule-origin-guard.sh --cloudflare` (`infra/server/README.md`, «The way back»). It loads Cloudflare's ranges itself, so it works after a reboot too, and ends by saying, port by port, whether Cloudflare can reach it: «open to Cloudflare» needs ufw's rules for that port as well, which 8090 and 7880 have and 8092 has only once they are added. If it says it could load nothing, the ports are as they were and this way back is not open.
2. Return each Worker to its last version that had the earlier way behind the tunnel: `wrangler rollback -c wrangler.playground.jsonc`, and the same for `wrangler.admin.jsonc` and `wrangler.livekit.jsonc`, choosing the version before the one that took it out. Roll a Worker back only if step 1 said its port is open to Cloudflare (8090 the page's, 8092 the console's, 7880 LiveKit's). That version needs its `ORIGIN_URL` secret, so the three secrets are left where they are until the way back is given up for good; the Workers here do not read them.

With the tunnel down, those versions send every request the earlier way and log a line for each. Once the tunnel is back: deploy the Workers again from `main`, then `sudo /etc/aule/aule-origin-guard.sh` closes the ports.

The shop and the brand site have their own Worker in the store's repository.

The playground Worker strips any caller-supplied `X-Aule-Speech-Locale`.
On `POST /session/api/session`, it looks up Cloudflare's IP-derived
`request.cf.country` in the [regional speech configuration](../../contracts/speech/deepgram-regions.json).
If a country matches, the Worker sends the corresponding locale in that header.
The current rule suggests `es-419` for Spanish-speaking Latin America,
including Puerto Rico. Missing or unlisted countries use the session's ordinary
recognition language. The hint affects Deepgram speech recognition only.

## Family mobile API

The playground Worker routes `/session/api/v1` and its subpaths to a dedicated
HTTPS service origin. The Worker forwards the guardian's bearer and JSON body.
The Worker adds its own `X-Aule-Mobile-Origin` credential. The playground
accepts mobile requests from the local connector only and verifies this
credential before serving any route, including sign-in. The platform receives
the family's bearer and the request content type.

1. Generate 32 random bytes encoded as 64 lowercase hex characters. Set
   `MOBILE_API_ORIGIN_SECRET` in the playground-only environment file
   (`.env.mobile-origin`, or the file named by `AULE_MOBILE_ORIGIN_ENV_FILE`).
   Restrict the file to the service operator. Stage the same value as a secret
   in the playground Worker, along with the HTTPS URL in `MOBILE_API_ORIGIN`.
   The web routes go by the Worker's `ORIGIN` binding, which this does not
   touch. Keep secret values out of command arguments, source control and logs.
2. Configure the dedicated outbound Cloudflare Tunnel to send the hostname
   and path `^/session/api/v1(/.*)?$` to `http://127.0.0.1:8090`. Set
   `http_status:404` as the catch-all and restrict the connector credentials
   to the host. Check the connector is healthy before adding public DNS.
3. When no tutoring sessions are in progress, deploy the reviewed playground.
   Verify from the host that an anonymous GET of `/session/api/v1/me` returns
   404 without the Worker credential and the platform's JSON 401 with it.
   Check the public web resources and health endpoint after restarting.
4. Route only the dedicated hostname to the tunnel. Its mobile paths must
   return 404 without the credential, and other paths must return the tunnel's
   404. Activate the reviewed Worker and check that the public mobile API
   returns its JSON 401 for an anonymous GET of `/session/api/v1/me`. Collect
   no real family tokens during verification.

If the app's route through the tunnel fails while the web routes still answer
(they share the connectors, so both usually fail together: «The way back»),
remove `MOBILE_API_ORIGIN` from the Worker to return an uncached 503 for mobile
traffic during recovery. Retain the playground's
local-peer and credential checks in any rollback.

## Sign-in limits per client

The platform limits sign-in codes for each address written (five an hour) and nothing there limits a client, so one client could make Aule mail codes to any number of addresses, or use up a known family's hour so that its code never arrives. The page's Worker sees the client's address (`CF-Connecting-IP`, which Cloudflare writes over whatever a request carries) and counts a sign-in's two steps by it, with two rate-limit bindings that need no storage (`ratelimits` in `wrangler.playground.jsonc`):

| Binding | Counts `POST` to | A client may |
|---|---|---|
| `SIGNIN` | `/session/api/signin/email/start` (the page) and `/session/api/v1/auth/start` (the app) | ask for 5 codes a minute |
| `SIGNIN_CHECK` | `/session/api/signin/email/verify` and `/session/api/v1/auth/verify` | try 10 codes a minute |

The page's routes and the app's share each count. A client is an IPv4 address as it is and an IPv6 address by its /64, which one subscriber usually holds whole, as the console counts its own; with no address, everyone shares one count. The addresses are matched as the server reads them, slashes folded, so a spelling the Worker does not count is one the server does not serve. A request over the limit is answered at the edge and reaches no server: `429` with `Retry-After: 60`, never kept, and `{"error":"too_many_attempts"}` for the page, which says «Demasiados intentos seguidos. Espera un minuto y vuelve a intentarlo.» in its language, or the platform's shape for the app, `{"error":{"code":"too_many_requests","message":"…"}}`. Nothing else is counted: other sign-ins, other methods, and plain http, which is answered first.

The Worker also passes the client's address on to the page's server, as `X-Aule-Client-IP`, set over whatever the request carried and taken out when Cloudflare names none. The server believes it only on a connection from its own machine, and turns it into the name by which the platform holds one client to its hour's codes ([the playground's notes in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/playground/README.md#a-childs-first-steps)); the address itself goes no further than the server. A visitor cannot write it: Cloudflare refuses a request that brings a `CF-Connecting-IP` of its own (error 1000), and gives every other zone's Worker one shared address. The app's API, which has its own way and passes only the bearer and the body's type, is not named.

What it is not: Cloudflare counts in each of its locations and the counts are eventually consistent, so the limit is close, not exact, and a client that reaches several locations has several counts. Clients behind one address (a school, a mobile carrier) share its count. If a count cannot be made the request goes on and one line says so in the Worker's logs. A namespace's number (`1001`, `1002`) is the account's: another Worker that used the same number would share the count. The console's Worker does not count: the console keeps its own limits by the client address that Worker passes on. `apps/playground/test/edge-signin-limit.test.ts` runs the cases with a stand-in for the bindings and `test_edge.py` pins the configuration; this takes effect when the Worker is deployed again.

## Devices

`device.meetaule.com` (`src/device.ts`, `wrangler.device.jsonc`, Worker `aule-device`) is where an Aule device talks to the server: the platform's three device routes and the device bridge's voice socket (`apps/device-bridge`). The firmware's `CONFIG_OTA_URL` is `https://device.meetaule.com/ota/`, and the platform's check-in names `wss://device.meetaule.com/v1/` to a linked device (`AULE_DEVICE_WEBSOCKET_URL`). It is a host of its own rather than more routes on `ota.meetaule.com`, so the updater stays a Worker with no way to any server and no credential; the firmware files stay there, and the platform's check-in offers them by their address on it.

| Address | Method | Goes to | Counted in |
|---|---|---|---|
| `/ota/` | `POST` | the platform, `127.0.0.1:8091` (binding `PLATFORM`) | `DEVICE_CHECKIN`, 30 a minute |
| `/ota/activate` | `POST` | the platform | `DEVICE_CHECKIN` |
| `/ota/session` | `POST` | the platform | `DEVICE_SESSION`, 10 a minute |
| `/v1/` (and `/v1`) | `GET`, WebSocket upgrade | the bridge, `127.0.0.1:8095` (binding `BRIDGE`) | `DEVICE_SESSION` |
| `/healthz` | `GET` | the bridge: its version | not counted |

Everything else is answered at the edge and reaches no server: another address, a doubled slash included (404), any query (400: nothing goes in an address), another method (405), `/v1/` without an upgrade (426), a body that says it is over 16 KiB (413), and plain http or ws (426, never a redirect, which a device would not follow anyway). Every answer, the server's or the Worker's own, goes back with `Cache-Control: no-store`, whatever the server set, so nothing on the way keeps a session's room token; over https it also carries `Strict-Transport-Security: max-age=31536000`. A WebSocket's 101 goes back as the bridge gave it. Its own answers are JSON in the platform's shape, `{"error":{"code":"…","message":"…"}}`.

Each route goes through the Cloudflare Tunnel, by its own Workers VPC service (the two `vpc_services` of the wrangler file): what is forwarded is a Request built from the device's, which is what carries a socket's upgrade (as LiveKit's Worker sends its own), with any cookies taken out and `X-Edge-Secret` set to the Worker's secret `EDGE_SECRET` over whatever the device sent. The platform and the bridge each require that secret once their `AULE_DEVICE_EDGE_SECRET` holds the same value: without it, the platform's three routes answer 404 and the bridge's socket 404. Without `EDGE_SECRET`, or without the binding a route needs, the Worker answers 503 and forwards nothing. If the tunnel cannot be reached, or will not open the socket, the Worker answers 502 itself and writes one line with the kind of error only. Like the others, it writes no line per request (`invocation_logs: false`): the session's answer and the socket's bearer are room tokens.

A client is counted as the page's Worker counts it (an IPv4 address as it is, an IPv6 address by its /64, by `CF-Connecting-IP`), in two rate-limit bindings of its own (namespaces `1003` and `1004`). A device checks in at boot and while it waits to be linked, and asks for its activation every few seconds while a guardian types the code, so thirty a minute leaves a household with two devices room; a session is one `/ota/session` and one socket, so ten a minute is five tries. A refused request gets `429` with `Retry-After: 60` and code `too_many_requests`. As for the page, the counts are per Cloudflare location and close, not exact; a count that cannot be made lets the request go on and says so in the logs. The platform's own limits still apply (ten wrong codes an hour, one signature per timestamp, one session at a time, a family's ceilings).

`apps/playground/test/device-edge.test.ts` runs the Worker through these cases with stand-ins for its bindings, and `test_edge.py` pins its configuration.

### Setting it up

The two VPC services, once, against the tunnel that already runs on the server (the bridge listens on `127.0.0.1:8095`, the platform on `127.0.0.1:8091`):

```sh
wrangler vpc service create aule-device-platform --type http \
  --tunnel-id 71bd57ee-4fff-4055-ae49-89080ac98cf1 --ipv4 127.0.0.1 --http-port 8091
wrangler vpc service create aule-device-bridge --type http \
  --tunnel-id 71bd57ee-4fff-4055-ae49-89080ac98cf1 --ipv4 127.0.0.1 --http-port 8095
```

They were created on 2026-12-01; their ids are the two in `wrangler.device.jsonc` (`aule-device-platform` `01a23136-542b-77c3-94a8-86f6ffc7f86c`, `aule-device-bridge` `01a23136-5c36-70d1-8e1a-fe7b7fe13468`). Then:

From the repository root, check the Worker types with `pnpm --filter @aule/playground exec tsc -p ../../infra/edge`.

```sh
cd infra/edge
wrangler deploy --dry-run -c wrangler.device.jsonc      # lists env.PLATFORM and env.BRIDGE as VPC Services, two rate limits
wrangler deploy -c wrangler.device.jsonc               # makes the custom domain's DNS record and its certificate
wrangler secret put EDGE_SECRET -c wrangler.device.jsonc   # the value of AULE_DEVICE_EDGE_SECRET on the server
curl -sS -D - https://device.meetaule.com/healthz       # 200 {"ok":true,"version":…}: tunnel and bridge
curl -sS -o /dev/null -w '%{http_code}\n' -X POST -H 'Content-Type: application/json' \
  -d '{}' https://device.meetaule.com/ota/                # 200: the platform's check-in, the time only
curl -sS -o /dev/null -w '%{http_code}\n' https://device.meetaule.com/v1/   # 426: not a socket
curl -sS -o /dev/null -w '%{http_code}\n' http://device.meetaule.com/ota/   # 426: plain http
```

The way back is `wrangler rollback -c wrangler.device.jsonc` to an earlier version, or, to take the host off the air, removing its custom domain (Workers > aule-device > Settings > Domains & Routes); no device depends on it until one is configured with it.

## OTA firmware

`ota.meetaule.com` is a separate, stateless Worker with its own static assets. It
never contacts the origin server and holds no API key or platform credential.
This prepares firmware delivery, not device enrollment or the IoT voice transport.
The platform's `/ota/activate` and `/ota/session` are not served here: the
updater returns 404 for them and for every administrative route. Devices reach
them at `device.meetaule.com` ([Devices](#devices)).

- `POST /ota/`: xiaozhi-compatible check-in, requiring JSON (at most 16 KiB).
  Only `board.type == "aule-v0.2"` can receive firmware. A numeric
  `application.version` must be older than the published version. Unknown boards
  receive time only; equal/newer versions receive no download URL. Never force
  a downgrade, including from inherited 2.6.0 firmware to Aule's 0.0.x line.
- `GET /healthz` (or `/`): reports the deployed firmware version.
- `GET`/`HEAD /firmware/aule-v0.2-X.Y.Z.ota.bin`: application bytes, immutable,
  with Content-Length for the embedded downloader. Full USB images are not served.
- No browser cookies, device identifiers, bodies or incoming URLs are forwarded
  to another service or written to application logs. The existing device report
  contains network/device metadata; Cloudflare necessarily receives it in transit.
  Only board type and version are read, and neither is persisted. Invocation logs,
  traces, preview URLs and workers.dev are off. Queries are refused.

### Publish a reviewed release

The firmware repository publishes two distinct images plus SHA256SUMS. Download
from the reviewed `aule-vX.Y.Z` release in `meet-aule/aule-fw`; check its commit and
CI before preparing the updater. The script verifies the checksum, application
header, chip, project and embedded version. It rejects the merged USB image and
refuses to overwrite an existing version with different bytes.

```sh
# From the repository root; release files stay outside Git.
gh release download aule-vX.Y.Z --repo meet-aule/aule-fw \
  --pattern '*.ota.bin' --pattern SHA256SUMS --dir /path/to/reviewed-release
python3 infra/edge/prepare_ota.py --version X.Y.Z --release-dir /path/to/reviewed-release
python3 -m unittest discover -s infra/edge -v
node --test apps/playground/test/ota-edge.test.ts
wrangler deploy -c infra/edge/wrangler.ota.jsonc --dry-run
wrangler deploy -c infra/edge/wrangler.ota.jsonc
```

Preserve `.ota-assets/firmware/` between deployments (or repopulate it from earlier
reviewed GitHub releases): devices may already have an older immutable URL. The
manifest and assets ship in the same Worker deployment. Keep a copy of the
prepared manifest and record the Worker version ID. To stop offering a problematic
release, use `wrangler rollback <previous-worker-version-id> -c
infra/edge/wrangler.ota.jsonc`; this stops new offers but does not downgrade devices
that already installed it. A device rollback still depends on its bootloader and
on-device validation, which must be tested on hardware.

After deployment, check `/healthz`, POST a synthetic older version, download its
returned URL and compare SHA-256 and Content-Length with the release. Also check
that current/newer versions, other boards and private API paths cannot receive an
update or reach the platform. Real flashing, restart and recovery require an
Aule v0.2 board; a successful build and HTTP smoke test do not establish those.
