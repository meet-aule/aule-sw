# Console

Aule's staff console covers usage, cost, the pilot, family plans, device orders,
tutoring settings and the open-session count. It has its own sign-in and
displays operational data without conversation content.

Node 24 runs `src/` directly. Vite builds the React and TypeScript in `web/`
to `public/`. The [platform](../platform/README.md) owns data and authorizes
each call with the team member's token. See [server operations](../../infra/server/README.md#team-console)
for production setup and [aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/admin/README.md)
for design history.

The browser tutor is in open beta. Families can sign up and start their trial
without team approval. The console shows the recorded acceptance date under
«Beta». Only families whose current plan is `waitlist` are waiting for access.
See the [platform's trial and enrollment rules](../platform/README.md#api).

## Language

The console opens in Spanish. Select **English** in the header or open
`/signin?lang=en` to use English. Each link opens a new page. Switching
languages keeps the selected family or the applied search filters. Save
changes before switching, as a page reload clears unfinished forms.

The language travels in page links and sign-in redirects. It stays out of
API calls, browser storage and family settings. The console preserves names,
notes, plan names and other user-entered data as written. The typed catalogues
live in [web/src/words](web/src/words), and [test/language.test.ts](test/language.test.ts)
checks navigation and the sign-in flow.

## Leading a lesson

In **En vivo** (**Live**), **Dirigir clase** (**Lead lesson**) appears for a
designated team member when a compatible web lesson is available. The teacher
reviews the choice and grants microphone permission. The microphone stays muted
until the learner accepts. Speak in short phrases and pause for the safety checks.
Mute stops new input and discards an unfinished phrase. The teacher can still
hear the learner. Either side can return the lesson to Aule.

This uses the [voice handoff contract](../../contracts/session/teacher-handoff.md).
The platform controls access with `AULE_TEACHER_EMAILS`. The list defaults to
empty. The console needs a secure browser context with a microphone and
AudioWorklet support. A teacher receives no room credential or chat history.

## Routes

| Method | Path | Needs | What it does |
|---|---|---|---|
| GET, HEAD | `/` | nothing | «Resumen»: the panel moved from the playground, less its families table: the 14 days, the pilot, how many families |
| GET, HEAD | `/tutoring` | nothing | «Tutorías»: primary-school timing and the Spanish tutor voice |
| GET, HEAD | `/live` | nothing | «En vivo»: who is in a session now, and whether a deploy can go |
| GET, HEAD | `/families` | nothing | «Familias»: the families, with search and filters |
| GET, HEAD | `/family?id=<uuid>` | nothing | One family's page |
| GET, HEAD | `/plans` | nothing | «Planes» for managing prices, usage limits and availability |
| GET, HEAD | `/orders` | nothing | «Pedidos» for recent device orders |
| GET, HEAD | `/passkeys` | nothing | «Passkeys»: the team member's own, to create and delete |
| GET, HEAD | `/signin` | nothing | The sign-in page |
| GET, HEAD | `/main.js`, `/style.css`, `/aule-logo.svg`, `/icon.svg`, `/fonts/serif.woff2`, `/fonts/sans.woff2` | nothing | The pages' files, fingerprinted (`src/assets.ts`, a copy of the playground's that also finds a file's name in backticks, as the script's minifier writes it) |
| GET, HEAD | `/healthz` | nothing | `{"ok":true,"version":"0.0.1","commit":"abc123456789"}` |
| GET, HEAD | `/robots.txt` | nothing | Disallows everything |
| POST | `/api/signin/start` | the write rules | `{email}`: a code by mail, for a team address only. Always `202 {"sent":true}` |
| POST | `/api/signin/verify` | the write rules | `{email, code}`: `200 {"signed_in":true}` and the cookie, or `403 {"error":"wrong_code"}` |
| POST | `/api/signin/passkey/start` | the write rules | The platform's `POST /v1/auth/team/passkey/options`: `200 {publicKey}` for the browser's picker, the same for everyone, and the ceremony in its own cookie |
| POST | `/api/signin/passkey/finish` | the write rules, 16 KB | `{credential}`: the platform's `POST /v1/auth/team/passkey/verify`, with the ceremony from its cookie. `200 {"signed_in":true}` and the cookie, or `403 {"error":"passkey_failed"}`; the ceremony's cookie is cleared whatever the answer |
| POST | `/api/signout` | the write rules | Ends the session, with or without one: `200 {"signed_in":false}` |
| GET | `/api/settings/primary-pace` | a session | The platform’s effective primary-school timing and deployment ceiling in minutes |
| POST | `/api/settings/primary-pace/save` | a session, the write rules | Forwards `planned_minutes` and `extra_minutes` to `PUT /v1/admin/settings/primary-pace`. Zero extra minutes disables the extension. The setting applies to future sessions. |
| GET | `/api/settings/spanish-tutor-voice` | a session | Spanish voices follow the character by default. The team can also choose Dalma or Ainhoa for everyone. |
| POST | `/api/settings/spanish-tutor-voice/save` | a session, the write rules | Forwards `voice` to the staff settings endpoint. Applies to new Spanish tutoring rooms that use AssemblyAI for speech synthesis. |
| GET | `/api/settings/family-limits` | a session | The trial's sessions and days, the sessions a family may start in a day, and the free days a card has before its first charge |
| POST | `/api/settings/family-limits/save` | a session, the write rules | Forwards `trial_sessions`, `trial_days`, `sessions_per_day` and `card_trial_days` to `PUT /v1/admin/settings/family-limits`. A null cap is no cap, and null `card_trial_days` asks for no card; a missing one is refused, except `card_trial_days`, which a platform from before it does not send or take. `409 {"error":"card_trial_not_ready"}`, with nothing saved, while the platform's database is not prepared for the card trial |
| GET | `/api/build` | a session | `{admin: {version, commit}, platform: {version, commit}}` |
| GET | `/api/metrics/daily` | a session | The platform's `GET /v1/metrics/daily?days=14` |
| GET | `/api/metrics/weekly` | a session | The platform's `GET /v1/metrics/weekly?weeks=12` |
| GET | `/api/families` | a session | The platform's `GET /v1/admin/families`, with `q` (up to 100 characters, one line), `source` (a link code), `status` (`trial`, `diagnosis`, `card_trial`, `paid`, `granted`, `none`, `team`, `free`, or `waitlist` for families awaiting approval in closed mode), `before` (a cursor) and `limit` (1 to 100) |
| GET | `/api/families/{id}` | a session | The platform's `GET /v1/admin/families/{id}`: the family's page |
| GET | `/api/families/{id}/sessions`, `/api/families/{id}/notices` | a session | The platform's same routes, with `before` and `limit` (1 to 50) |
| GET | `/api/sessions/open` | a session | The platform's `GET /v1/admin/sessions/open` |
| POST | `/api/teacher` | a designated team session, the write rules | Requests, polls, sends a phrase or ends a voice handoff via `/v1/admin/teacher` |
| POST | `/api/families/{id}/grant` | a session, the write rules | `{days, note?, tier_id?}`: the platform's `POST /v1/admin/families/{id}/grant`, with an optional plan tier |
| POST | `/api/families/{id}/ungrant` | a session, the write rules | The platform's `DELETE /v1/admin/families/{id}/grant` |
| POST | `/api/families/{id}/beta` | a session, the write rules | The platform's `POST /v1/admin/families/{id}/beta`: records the family's acceptance |
| POST | `/api/families/{id}/unbeta` | a session, the write rules | The platform's `DELETE /v1/admin/families/{id}/beta`: clears the acceptance. Only closed mode puts the family back on the waiting list. `409 {"error":"family_pays"}` while the family pays |
| GET | `/api/tiers` | a session | The platform's `GET /v1/admin/tiers` lists active and inactive plans |
| POST | `/api/tiers/{id}/save` | a session, the write rules | `{name, price_cents, currency, minutes_per_month, sessions_per_week, active, position}`: the platform's `PUT /v1/admin/tiers/{id}`, made or changed. A plan is turned off (`active: false`), never deleted. Null minutes or sessions is no cap |
| POST | `/api/families/{id}/hearing` | a session, the write rules | `{hearing}`: a provider's name is the platform's `PUT /v1/admin/families/{id}/hearing`, and `null` its `DELETE`. `200` with the family's hearing as its page has it |
| GET | `/api/passkeys` | a session | The platform's `GET /v1/admin/passkeys`: the member's own, by name and dates |
| POST | `/api/passkeys/options` | a session, the write rules | The platform's `POST /v1/admin/passkeys/options`: `200 {publicKey}` for the browser, and the ceremony in its own cookie. `409 {"error":"sign_in_again"}` when the sign-in is more than 15 minutes old; the session stays |
| POST | `/api/passkeys/create` | a session, the write rules, 16 KB | `{label, credential}`: the platform's `POST /v1/admin/passkeys`, with the ceremony from its cookie. `201 {id, label, created_at, last_used_at}`, or `409 {"error":"sign_in_again"}` when the sign-in grew too old meanwhile; the cookie is cleared whatever the answer |
| POST | `/api/passkeys/{id}/delete` | a session, the write rules | The platform's `DELETE /v1/admin/passkeys/{id}`: `200 {}`, or `404` for one that is not the member's |

Every page is the same file, `public/index.html`, which holds no data and is
served to anyone who comes through the console's Worker; its script draws the
screen the address names and asks the API. Any
other path is `404 {"error":"not_found"}`, and a known path asked with another
method `405` (`OPTIONS` too, with no CORS headers). An `{id}` must be a family's
UUID, `days` a whole number from 1 to 366, and a note is trimmed and cut to 500
characters. A plan is checked as the platform checks it: its id a lowercase
letter and up to 31 more lowercase letters, digits, `-` or `_`, its name 1 to 60
characters on one line, its price whole cents from 0 to 1,000,000 in `PEN`, its
minutes a month 1 to 43,200 or null, its sessions a week 1 to 168 or null, and
its position 0 to 1,000. A query value is checked as the platform checks it and written
again; an empty one is left out, a bad one is `400`, and no other query or field
reaches the platform. The platform's
refusals come back in the console's words, never in the platform's: 400, 404,
`401 signed_out`, `403 not_team`, and `502 {"error":"platform"}` for anything else.

**No redirects.** No answer carries a `Location`. A page's script sends a
signed-out visitor to the fixed path `/signin`, and a sign-in goes to `/`; no
address to go back to is ever taken from a request.

## Settings

The image starts Node with these names and nothing else (`env -i` in the
Dockerfile), so the operator's token, the database's password and the other
secrets of the shared env file never reach the process.

| Variable | Default | |
|---|---|---|
| `ADMIN_HOST` | `127.0.0.1` | Where it listens. With `compose.yaml` it comes from the shell's `AULE_ADMIN_HOST`; the server's wrapper sets `0.0.0.0` for the Worker |
| `ADMIN_PORT` | `8092` | |
| `ADMIN_PUBLIC_URL` | `https://admin.meetaule.com` | The console's origin: the one `Origin` a write may carry. `http://localhost:<port>` or `http://127.0.0.1:<port>` to work locally. It must equal the platform's `AULE_ADMIN_PASSKEY_ORIGIN`, the one origin a passkey is accepted from (for passkeys, `localhost`, never `127.0.0.1`) |
| `ADMIN_EDGE_SECRET` | none | What the console's Worker adds to every request (`X-Edge-Secret`, its own secret `EDGE_SECRET`): at least 32 characters, such as `openssl rand -hex 32`. Set, every request without it gets the same 404, except `/healthz` from this machine, and the client address the Worker passes on (`X-Client-IP`) counts for the sign-in's limits. Required when `ADMIN_HOST` is not loopback, and on the server always: its Worker's requests arrive there from the loopback address, through the tunnel, so listening on loopback keeps nobody out (`infra/server/README.md`). With `compose.yaml` it comes from the console's own env file (`infra/server/README.md`) |
| `AULE_PLATFORM_URL` | required | Where the platform answers, as in `.env.example` |
| `AULE_ADMIN_EMAILS` | required | The team's addresses, read as the platform reads them. A change needs a restart of both |
| `AULE_COMMIT` | `unknown` | The commit the image is built from |

It never reads `AULE_ADMIN_TOKEN` (`test/config.test.ts` checks it), and the
image never hands it one (`test/image.test.ts`).

## Sign-in

- Email codes are separate from family sign-in. The platform needs a guardian
  account and team membership. Code requests get a neutral 202 and delivery
  runs afterwards. The page and server normalize twelve letters and digits,
  ignoring case, spaces and hyphens. Invalid shapes return 400 without
  counting as a wrong code.
- WebAuthn uses the platform's one-use ceremony and the console's
  `__Host-aule_admin_passkey` cookie (5 minutes, HttpOnly, Secure,
  SameSite=Strict). The console also checks its team list and ends a platform
  session opened for a removed member. Failures are neutral 403 responses at
  least 500 ms after the body is read, for both sign-in methods.
- The platform emails the team when a member signs in. Removing access
  requires updating the console and platform lists and restarting both.
- `__Host-aule_admin` is a random, host-only cookie with HttpOnly, Secure and
  SameSite=Strict. The platform token lives in console memory. Sessions expire
  after 12 hours or 2 idle hours, with a cap of 20. Sign-out, expiry, eviction,
  token refusal and SIGTERM end the corresponding platform session. A forced
  process kill leaves that token to expire on the platform.

Limits are in memory and use the Worker's authenticated client address
(IPv6 by /64). See [`src/limits.ts`](src/limits.ts) for the implementation.

| Action | Limit |
| --- | --- |
| Request codes | 3/hour per address and client, 10/hour per client |
| Wrong codes | 5/hour and 10/day per address and client, 10/hour and 20/day per client |
| Start passkey sign-in | 20/hour per client |
| Failed passkey sign-in | 10/hour per client, counted separately from codes |
| Global breaker | 600 valid attempts/minute after per-client limits |

Wrong-code and passkey failures count before the platform call and clear on
success. A restart clears in-memory limits and signs the whole team out.

## Headers and request rules

Every answer carries:

```text
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'
Strict-Transport-Security: max-age=31536000
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: no-referrer
X-Robots-Tag: noindex, nofollow
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
Cache-Control: no-store
```

A file asked for at its fingerprint is kept for a year, any other file is
checked against its ETag, and pages, the API and errors are never kept. The
page has no inline code and loads one module of its own, `main.js`, in which
React draws every value as text; nothing of another site is loaded, analytics
included (`test/page.test.ts`).

**Only through the Worker.** With `ADMIN_EDGE_SECRET` set, a request without
the secret gets `404 {"error":"not_found"}` at every address, the same as a
path that does not exist, compared in constant time; only `/healthz` from this
machine (the container's check and the watch) answers without it.

**Writes** (every POST) need `Origin` equal to `ADMIN_PUBLIC_URL` (never
compared with `Host`, which behind the Worker names the server),
`Sec-Fetch-Site: same-origin` when the browser sends it, `Content-Type:
application/json`, and a JSON object of at most 4 KB, or 16 KB where it carries
a passkey the browser made or used (`/api/passkeys/create`,
`/api/signin/passkey/finish`).

**The log** has one fixed event per line, with numbers and yes-or-no fields
only: never an address, a code, a token, a cookie, a body, a request's address,
a client's address or the platform's words. A passkey made or deleted is
`passkey_created` or `passkey_deleted`, a sign-in by passkey is `signed_in`
with `passkey=true`, and a passkey of someone off this console's list is
`passkey_off_team`, with nothing of the passkey. A family's speech recognition
provider chosen or cleared is `hearing_chosen` with `cleared`, never the family
or the provider: the platform's log names who chose it.

## Pages

`web/src/main.tsx` routes to `web/src/screens/`. Shared components live in
`web/src/components/` and design tokens in `Theme.module.css`. Vite emits
one script and one stylesheet for the server to fingerprint. Build with
`pnpm --filter @aule/admin build`; the test command builds before exercising
the console.

## Running it locally

With a platform on `http://127.0.0.1:8091` that can send mail, and your address
in its `AULE_ADMIN_EMAILS` (and, for passkeys, `AULE_ADMIN_PASSKEY_RP_ID=localhost`
and `AULE_ADMIN_PASSKEY_ORIGIN=http://localhost:8092` in its settings):

```sh
pnpm install --frozen-lockfile
cd apps/admin
# The pages, into public/. With --watch it builds again as web/ changes, and
# the server serves each build from the next reload.
pnpm build
AULE_PLATFORM_URL=http://127.0.0.1:8091 AULE_ADMIN_EMAILS=you@example.org \
  ADMIN_PUBLIC_URL=http://localhost:8092 pnpm start
# http://localhost:8092/ (the browser keeps a Secure cookie for localhost)
```

## Tests

```sh
pnpm --filter @aule/admin typecheck
pnpm --filter @aule/admin test
```

[`test/fake-platform.ts`](test/fake-platform.ts) supplies the API and synthetic
sign-in fixtures. [`test/dom.ts`](test/dom.ts) runs the built screens in
Happy DOM with controlled requests, timers and WebAuthn. The HTTP and browser
fixtures cover authorization, limits, session revocation, security headers,
the rendered staff workflows and the edge tunnel.
