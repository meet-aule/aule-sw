# Platform

What Aule knows and decides outside the conversation: children and what their guardians consented to, sessions, the learner model, memory and the supervisor. One Rust crate, two processes:

```bash
aule-platform serve     # the API
aule-platform worker    # session reviews, retention, housekeeping
aule-platform migrate   # only bring the database up to date
aule-platform import-skills "$AULE_CONTENT_DIR/catalogs/math-primaria.json"
aule-platform check-content "$AULE_CONTENT_DIR"  # offline check of a content package
aule-platform version   # which build this is (also --version); needs no settings
```

`serve` and `worker` migrate on start, so either is enough for an empty database. [ARCHITECTURE.md](../../ARCHITECTURE.md) explains how the pieces think together.

Set `AULE_CONTENT_DIR` for a native run or `AULE_CONTENT_PACKAGE` in the shell
that runs Compose. The directory is `packages/pe-mathematics` from an approved
revision of [aule-content](https://github.com/meet-aule/aule-content). Both
processes load the validated Fractions bank once on startup, and the API
imports the skill catalogs in one transaction. An invalid configured package
stops startup before reaching the database. With the setting omitted the
conversational tutor runs without the bank and the API can still read skills
already stored in the database. [Server content releases](../../infra/server/README.md#content-releases)

Design notes, measurements and history that are not needed to build, run, test or configure this are in [aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md).

## Modules

| Module | What it does |
|---|---|
| `learning` | The skill model (`skill_model`, pure), the history it is replayed from, calibrated question difficulty, the candidates for the next session; what MINEDU's teacher guides say of a skill's doubts (`explanations`), how each school method teaches it (`methods`) and what the methods lack (`method_gaps`): see [The school's method](#the-schools-method) |
| `memory` | Short observations with pgvector embeddings, word matching during outages and automatic retries |
| `supervisor` | The brief before a session, guidance during it, the review after it |
| `ahead` | The plan for a child's next session, written right after a review and kept until a session asks the same question ([in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#the-plan-written-ahead)) |
| `families`, `signin` | Families, guardians, children, append-only consent; sign-in by emailed code |
| `passkeys` | The team console's passkeys, checked with webauthn-rs: the ceremonies in progress, a team member adding, listing and deleting their own, and signing in with one |
| `devices` | Registration, claim codes, signed check-in and sessions, firmware |
| `events`, `notices`, `alerts`, `push` | The outbox and its delivery; what families are told; what the team is mailed about a safeguarding flag or a family's report of what the AI said; pushes through Firebase Cloud Messaging |
| `sessions` | Starting a session (its room and the token to join it), the agent's API for one session, the review job and the job that plans the next session |
| `engine` | A session run by the session engine (`engine/`): what the student said becomes the engine's inputs, what the engine answers becomes lines for the tutor and steps for the page. A number given for an exercise is read by [`math-check`](../../engine/README.md), as the hearing writes Spanish when it was said and with nothing known of its comma or point when it was typed; the form it must take stays the bank's rule, and a turn that cannot be read is asked for again, never marked wrong |
| `billing` | Hosted Mercado Pago subscriptions, months paid at once with their reminders, durable device orders, verified receipts, included months and reconciliation; see [BILLING.md](BILLING.md) |
| `complaints` | The Libro de Reclamaciones: the sheets the shop's form sends, kept under a correlative number |
| `reports` | What a family reports of what the AI said, an answer of the tutor's or a session's summary, as offensive or wrong: kept without words and mailed to the team the same day ([below](#reports-of-what-the-ai-said)) |
| `jobs` | The Postgres job queue and the housekeeping |
| `mcp` | The service's numbers and the team's actions for the team's AI agents, over MCP ([below](#mcp-for-the-teams-agents)) |
| `llm`, `livekit`, `mail`, `auth`, `config`, `error` | Claude with a forced structured answer, rooms opened through LiveKit's server API and the tokens to join them, the two kinds of caller, settings, the error shape |

## API

The browser tutor is in open beta. With `AULE_CLOSED_BETA=0` (the default),
families can sign up without team approval. The platform records acceptance
at sign-up. Opening the beta does not reset usage or lift plan limits.

What a family may use besides its plan is decided in one place, the team's
family limits (`family_limits`, `GET` and `PUT
/v1/admin/settings/family-limits`, the console's Plans page): the trial's
sessions, the trial's days, the sessions a family may open in a day and the
free days a card has (`card_trial_days`). Until the team saves its own they are
4 sessions, 30 days, no daily cap and no card asked for. The
plans, the emails, the family's page and the store's catalog read them there,
and no code or text repeats the numbers. A plan's own caps are its tier's.

A family without a plan is on its trial. In open mode the clock starts at the first session that counts,
even if it took place under a plan or during temporary free access. A child's
session counts once it starts. A session that ends before two minutes or
fails on Aule's side is excluded.

For a trial, `/v1/me/plan` returns `period: "trial"`, `used`, `allowed` and
`left` (null with no cap on its sessions) and `ends_at` (null until the trial
starts). One session more than it allows returns `402 plan_limit` with
`trial_used`. After its days the reason is `trial_over`, whatever was used.

**The trial with a card.** While `card_trial_days` is null, all of the above is
the whole of it. Once the team sets it, a family without a plan is on
`diagnosis` instead of `trial`: each of its children has its diagnosis free,
with no card, and nothing else.

- The diagnosis is the child's guided first meeting, which goes on free while
  it is unfinished, or, for a child who is not offered one, its first session
  that counts. `GET /v1/children/{id}` says in `free_diagnosis` whether it is
  still to be had. One the student declined was had, and erasing what was
  learned gives no other. Where the diagnosis is
  [an exam on the screen](#the-diagnosis-as-an-exam-on-the-screen), it is the
  exam and one session that goes over what was not right in it.
- A free diagnosis is only that. An objective or another language sent with it
  is ignored, a conversation asked for again waits for a plan, and a session
  that turns out not to be the meeting is refused. Anything more returns
  `402 plan_limit` with `card_needed`.
- A card's free days are a subscription whose `plan` is `card_trial`, written by
  `billing` ([BILLING.md](BILLING.md)). They cover every child until `ends_at`,
  the day of the charge. The plan goes on for one day more while the renewal's
  charge arrives, unless the family cancelled (`renews` is false), and so does
  a paid month while the setting is on. If it has not arrived by then the plan
  is `none` with `renews` true: the card could not be charged yet.
- Then the plan is `none`, and the reason `trial_over`. A child who never had
  its diagnosis still has it.
- A family has one trial. One without a card that began before the setting
  (`card_trial_since`, dated by the platform when the team turns it on) goes on
  to its end, and no free days follow it. One that had its card's days has no
  other, also after the setting is turned off.

A session opened on a linked device follows the same rule for a family on this
trial, while the setting is on (`plans::admit_on_device`). For every other
family, and with the setting off, it is not checked against the plan.

A family that signed up from a campaign's link (`signin::is_campaign`: `fb` or
`wa` and two digits, such as `fb01`) has a first hour when
`AULE_FIRST_HOUR_MINUTES` is set: the first session a guardian starts for one
of its children, while none of the family's sessions counts, lasts that many
minutes, planned and at most, whatever the child's grade
(`sessions::SessionPace`). One that does not count (ended within two minutes,
failed on Aule's side, never started) leaves the hour to the next. A device's
session and the operator's are never one, and the team's fixed length for the
family comes first. A primary pupil keeps the primary pace, which the agent is
given as the hour whole, with no optional minutes. The hour counts for the
trial as any session does, and holds its place under `AULE_MAX_OPEN_SESSIONS`
for its whole length. Its minutes are public, as `first_hour` in
`GET /v1/auth/providers` (null when there is no first hour), for the page to
offer it before anyone signs in; `POST /v1/sessions` answers `first_hour: true`
for one, and the session keeps it in `sessions.first_hour` (null for one opened
before it was kept; the column comes from its entity, with no SQL migration:
[Changing the schema](#changing-the-schema)).

The setting is 1 to 90 minutes, the engine's longest session. The agent ends
every session at its own ceiling, `AULE_SESSION_MAX_MINUTES` (15 minutes outside
primary when left out), and the platform reads the same setting: it does not
start unless that ceiling is set to as many minutes or more. To turn the hour on,
raise the ceiling first and deploy the tutor with `agent-swap`
([Deploying the tutor](../../infra/server/README.md#deploying-the-tutor)), then
set `AULE_FIRST_HOUR_MINUTES` and restart the platform and the worker together.
Left out, every session is as long as before.

A plan's tier (`plans`, the table `plan_tiers`) says what it gives: at most
`sessions_per_week` sessions in any seven days and at most `minutes_per_month`
minutes of sessions in any 30 days, each none for no cap. The team sets them
(`/v1/admin/tiers`); the migration made one, `paid`, the plan there was (S/59,
three sessions a week, no cap on minutes), and put every subscription and plan
checkout from before on it. A plan keeps what its tier was when it was bought
or granted (`plans::Terms`: the tier's name, price and caps, kept on the
subscription and on the checkout that renews it), so changing or retiring a
tier changes what is bought or granted from then on, never a plan a family
already has; `/v1/me/plan` shows that plan's price, not the tier's now
(without a plan, the team's and free access included, the price of the
first tier on sale, as before tiers). A paid month never overlaps another:
it begins where the last paid month still running or waiting ends, so
changing tier by cancelling and buying again charges no day twice. A row
that names no tier is the old plan. With two plans at once, a paid one is
the family's before a granted one, and of two of a kind the one that started
last.

A plan's minutes are counted from when it started, or 30 days ago if that was
later: what a family used in its trial or another plan does not count against
it. A session's minutes are a child's session's (the operator's own are not),
counted as a session counts (started, and not ended within two minutes), for
as long as it really ran, past its own length too, but never longer than the
longest a tutor may run (`AULE_SESSION_MINUTES`, or the agent's
`AULE_SESSION_MAX_MINUTES` when longer) and the 5 minutes of its room's grace:
a session the housekeeping closed hours later is not charged those hours. One
that failed on Aule's side is not counted: `agent_lost`, `provider_error`,
`error`. Under a cap on minutes a new session lasts at most what is left,
after what the family's sessions open now may still take: its length and its
planned length are cut to it, the optional minutes first, and the engine and
the tutor's primary pace are given the cut lengths. With fewer than 5 minutes
left it is refused with `402 plan_limit` and `month_hours_used`; a used week
is `week_used` as before.

Set `AULE_CLOSED_BETA=1` to require approval. This check takes precedence
over `AULE_FREE_ACCESS`. A family on the `waitlist` has no trial, cannot start
a session (including on a device, `402 plan_limit` with `beta_pending`) and
cannot subscribe (`403 beta_pending`). Team and developer families never wait. The team
can accept a family with `POST /v1/admin/families/{id}/beta`. Granting or
paying for a plan, linking an Aule device or activating its included months
also records acceptance. Families who signed up before the setting existed
or while enrollment was open have an acceptance date unless the team cleared
it. Clearing the date only affects access in closed mode.

In closed mode the trial starts at acceptance. Days and sessions under a
paid or granted plan are excluded. A family accepted with a grant still
has its full trial when the grant ends. A family given a plan partway
through its trial keeps the remaining days and sessions.

**When reopening enrollment**, the platform recalculates trial usage from
the family's session history. For example, if a family used four qualifying
sessions under a grant that has since expired, it can have four trial sessions
left in closed mode and none in open mode. An active plan keeps its own limits.

Set `AULE_DEVELOPER_EMAILS` on the platform to the comma-separated guardian
sign-in addresses approved for internal testing. Their families use the
existing unlimited `team` plan and are exempt from the browser's daily cap,
the platform's free-family daily cap and the shared daily free-minute budget.
The `team` permission in `/v1/me/plan` still depends on `AULE_ADMIN_EMAILS`.
Service-wide concurrency and individual session duration still apply.

`AULE_TRIAL_AGENT_NAME`, `AULE_TRIAL_AGENT_EMAILS` and
`AULE_TRIAL_AGENT_DISPATCH_KEY` send the sessions of some of those testers to
another tutor, such as one hosted elsewhere, to compare it with the one every
family has. The platform does not start if an address is not also in
`AULE_DEVELOPER_EMAILS`, or if the key is the families' own.

`AULE_FREE_ACCESS=1` temporarily lets signed-in families start sessions without
plan quotas or trial expiry. Set it on the platform and playground together.
The playground shows the temporary free offer.
The platform still enforces the family's day and any service-wide limits.
Usage is still measured; existing subscriptions and trial history are not
rewritten. Setting it back to `0` (the default) restores the usual plans.
Authentication, consent, family isolation, staff permissions, safety gates and
each session's duration limit still apply.

Three ceilings keep the service from being used up, each only when it is set
(`plans::hold`); left out, nothing changes:

- `AULE_MAX_OPEN_SESSIONS`: how many sessions may be open at once, whoever
  opened them. One more is answered `503` with the code `service_full` and
  `Retry-After: 120`: the page says Aule is full for now. A session counts
  while it is not ended and not yet past its own length and the 5 minutes its
  room's token outlives it; after that it is stuck, not running. The operator's
  token is never refused, and its sessions take a place like any other.
- `sessions_per_day`, one of the team's family limits: how many sessions a
  family may open in a day, in the configured local time, whatever its plan and
  under free access too. One more is answered `402` with the code `plan_limit`
  and the message `day_used`, as the plans' own limits are. Every session
  opened for one of the family's children counts, however short, except one
  whose room the service could not open, one whose tutor it lost and the
  operator's own. One that closed before its tutor started it is given back, at
  most as many a day as the day has. The families of Aule's team are not held,
  and `/v1/me/plan` does not change: a used day refuses a start and closes
  nothing.
- `AULE_UNPAID_MINUTES_PER_DAY`: how many minutes the sessions of all the
  families without a plan may take in a day, together, in the configured local
  time: those on their trial (every new address has one) and
  those under free access. A session takes what it ran once it has ended, as a
  plan's minutes are counted (nothing if it failed on Aule's side or ended
  within two minutes), and all of its own length while it is open. A new
  session that would not fit whole is answered `402` with the code
  `plan_limit` and the message `free_today_full`. A family with a plan, paid or
  granted, and the families of Aule's team are not held and take nothing from
  it; `/v1/me/plan` reads as before. A family that reaches more than one
  ceiling is told its own day first and a full service last: what lasts until
  tomorrow before what lasts minutes.

A device's session is held to all three. The counts and the new session's row
are one step under one lock, so requests at once cannot all take the last place.

Whatever the settings, a child is in one session at a time
(`plans::one_at_a_time`): a new session for a child who still has one open is
answered `409` with the code `session_open`. That is the whole rule, and the
family's follows from it: every open session is one child's, so a family holds
no more places than it has children, whatever its day's number allows. Open
means what it means for a place: not ended, and not past its own length and
the 5 minutes its room's token outlives it, so a session that got stuck keeps
no child out. A guardian ends an open one with `POST /v1/sessions/{id}/end`.
The operator's token is never refused, and its own sessions with a child's
profile (`audience: operator`) are not the child's. A device is held like a
family.

Three kinds of caller use `Authorization: Bearer ...`:

- the **operator**, with `AULE_ADMIN_TOKEN`, for running the server;
- a **guardian**, with the token they get by signing in, who reaches only their own family;
- the **agent**, with the token of one session.

Devices do not use a bearer token: they sign with the key burned into them.

The family app reaches the guardian's routes it calls, and no others, through
[the playground's pass-through](../playground/README.md#the-family-apps-api),
which takes a guardian's bearer only.

### Sign-in and account (guardian)

| Route | What it does |
|---|---|
| `POST /v1/auth/start` | Sends a six-digit code to an email address. Answers the same whether or not the address has an account |
| `POST /v1/auth/verify` | Trades the code for a token. A new address becomes a new family, named `name` when it is sent and otherwise after the address: its part before the @, up to 120 characters, which nobody gave (`name_given` in `GET /v1/me`) |
| `GET /v1/auth/google` | The Google client an app must ask credentials for. 503 when Google sign-in is not set up |
| `POST /v1/auth/google` | Trades a Google ID token (`credential`) for a token. Same account as the emailed code for that address; a new address becomes a new family, named `name` when it is sent, else from the Google account, else after the address as by a code |
| `POST /v1/auth/signout` | Ends this session |
| `GET`, `PUT /v1/me` | The guardian, their children, unread notices; language, whether notices are emailed or pushed and whether the guardian is reminded of a [class day](#class-days) (`class_reminders`). `guardian.name_given` is false for an account named after its address: nothing greets the guardian by that name. `GET` also lists what a family's page offers: the `subjects` to reinforce, and `school_methods`, the [methods a child's school may teach with](#the-schools-method) by subject (`[{subject, family_subject, methods: [{id, name, for_families}]}]`, the national curriculum first; empty when the content package has none) |
| `DELETE /v1/me` | Erases the family and everything derived from it, the events written about it and its pending sign-in codes included. Needs the email typed again. Two things stay, on purpose: the consent records, as proof of what was agreed (below), and the accounting records of what was paid ([BILLING.md](BILLING.md)) |
| `GET /v1/me/plan` | The family's plan and what is left of it: `plan` (`trial`, `paid`, `granted`, `none`, `team`, `free`, `waitlist`, and, under the [trial with a card](#api), `diagnosis` or `card_trial`), when it ends (`ends_at`; for `card_trial`, the day of the charge), whether its renewal will charge (`renews`, false once cancelled; true with `none` when what the card pays for is over and the charge has not gone through), whether a child without a diagnosis has it free (`free_diagnosis`), the free days it would have by giving a card (`card_trial_days`, null when it is offered none), the sessions `used`, `allowed` and `left` in its `period` (`trial`, the whole trial, or `week`, any seven days; `allowed` and `left` null when nothing caps them), the price, its `tier` (or, without a plan, the one it would buy), the minutes of its sessions in the last 30 days `minutes_used`, and `minutes_allowed` and `minutes_left` under a tier with hours (null otherwise), `waitlist`: whether it waits for the closed beta, and `team`: whether the signed-in person is on Aule's team |
| `GET /v1/notices`, `POST /v1/notices/{id}/read` | What the family has been told |
| `PUT`, `DELETE /v1/push/tokens` | The app registers this phone for pushes each time it starts, and forgets it on sign-out. Body: `{"token", "platform"}` with `android`, `ios` or `web`; a browser's token is the address its push service gave it ([class days](#class-days)) |

After erasure, the [learning statistics](#learning-statistics) permission
history also survives without the answer. For tutoring, `consent_records` holds
for each answer a guardian gave, the purpose (`voice`, `transcripts` or
`memory`), whether it was granted, the policy version, the locale, how it was
given and when, with the ids of the family, the child and the guardian. Once
their rows are gone those ids name nobody: there is no name, no address and
nothing said in the table. It is kept as the proof of consent, has no link to
the erased rows, and refuses any delete or change (a trigger), so the proof
cannot be edited. Everything else about the family goes at once, the outbox's
events about it too (they carry a child's id and, for a safety gate, its
categories, and used to stay until 30 days after their delivery); backups keep
what they held until they expire.

A family's token lasts 30 days from its last use: a request with one that has
fewer than 29 days left sets it to 30 days from then (`auth::Caller`), so a
session is written once a day at most and a parent who opens the app within a
month never needs another code. Signing out and erasing the family still end it;
an ended one stays ended, and the team's sessions of 12 hours keep their end.

A code is limited by its address: 5 an hour. The platform is reached by Aule's
own services, never by a browser, so it cannot tell one client from another. A
service that can names its client in `X-Aule-Client` on `POST /v1/auth/start`
(1 to 128 visible ASCII characters of its choosing, such as the address the
request came from or a hash of it), and the header is read only on a request
that also carries the operator's token: from anyone else it is ignored, so
nobody names their own client. A named client gets 30 codes an hour, whatever
the addresses; one more is answered `429` with the code `too_many_requests`,
before the address's own count, so it uses up nobody's hour. The count is kept
in memory, by a hash of the name, and starts again when the platform restarts.
Without the header a request is limited by its address alone, as before: 5 an
hour, each code replacing the one before.

Named, a client cannot keep a family's code from it, though it knows the
address (`signin::send_code`):

- its requests for an address are its own: 5 an hour for each address, counted
  in memory with the client's total. Past them nothing is sent;
- an address is still mailed only so often: 15 codes an hour from named
  clients all together, three clients' worth, so the family's own five go out
  after one stranger has spent its five, and after a second has;
- a code that is still good, neither expired nor burned by five wrong tries,
  is replaced only for the client it was sent for (`login_codes.client`, a
  hash of the name). Another client asking for that address is sent nothing:
  the code in the mailbox goes on working, so the address's owner, asking
  again from a second device, signs in with that one, and a stranger can
  neither replace it nor have the address mailed again.

The answer is the same `204` in every one of these cases, so it says nothing
about an address. Migration 0034 adds the nullable `login_codes.client`; to go
back past it, with the platform and the worker stopped, `alter table
login_codes drop column client` and `delete from _sqlx_migrations where version
= 34` in one transaction.

Every way of signing in also takes an optional `source`: the code of the link
a family came from, which the playground passes on from `?src=` on its page. A
new family keeps it when it is a short code of lower-case letters, digits and
hyphens that starts with a letter, 24 at most (`signin::source_code`, and a
check in the database). Anything else is dropped and the sign-in goes on; a
family that already exists keeps the one it came with.

### Children and learning (guardian for their family, or operator)

What a family types that reaches a model or the tutor's voice (a child's
`nickname`, `tutor_name`, `interests`, `notes` and `tutor_persona_note`, a
session's `objective.topic`, the name an account is made with) is cleaned
before it is checked or kept ([`typed.rs`](src/typed.rs)): a letter drawn in
another style becomes the plain one (NFKC, then NFC), what shows nothing or
steers the text's direction goes (controls, format characters, zero-width and
bidi marks, variation selectors), typographic apostrophes and dashes become `'`
and `-`, and white space becomes single spaces, none at the ends. A text's
limits count what is left. `nickname` and `tutor_name` are names the tutor says
aloud: `_`, `.`, `,` and middle dots become spaces too, emoji go, and what is
left must be letters of any script, each with four combining marks at most, and
one space, hyphen or apostrophe between words: 2 to 40 characters for the
child's name, 2 to 20 for the tutor's. Anything else, a digit or a symbol, is
`422` with `name_invalid` or `tutor_name_invalid`, because taking it out would
change the name. The child's name is then read by the [readers of a
name](src/names.rs), Jev and `claude-haiku-5-5`: one they refuse is `422
name_refused`, and one they could not read waits, `503`.

| Route | What it does |
|---|---|
| `POST /v1/families/{id}/children` | A child's profile. `grade` is `P1` to `P6` or `S1` to `S5`. A signed-in guardian may send what they consent to with it, `consents: {voice, memory?, transcripts?, policy_version, locale?}`, written in the same transaction as the child and recorded as `POST /v1/children/{id}/consents` records each answer: `voice` must be `true` and `policy_version` a text the platform knows (below), or the answer is 400 and no child is made. `memory` and `transcripts` may wait for their answer, left out or `null`: nothing is written for them, and until they are answered they are not granted. The operator's token gets 400 for it: the operator records answers one at a time, saying how. `school_methods` may come with it, as in a `PUT` (below) |
| `GET`, `PUT`, `DELETE /v1/children/{id}` | Read, replace or erase a child and everything derived from them. `tutor_name` (a name, as above; default `Aule`), `tutor_persona` (`calido`, `jugueton`, `aventurero` or `tranquilo`) and `tutor_persona_note` (up to 200 characters, one line once cleaned; empty removes it) say how the tutor presents itself, and keep their value when left out. `subjects` are the school subjects the family wants reinforced, from the list `GET /v1/me` returns; left out of a `PUT`, they keep their value. `relationship` is what the signed-in guardian is to the child (see [People, as FHIR R4](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#people-as-fhir-r4)); it keeps its value when left out, an empty text removes it, and `GET` returns the caller's own (`null` when not stated, or for the operator). A `PUT` with `consents` is refused (400): an answer has its own route. `school_methods` says [how the child's school teaches](#the-schools-method): a method's id by subject, both from the list `GET /v1/me` offers (`{"math": "fichas"}`). Left out of a `PUT` it keeps its value; `null`, `{}` or a subject left `null` is «No lo sé»; a subject without methods, a method that is not on the list or anything else is 400. Only an id of the list is kept: never a school's name or a text a person wrote |
| `POST /v1/children/{id}/consents` | Grant or take back `voice`, `transcripts` or `memory`: `{purpose, granted, policy_version, locale?}`. A guardian's yes names the text they read, and only one the platform knows: `POLICY_VERSIONS` in [`families.rs`](src/families.rs), the page's and the family app's; any other is 400, so a new text is added there before a client shows it. A no is not held to that list (any version of 1 to 40 characters): taking consent back never fails for the text a client names. The operator records an answer given some other way, with how (`source`, such as `paper-form`), the guardian who gave it if known (`guardian_id`) and the text's version in its own words (1 to 40 characters) |
| `PUT /v1/children/{id}/tutor_mascot` | Saves the tutor's face and voice for future sessions. Accepts `{mascot}` with `cuy` (default), `rex`, `miso`, `hop`, `bao`, `axolotl`, `spinosaurus`, `velociraptor`, `hummingbird` or `platypus`. Other values return 400. The optional `tutor_mascot` on `POST /v1/sessions` takes precedence for that room alone. |
| `POST /v1/children/{id}/rapport` | The student's guardian schedules a rapport-only meeting on the student's next session. Body `{"forget":false}`. With `forget:true`, erases preferences, saved conversations, memories and learning evidence while keeping the profile's identity, school grade, language, permissions and session accounting. An open session or unfinished review can return 409. Requires guided meetings and a Spanish profile with a supported grade. |
| `PUT /v1/children/{id}/class_plan` | [The days a student has class](#class-days): `{days, time, utc_offset_minutes}`. Returns the plan, or `null` when `days` is `[]`, which removes it. A guardian of the family alone |
| `PUT /v1/children/{id}/class_plan/signature` | The student signed those days today. Takes no fields; 409 without a plan |
| `GET /v1/children/{id}/skills` | What the child knows now, what the model would work on next, and what to reinforce (`reinforce`: up to three names of the catalog's, the weakest first, of the skills the child got an answer wrong on and has not mastered; the first summary's email says the same of its session) |
| `GET`, `POST /v1/children/{id}/exam` | [The diagnosis as an exam](#the-diagnosis-as-an-exam-on-the-screen). `GET` returns `{open, finished}`: the sheet the child has open and the latest one handed in, each `null` when there is none. `POST` hands them a sheet (201) or returns the open one (200); 409 when the other form is not to be taken yet |
| `PUT /v1/exams/{id}/answers/{n}` | Keeps the answer to question `n`, from 1, in place of the one before: `{choice}`, an option from 0, `{typed}`, or `{}` for «No lo sé». One that cannot be read is 400 and is not kept. With any of them, `shown_ms` says how long the question was in front of the student since the page last said so, in whole milliseconds: the sheet [keeps their sum](#the-diagnosis-as-an-exam-on-the-screen). Anything else in its place is no time, and the answer is kept the same |
| `POST /v1/exams/{id}/finish` | Hands the sheet in and returns what it says; 409 while a question has no answer |
| `GET /v1/exams/{id}/questions/{n}/audio` | The question read aloud, where the package has it recorded (404 otherwise; the sheet's `audio` says which, as its `keys` says what a phone shows for a typed answer) |
| `POST /v1/children/{id}/attempts` | Answers reported by a guardian (the operator can also import past records) |
| `POST /v1/children/{id}/corrections` | "They already know this": override a skill |
| `GET /v1/children/{id}/memories?query=` | What is remembered, closest to the query first. With `groups=true` and no query, returns whole groups, newest first. Pass the returned `next` cursor as `before` to read older groups |
| `DELETE /v1/children/{id}/memories/{memory_id}` | Forget one thing |
| `GET /v1/children/{id}/reviews` | Notes from past sessions |
| `GET /v1/children/{id}/sessions?limit=` | The child's sessions for the family's app, newest first, the one going on now and those that never started included: `{sessions: [{id, status, created_at, started_at, ended_at, end_reason, engine, language, objective, on_device, reviewed}]}`. `status` is `created`, `active` or `ended`; `objective` is its `kind` and `subject` (or `null`), never the topic or day typed for it; `on_device` says a device ran it, `reviewed` that its review has run. Never what was said. 20, or `limit` from 1 to 50 (400 otherwise). For the child's own guardians only: the operator's token gets 403 |
| `GET /v1/children/{id}/sessions/facts?limit=` | For the playground's home, the child's latest sessions as facts, newest first: when, how long (`seconds`, `null` when the housekeeping closed it), what for (the objective's `kind` and `subject`), up to three skills by catalog name, exercises tried and right, the questions of a screening the session engine asked (`screening`: counted apart, since they are not exercises, and without how many were right), breaks, how it ended; never what was said, the topic typed or the review. Child sessions that started and ended; 3, or `limit` from 1 to 10 |
| `GET /v1/sessions/{id}` | Lifecycle only for the child's guardian or operator: status, fixed end reason, language, engine flag and remaining seconds; resume requires active status and current voice consent |
| `POST /v1/sessions/{id}/end` | Owner stops a session, including after voice consent is revoked. First close wins and queues one review |
| `POST /v1/sessions/{id}/reports` | A guardian of the session's child reports what Aule's AI said: `{about, reason, shown_seconds_ago?}`, `about` `answer` or `summary`, `reason` `offensive` or `wrong`. `201` with the report's id; another family's session is `404`, as is a summary before the review wrote one; the operator's token gets `403`; a session takes 20 reports, then `429` ([Reports of what the AI said](#reports-of-what-the-ai-said)) |
| `POST /v1/sessions` | A session and its room token. The platform opens the room through LiveKit's server API and asks for the tutor there, so the agent's token and the family's note never reach the person: their token only lets them into the room. 503 when LiveKit does not open it. A guardian can only start a child's session. Optional `objective`: what the family says the session is for, `{kind: homework, exam_prep, exam_review or explore, subject (one of the subjects, or other), topic (up to 200 characters), due (a date)}`; the supervisor plans for it first. Optional `engine: true` asks for the [session engine](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#sessions-run-by-the-session-engine) to run the session; the response's `engine` says whether it does. A session this route opens is operated from the web ([its surface](../../contracts/README.md#where-a-session-runs)), whatever the body says |
| `GET /v1/sessions/{id}/step` | Where a session the engine runs is, for the student's screen. 409 when the engine does not run the session or it has ended |
| `POST /v1/sessions/{id}/answers` | An answer typed on that screen: `{"answer", "explanation"?}`. Returns the new step; the tutor collects what to say about it with its next report of turns |
| `GET /v1/skills` | The skill catalog |

### Class days

A guardian chooses the days and the hour a student has class
([`class_days.rs`](src/class_days.rs)). A plan opens and closes nothing: a
student starts a class whenever they like. `GET /v1/me` has it in each of its
`children`, and `GET /v1/children/{id}` in its `child`, as `class_plan`: `null`,
or

```json
{ "days": [1, 3, 5], "time": "17:00", "studied": ["2026-12-28"], "signed_on": "2026-12-27" }
```

- `days` are ISO weekdays, 1 Monday to 7 Sunday, in order and each once. `time`
  is the family's own, from 05:00 to 22:00; `utc_offset_minutes` (-720 to 840)
  is sent with it and says where that is.
- `studied` are the dates of the family's current week, Monday to Sunday, on
  which the student had a class: a session of their own in which they said,
  wrote or tapped something, by the day it started, or an exam on the screen, by
  the day they handed it in. The reminders go by the same definition.
- `signed_on` is the date the student signed those days. Saving other days
  clears it; another hour, or the same days, keeps it. Only the date is kept:
  the drawing stays in the family's browser, and a body with any field is
  refused.

On the day of a class the worker emails each guardian who has `class_reminders`
(`/v1/me`), whatever `notices_by_email` says, from half an hour before the class
until it starts ([`notices/class_day.rs`](src/notices/class_day.rs)). It is on by
default; guardians who had their notices off when it was added started without it.
It looks once a minute, and does not make up for a class whose time has passed.
A family that saves the plan within that half hour has just seen the hour, and
is reminded from the next class on.
Students of one family with class at the same hour go in one mail. Nothing is
sent when the student already had a class that day, when the family could not
start one (`plans::admit`), or after three reminders in a row with no class since
the first of them, until the student has one or the family saves the plan again.
Each is claimed in `class_plans.reminded_on` before it is sent, once for each
plan and date: a mail that fails is not sent again.

With `AULE_WEB_PUSH_KEY`, the same reminder also wakes the browsers in which a
guardian turned it on ([`push/browsers.rs`](src/push/browsers.rs)), by Web Push
and with no service in between. It is a switch of each browser's, whatever
`class_reminders` says. The page subscribes with `web_push_key` from `/v1/me`,
which is `null` without the setting, and registers the address it is given with
`PUT /v1/push/tokens` as `web`. Only the push services of Chrome, Firefox, Safari
and Edge are taken as addresses. The push is empty, so nothing of the family goes
through them, and it is dropped if the browser is not reached before the class.
An address its service no longer knows is deleted.

### Learning statistics

Only a signed-in guardian of this family may use `/v1/children/{id}/statistics`.
GET returns `{"sex":null}` when no answer is held. A guardian may PUT a
choice, or include it as `consents.statistics` when creating a child. A
synthetic grant is shown below.

```json
{"granted":true,"sex":"female","locale":"es-PE","policy_version":"playground-statistics-v1"}
```

The answer is `female` or `male`, as reported by the guardian. The text is
available in `es-PE` and `en-GB`. To withdraw, send `granted: false` and omit
`sex`. A PUT returns only `granted`. Changes are serialized on the child and
committed in one transaction. The answer lives only in `child_statistics`.
Withdrawal removes it. Deleting the child or family cascades to that table.
The app appends proof of grants and withdrawals to `statistics_consents`,
without the answer. The original consent table has a frozen SQL check for
the three tutoring purposes. The tutor and roster have no statistics field.

### Kept to improve

What is said in a session is kept for 30 days (`improvement::HOURS`), to find
errors and teach better, only where a guardian said yes to exactly that. It is
an answer of its own: `GET` and `PUT /v1/children/{id}/improvement`, or
`consents.improvement` when creating a child, with
`{"granted":true,"locale":"es-PE","policy_version":"playground-improvement-v1"}`.
Each answer is a row of `improvement_consents`, and the last one counts. The
team's own test families (the ones no quota counts) are kept without asking,
until a guardian there says no. An experiment is never kept for this: others of
the family may speak in one.

The student's name is replaced by `***` in the turns once the review has read
them, or 2 hours after the session. Other names stay, so the text is not
anonymous. Taking the answer back deletes the turns of ended sessions at once,
and so do taking back `transcripts`, `olvidar` and an erasure. What went into
the session engine keeps its usual time. No route returns the text, and no
model is trained with it.

### Optional skill practice

`AULE_SKILL_PRACTICE=1` lets the platform offer a short practice sequence
inside a child's Spanish Mathematics session. The setting defaults to off.
Enable it only after deploying the compatible agent and checking the package.
Run `aule-platform check-content "$AULE_CONTENT_DIR"` before switching
versions. Keep the package in place until rooms using it have drained.

- A first meeting takes priority. A request for the whole course by title
  still starts the course when enabled. A more specific exploration matching
  one skill or alias at the closest eligible grade can open that lesson
  even when its name contains the course title. The platform cleans typed
  topics and catalog names the same way for matching. Homework, exams and
  unmatched topics keep their usual routing.
- With no requested topic, look for a recent checked difficulty at or below
  the student's grade. A newer independent success, a guardian correction or
  a decline in the last session can displace it. There is no automatic offer
  at an open first meeting.
- The offer opens the class. Before it, the agent says hello, that the tutor is
  an AI and, in a first session, that the family gets a summary. A class joined
  again after the student has answered leaves that out.
- An accepted offer presents a worked example on the board. Whatever is said of
  it goes on to the first question, unless it asks for something. Two practice
  items can each give two hints. A separate check uses the first response.
  Correct after help earns the same partial credit as assisted tutor work.
  Skips, silence and unreadable answers supply no evidence. A care response
  stops the script. A request to work on a photo, a decline, a change of
  subject or silence returns control to the ordinary tutor in the same room.
  Not being understood never does, once the offer is accepted.

A short pause during an exercise can prompt one offer of help after 25
seconds. Explicit thinking time suppresses the offer, including on reconnect.
After two clues, a further request for help tells the solution and goes on to
the next question. A wrong try before it is stored as unsolved. The request
itself is never scored. During the independent check it tells the solution and
ends the practice without credit.

Answers and explicit commands use the local readers. A sentence is graded when
it gives one result, in doubt or not ("creo que es 12, ¿no?"). When it names
several, or asks about one, Jev chooses which of them is the final answer, from
the stage, the utterance and the answers named in it. It never sees the right
one, and the platform does the grading. Its choice counts from 0.70 when one
answer was named and nothing else was asked, and from 0.90 otherwise. An answer
that is still uncertain, or any while Jev is unavailable, is said back with the
optional line `confirm` (`{answer}` is its place), over a plain yes and no, and
counts only after a yes. The voice gets each line
as written, so an answer with marks goes there in words: the option's first
reading in `lecturas`, or the number ("3/8" is "tres octavos"). A program
without that line asks again with `unsure`. After three unclear turns a
question has its solution told. An offer they have not accepted returns control
to the tutor and is not counted as declined.

A clause that only one option has names that option ("son 7 y queda 2" for
"Falta 1. Son 7 y queda 2"). When a sentence names none, or only a part of one,
Jev chooses among all the options on the screen and is not told which is right.
Where the unit of a key names a part, "3 octavos" and "3/8" both give the 3 of
a key in "octavos".

A clue asks a small question of its own, so the options stay off the screen
until the main question is asked again. Words after a clue that give no right
or doubtful answer to the main question return to it, and nothing is counted.

When configured, Jev also reads what other gated speech asks for, in the same
request. The platform rechecks care and the current revision before using a
reading. The agent accepts a teaching aside only for the next revision, using
the approved example or a single released clue. No new setting is needed.

The manifest may declare `tasks.path` and `tasks.grades`. Each listed grade
requires a corresponding lowercase JSON file in that directory, with
`grado` and `tareas` linked to the catalog. The loader checks a declared bank
even when practice is off. Without `tasks.program` it only validates the
bank. That file supplies format 1, locale, fixed lines and readers. Each
grade then supplies one `rutas` entry per skill, with a worked example,
an error to address, a read-only visual and optional aliases. Each route
requires two distinct practice items and two alternate exit items (`reto`).
An item supplies an exact numerical key or tappable alternatives, two hints
and a solution. A numeric answer may include the complete unit in `unidad`,
even when that unit contains several words. The loader checks both variants.
The evaluator records `practice-v3` for this reader. Home activities and
open tasks cannot be scored or selected.
See the [synthetic contract tests](tests/support/skill_practice.rs).

The existing `script`, `said` and `step` routes carry the sequence. An opening
marked `skill_practice` includes a revision. Each answer must carry the
revision of the prompt the agent showed. A stale request replays the current
prompt. An explicit `resume` hands the room back to the tutor. Only the
platform can authorize this transition. The progress record holds task IDs,
phase, counters and, until the next turn, the answer waiting for a yes. Checked
evidence and progress commit in the same transaction. The usual transcript and
memory consents still apply.

### Guided first meeting

`AULE_FIRST_SESSION=1` selects a guided first meeting for a child learning
in Spanish with a supported grade. It is off by default. The content manifest
must supply `sesion_cero.path`, a directory inside the mounted package.
`aule-platform check-content "$AULE_CONTENT_DIR"` checks the program, both
forms, their skill references and the interview routes offline. A server with
the setting off starts without a program that does not load, and logs why; with
it on, it does not start. The server
and worker read the same package. Deploy the compatible agent before enabling
the setting. Keep the package installed until rooms and their reviews drain,
even after disabling new meetings.

The Mathematics protocol carries the greeting, interview,
qualitative questions, screening and goodbye on the usual `script`, `said`
and `step` routes. The two interview policies work across subjects.
During a guided meeting, `converse` can only name `rapport` or `t1` for a
single aside. The [agent](../agent/PROMPTS.md#guided-first-meeting) owns
both policies. The grade selects questions. Age selects wording and time limits,
with a grade fallback when age is unavailable. Both interviews always run: how long each lasts depends
on the student, never whether it happens, and a wish to start the challenges
only cuts what is left of them to their required questions. A requested activity can wait
for the first meeting. A first meeting a room left unfinished comes first, even
before a requested activity: the next room takes it up in the same phase, at
the interviews' next unanswered question, after the program's `retoma` line
(optional; a room that takes up the challenges asks to go on with the
challenges' `retoma` instead of introducing them again). It carries which
questions were answered; their answers and the pet's name only under the
family's consent to memory and without `olvidar`, in the room that took them
up last, until the meeting ends or the consent is taken back. Form B comes at
least 21 days after finishing A, only when there is no requested activity, and
an unfinished one waits for such a session too. `GET /v1/children/{id}` says
how the first meeting stands (`first_session.status`: `not_started`,
`in_progress`, `finished` or `declined`; null where none is offered) and, in
`free_diagnosis`, whether that diagnosis is still to be finished: true until the
meeting ends, and false once the family erased what a session of the child
learned. A child who is offered none has its first session that counts instead.
It says nothing of the family's plan. The
family gets one summary per meeting, from the room that ends it. An explicit
stop ends the interview. The session and agent time limits still apply.

For new baselines both forms select by the pair's A identifier. If two
adjacent bands share a question pool, the band farther from the starting
level draws from the other end of the pool. This works in both directions,
so an easier question and a pass follow different paths. A pass keeps the
current band.
A resumed assessment and its follow-up keep the baseline's selection
rule. Question limits, scoring and the conditions for stopping stay the same.

The interview reads taps and words locally first. On an opted-in category
only, the existing Jev setting allows a typed choice from an unclear answer.
Missing or inconsistent scores and confidence below 0.85 leave it unresolved.
A model cannot grant permission, supply names, write the script or mark a
screening answer. The student must agree to start the screening. A skipped
or unreadable answer gives no evidence. A stated lack of knowledge steps
down without recording a wrong answer. A domain starts at the grade's core and uses three or four prompts.
A provisional lower bound needs three scored answers and the configured
posterior confidence. Six difficulty bands do not imply six distinguishable
placements in a short test. These seed thresholds lack population calibration.

The learner record keeps checked attempts and provisional levels separately
from memory consent. `GET /v1/children/{id}/skills` includes `screening`
when available, with grade, form, levels by domain and the baseline when
both forms have results. The review removes temporary interview state and
uses a template for the family summary. What is said in the meeting is stored
only under the family's consent to transcripts, for their fixed time, and a
student who asks to keep nothing (`olvidar`) has it deleted at once.
What the interviews learn is remembered under the family's consent to memory
alone. With it, the student is told when an interview starts (`recuerdo`,
required unless the program asks them) and can ask during the meeting to keep
nothing (`olvidar`), which also drops the pet's name and holds in a later room;
a program that still asks them keeps nothing after a no. The pet's name is the only thing the student says
that the interview keeps. Jev points at which of the answer's own words are
the name (a Noul, and a Choice among its runs of one or two words of letters),
so it never writes one; only when Jev does not answer do the program's own
readers (`nombre_antes`, `muletillas`, `no_es_nombre`) read it, in its language.
A pet's name is one word, or two after one of the program's `titulos` ("Don
Gato"): a person's full name is not a pet's, and a word of a disclosure
(`sensible`) is never one. Every word the first meeting recognizes is the
program's: disclosures (`sensible`), negation (`negacion`, `contraste`), an
option by its place (`posicion_1` to `posicion_4`, `opcion`, `excluye`) and
a whole-answer "forget it" (`olvidar_exacto`); the code holds none.
Then the readers of a child's name read it after the turn that heard it, and
nothing says or keeps it before they find it fine. It is dropped after the
room and, with the family's consent, becomes one memory. Each eligible fact is a
separate memory under the existing consent, embedding and deletion rules. Remembered preferences stay in memory so
revoking permission removes them without changing the family's own list.

### The diagnosis as an exam on the screen

`AULE_DIAGNOSTIC_EXAM` puts the diagnosis on the screen, in the manner of a
national school test: 20 questions, five of each area, the same for every
student of a grade and form, marked or typed with no conversation, hint or
clock. `team` gives it to the families of `AULE_ADMIN_EMAILS` alone, `1` to
everyone with a Spanish profile and a school grade. The platform does not start
with it on unless the package has `t2/examen.json` and whole sheets for every
grade and form ([`engine/first/exam.rs`](src/engine/first/exam.rs)).

- **Content.** `t2/examen.json` (`aule.examen/1`) names the areas and the four
  levels, each with the right answers it starts at. The questions are the
  bank's items with a key `examen`: `alternativas` (two to four, one
  `correcta`, the others with the `error` that leads to them) or `escribe`,
  with an optional `unidad`, `pregunta` and `figura` (a drawing of
  `contracts/visuals` with nothing to answer on it).
- **Words for going over it.** All optional, in the same `examen`
  ([`written.rs`](src/engine/first/written.rs)), and said word for word:

  | Field | What it is | At most |
  | --- | --- | --- |
  | `alternativas[].pista` | the hint for who gives that wrong option | 25 words |
  | `pista` | the hint for who does not know, or gives another wrong answer | 25 words |
  | `parecida.texto` | one more like it | 35 words |
  | `parecida.respuesta`, `acepta` | its answer, and up to six other ways to say it | 60 characters each |
  | `parecida.figura` | its drawing, as `figura`; without one, its words are drawn | |
  | `parecida.en_pantalla` | how those words are written on the board, where the spoken ones read badly | 60 characters |
  | `parecida.pista` | its hint | 25 words |
  | `ensena.dice` | a mistake Aule says, for the student to correct | 32 words |
  | `ensena.comprueba` | the question that shows it is wrong | 25 words |
  | `ensena.verdad` | what is right | 40 words |
  | `ensena.respuesta`, `acepta` | the value a student may correct it with, which `dice` may give too as data, and up to six other ways to say it | 60 characters each |

  A text also has at most eight characters for each of those words, and no
  braces. A hint does not say the answer's number, unless the question does.
  An answer is a number or a name, not a yes or a no. With a minus sign it is
  what the agent reads with it: a number, values that differ or an expression
  («−3», «−9 y 9», «4n − 2»), and not «3-4 años».
  `ensena` needs a `parecida`: it comes once that is solved. In either,
  `verificar` is for the content's own checks: it is not read here or sent.
- **Sheet.** Kept as it was handed out, with each answer as it is given: left
  halfway, it is taken up on any screen. It goes to the page without its key.
- **Time.** Decided by the owner on 30 Dec 2026: how long each question was in
  front of the student is measured and kept, and shown nowhere. It is for the
  team to calibrate the sheets: the questions that take long, and the answers
  that came too fast to have been read. The sheet stays one with no clock, and
  no mark, level, band, plan, order of questions or word to the student, the
  family or the tutor comes from it.
  - *Measured* by the page
    ([`exam-time.ts`](../playground/web/src/exam-time.ts)): the time the
    question was the one on the screen in a tab that is seen. Not while its
    answer is on its way, the sheet is paused or left, the tab is hidden or the
    phone's screen is off, nor on the screen that says the result.
  - *Sent* with the question's answer, «No lo sé» too, as `shown_ms`: what was
    counted since the page last sent it. An answer passed again as it was is
    sent again for its time, and stays the answer it was, marked and given
    then.
  - *Kept* with the answer, in `exams.answers`: `shown_ms`, whole milliseconds,
    the sum of the question's visits, and never more than five minutes
    (`SHOWN_MS_MAX`). Past that a screen was more likely left open than worked
    at, so the ceiling reads as "five minutes or more".
  - *Never needed.* It is the page's word. A time that is missing, or is not a
    whole number that is not negative, is no time, and the answer is kept the
    same: a page from before, which sends none, works as it did. An answer kept
    before this has none, and nothing fills it in. What was counted of a
    question is lost if the page is closed before that question is next
    answered.
  - *Read* from the sheet alone: no route returns it, nothing logs it, and it
    goes when the child's exams are erased.

    ```sql
    select n::int as question, questions -> (n::int - 1) ->> 'item' as item,
           (answer ->> 'right')::boolean as answered_right,
           (answer ->> 'shown_ms')::int as shown_ms
    from exams, jsonb_each(answers) as kept(n, answer)
    where id = '<the sheet>'
    order by question;
    ```
- **Result.** The level is over the whole sheet; a question left as not known
  counts as not right there, and is no evidence for the learner model. The
  cut-offs are the package's estimate, not an official result, and the page
  says so. The bank's provisional band of each area goes to the tutor's plans
  (`screening`), never to the family as a level.
- **First meeting.** Its challenges are not asked: it is its two interviews
  and the goodbye. Where a usual line speaks of challenges the package writes
  another: by the line's name in the program's `sin_retos`, or in a `sin_retos`
  beside the `decir` of a reply to the tutor and the `eco` of an answer. A
  question marked `retos` is left unasked. A child with nothing measured and no session that
  counts does the exam first: `exam.due` in `GET /v1/children/{id}`.
- **Going over it.** `POST /v1/sessions` with `exam_question: {exam, question}`
  opens a session on one question of a sheet handed in, and the next two to go
  over. The tutor is told each question, what was answered, the key and the
  usual mistake behind it. The agent gets them too, with their drawings
  and whether each was answered (`exam_review.questions`), and follows in code which one is at hand, which is
  the one it keeps on the board, and whether it was answered right. In
  `exam_review.rest` it has the numbers of the other questions, for a student who
  asks for one: those `solved` in the exam, those missed that a session went over
  `before`, and those left for `later`. No exercise
  there is one to find the level: the student is always told whether they are
  right. The words written for it are looked up by the item's id when the
  session starts, and sent as `written` with the question while the item's
  text, options and answer are still the sheet's: a sheet handed in before them
  has them too. The agent says them in code, and the model speaks where code
  cannot read the student. A mistake said on purpose is marked in what the
  supervisor reads of the conversation: it is no evidence.
- **The plan it leaves.** `plan` in a finished sheet: up to six topics, by the
  catalog's names, each `{name, learned}`. They are the skills of the questions
  not right, those answered "No lo sé" among them, the weakest area first and each after those
  it builds on. `learned` once the child came to master it, and it stays when
  the skill fades. A class with nothing asked for goes on with it
  (`sheets::next_topics`): the next two topics take the place of what the
  learner model would go on with or start, beside what is to be refreshed, and
  guided practice opens only on the next one. Homework, an evaluation or a
  topic of the family's comes before the plan.
- **Again.** The other form, 21 days after the first was handed in.
- **Telling the family.** Handing a sheet in writes `exam.finished.v1` with it,
  ids alone. From it the worker mails each guardian who takes notices by email,
  in their language ([`notices/exam.rs`](src/notices/exam.rs)): how many were
  right, the level by the package's name for it, that it is Aule's estimate and
  not an official result, and a button to the student's plan on the page
  (`?page=plan&student=`), which leads to the result. Nothing of what was asked or answered. A sheet is told of once, however
  often it is handed in or its event delivered: `exams.told_at` is set before
  the mail goes, and a mail that could not be sent is not sent again. That
  column comes from [schema sync](#changing-the-schema). It is a mail alone: no
  notice in the app and no push, whose kinds and words are a session's. A sheet
  handed in before the event existed has none, and nothing looks for those.

### Remembering between lessons

The mathematics engine uses the first interest the bank recognises from
the family's list. If there is none and the session has permission, it
looks for the newest remembered preference the bank can use. Preferences
about pace and hints remain available to the planner.

The live supervisor receives up to three observations, one per group.
A search ranks by cosine distance. When either vector is missing it uses
Spanish and English word matches, then recency. During partial recovery
the two lists alternate, starting with the stronger word match. Items
without a vector or matching words come last. A blank search returns
the latest groups. A live lookup waits at most two seconds for the model;
the supervisor's advice comes that much later, the tutor's answer does not. The
request goes on after that, so a model still loading is ready for the next
lookup. `serve` has it loaded when it starts and `compose.yaml` keeps it loaded.

If a batch fails validation or the embedding model is unavailable, the worker
saves the text. With embeddings configured, each minute it can queue a repair
for one child. A job holds only the child's id, processes up to eight
observations and runs behind ordinary jobs. It checks consent before the
request and again before filling missing vectors. A repeated observation
can also fill a missing vector in place. Neither path changes the date
or restores a deleted row.

### Reports of what the AI said

Google Play's AI-Generated Content policy asks an app that makes content with
AI to let people report offensive output without leaving it, and to use the
reports in its filtering; Apple's App Review Guidelines (1.2) ask for a way to
report and a timely answer. A family reports an answer the tutor gave in a
session, or the summary its review wrote for them, as `offensive` (or not
right for a child) or `wrong`: the playground's «Reportar» under each answer
and under each summary calls `POST /v1/sessions/{id}/reports`
([`reports.rs`](src/reports.rs)), and the family app can through its
pass-through, where its own «Reportar» is still to be built. Only a
guardian of the session's child's family can: another family's session and
one with no child are `404`, and the operator's token is `403`.

A report is kept in `ai_reports`: the session, what (`answer` or `summary`),
why, when it was sent and, for an answer, about when it was shown. The page
says how many seconds ago it showed the answer (`shown_seconds_ago`, 0 to
86400), since its own clock may be wrong, and the platform dates it from its
own clock, never before the session began; a page that does not say leaves the
report without that time. It holds no words, and the body's other fields are
not read: what the tutor said stays only where it was already kept, the
session's turns for as long as the family's choice keeps them, and the summary
with the family's account. A report goes when its session does. A session
takes 20 reports (`reports::MOST_PER_SESSION`); the next is `429`.

The team is mailed the same day, once for a session and reason, as for a
safeguarding flag (`alerts::tell_ai_report`, `team_alerts` with the topics
`report_offensive` and `report_wrong`): a job queued in the report's own
transaction (`ai_reported`), tried again later when no mail could be sent at
all. The mail goes to every address of `AULE_ADMIN_EMAILS` and never to the
family, who gets no notice, mail or push about it. It is fixed text in
English: the reason, what was reported and about when, the family's name and
id as the team's console shows them, the session's id, how many reports of
that reason the session has, and how long the session's transcript is kept,
so that a person reads the reported answer before it goes. Its subject is the
same for every report. It holds no words and no child's name. Without mail
settings or team addresses the report is still kept, the alert stays in
`team_alerts` with no `mailed_at`, and the log says so as an error.

`ai_reports` comes from its entity at start ([Changing the schema](#changing-the-schema)):
no SQL migration was added, and an image from before it starts on a database
that has it and ignores it. To go back, start the earlier images; with the
platform and the worker stopped, `drop table ai_reports`, `delete from
team_alerts where topic like 'report\_%'` and `delete from jobs where kind =
'ai_reported'` take out what it left, and which answers were reported is
lost. An earlier worker that finds an `ai_reported` job fails it as an unknown
kind and goes on.

### Which provider hears a family

The agent hears every session through the speech recognition provider its own
setting names (`AULE_STT`), unless Aule's team chose another for the family: on
the family's page of the [console](../admin/README.md), which calls
`PUT` or `DELETE /v1/admin/families/{id}/hearing`. Only the team can
(`auth::Staff`: a team member's session or the operator's token), and the log
names who did, as for a granted plan. The values are the `family_choices` of
[`contracts/speech/hearings.json`](../../contracts/speech/hearings.json),
`deepgram` and `assemblyai` today; the table's check holds the same.

The choice is per family because a child's voice goes to the provider that
hears the session: two providers are compared with the families that take part,
never by changing the setting for every family at once. A session of a child of
that family takes the choice when it is opened, a test the team runs with that
child's profile included: its dispatch carries `hearing`, or nothing when none
was chosen. Choosing another changes nothing in a session already open. The
agent takes the dispatch's `hearing` only when it has that provider's key, and
otherwise hears through its own setting and says so in its log. Which provider
did hear a session is what the agent reports at its end (`stt` in `metrics`),
shown with each session on the family's page.

The platform reads `AULE_STT` only to name the agent's setting on that page
(`default`): the same env file gives it to both. An installation that gives the
platform no `AULE_STT` shows no name.

`POST /v1/sessions` accepts an optional `speech_locale` for speech recognition, such as
`en-GB` or `es-419`. Use two lowercase ASCII letters for the language, a hyphen, and
two uppercase ASCII letters or three ASCII digits for the region. A malformed tag returns 400.
The platform forwards a hint when its language matches the session's teaching language,
which comes from the request, the child's profile, or the default `es`, in that order.
The agent decides whether its recognizer supports the hint. The session record keeps
only the teaching language (`es` or `en`).

### Devices

| Route | Caller | What it does |
|---|---|---|
| `POST /v1/devices` | operator | Registers devices as they are made: serial, HMAC key, model |
| `POST /v1/firmware` | operator | Publishes a firmware version for a model. A version is never replaced |
| `GET /v1/devices` | guardian, operator | The family's devices |
| `POST /v1/devices/claim` | guardian | Links the device that shows this code, optionally to a child |
| `PUT`, `DELETE /v1/devices/{id}` | guardian, operator | Choose the child who uses it; unlink it |
| `POST /ota/` | device | Check-in: the time (always UTC), newer firmware if there is any, the code to show while it is not linked, and once it is linked the device bridge's WebSocket address (`AULE_DEVICE_WEBSOCKET_URL`) |
| `POST /ota/activate` | device | Signs the challenge that came with the code. 200 once linked, 202 while waiting for a guardian |
| `POST /ota/session` | device | Starts a session for its child, operated from the device ([its surface](../../contracts/README.md#where-a-session-runs)). Signed with a fresh timestamp; each signature works once |
| `GET /ota/session/check` | device bridge | Whether the session of the room token in `Authorization` is open: 204, 410 once it ended, 401 for a token this platform did not sign or whose time is up. Behind the edge secret like the device routes, and not one of the devices' Worker's routes |

`/ota/` and `/ota/activate` follow the check-in and activation protocol of xiaozhi-esp32. `/ota/session` is Aule's own: the body is `{"serial_number", "timestamp", "hmac"}`, where `hmac` is HMAC-SHA256 of `session:<serial>:<timestamp>` under the device's key, in hex. The requests and answers, the signed messages and test vectors are contracts in [`contracts/device/`](../../contracts/README.md#device-routes), and the tests check the routes against them. Devices reach these three routes through their own Cloudflare Worker and the tunnel (`infra/edge/README.md`, «Devices»); with `AULE_DEVICE_EDGE_SECRET` set, they answer 404 to any request without that Worker's secret in `X-Edge-Secret`.

### Reconnecting to a session

Rooms issued for the web and devices stay open for up to 120 seconds after the
last non-agent participant disconnects. The platform opens a room before the
person joins it, and the tutor waits there. A room nobody joins within 30
seconds is closed: the session never starts, and the tutor closes it with
`end_reason: "device_offline"`, so it counts for nothing and the family can
start another at once. A first join later than that, with the same token,
opens a room with no tutor in it; the client should end that session and start
another rather than wait (the playground says the tutor could not come in, and
its «Terminar» does that). A client should retry with
the same room, participant identity and still-valid token. It must not call the
session creation endpoint on every network retry: that creates another session. A
successful rejoin while the room and tutor remain running preserves their
state and uses the existing session's allowance. The session's normal time
limit, consent checks and explicit end still apply.

This grace period covers short transport interruptions, not a device reboot,
an expired token or a crashed tutor.

### A tutor that is gone

A tutor whose agent crashed, or whose worker restarted, never reports the end
of its session. Every 15 seconds the worker asks LiveKit's server API
(`ListParticipants`, with a token for that one room) whether each open
session's room still has an agent in it. A session whose room LiveKit says has
no agent, or no longer exists, at two checks 30 seconds or more apart is closed
with `end_reason: "agent_lost"`. From then on the device
bridge's check answers 410, the family's page says the session ended, and the
child can start another at once: a session closed this way does not count
towards the family's sessions of the day. When LiveKit cannot answer, or
answers with anything but its own "room not found", nothing is closed and the
wait starts again; the housekeeping's close after 3 hours (`device_offline`)
stays for that case. The firmware's LiveKit transport and
recovery still need implementation and tests on a board; the signed device
route alone does not prove that a device can reconnect. Clients should show
that they are reconnecting, retry with bounded backoff, and preserve the
physical microphone switch. Do not replay buffered speech after reconnecting.

### The store (its own token)

The store's calls carry `AULE_STORE_TOKEN`, never a family's or the team's; [BILLING.md](BILLING.md) has their bodies.

| Route | What |
|---|---|
| `GET /v1/store/catalog` | What the store shows. The device: `available`, `price_cents`, `shipping_cents`, `currency`, `delivery`, `included_months`, `coverage`. The plans a family can buy, `plans`: the active tiers with a price, by `position` and then `id` (`[{id, name, price_cents, currency, sessions_per_week, minutes_per_month}]`, a cap null for none; a tier the team only grants, at no cost, is not there). The `trial`: `{sessions: 4, days: 30}`. And `closed_beta`: whether new families wait for the team (`AULE_CLOSED_BETA`) |
| `POST /v1/store/orders`, `GET /v1/store/order?id=` | A device order, and where it stands |
| `POST /v1/store/complaints` | A sheet of the Libro de Reclamaciones |

### Aule's team

The operator's token, or a signed-in guardian whose address is in
`AULE_ADMIN_EMAILS` (`auth::Staff`); a family's token gets 403. The team's
console (`apps/admin`) signs its members in with codes of their own, or with a
passkey (the first four routes, which need no token). What the team reads about
the families is what it needs to look after them: never what a child said.

[Voice handoff](../../contracts/session/teacher-handoff.md) requires a console
session (`auth::TeamMember`) and membership in `AULE_TEACHER_EMAILS`, an optional
subset of `AULE_ADMIN_EMAILS`. Leave it empty to disable the feature. A teacher
still has the team's existing privileges. This is intended for existing staff.
The live list returns an opaque offer only for a compatible worker. The platform
rechecks the lesson and the family's voice permission on each exchange. Calls
are bound to the current teacher login and held in one process. Deploy the
platform and worker together. A restart ends pending and active calls.

A team member's passkeys for the console take more than that
(`auth::TeamMember`): a session the team's sign-in opened, which lasts 12 hours,
and never the operator's token or a 30-day session, a team member's own from
the playground included; anything else is the same 403. Only the passkey's
public half is kept (`team_passkeys`), and the platform checks every ceremony
with webauthn-rs, for the relying party `AULE_ADMIN_PASSKEY_RP_ID` and the one
origin `AULE_ADMIN_PASSKEY_ORIGIN`, with user verification required. A
ceremony is kept in the platform's memory for 5 minutes (the browser gets 4)
and works once, so a restart drops the ones in progress.

A passkey sign-in needs no address: the passkey says whose it is, and its owner
must still be in this platform's `AULE_ADMIN_EMAILS`. The answer names the
owner's address, for the console to check against its own list too. It opens
the same 12-hour session a code does, tied to the passkey: deleting the
passkey ends every session it opened. It keeps the counter and backup state
the library read. A counter that did not go up, once the signature is checked,
means a copy of the key is in use, as the library warns: the passkey is
deleted, with the sessions it opened, and its owner is mailed. A sign-in the
browser says ran in a frame of another site is refused too; the library
checks that only when a passkey is made. Every refusal is logged with its
reason in fixed words, and nothing of the passkey.

Passkeys are optional: a member who has one still gets codes. Making them
required is the owner's decision, to be made in `signin::team_start` and
`team_verify`; a member who lost every device would then need the operator to
delete their rows in `team_passkeys`.

So the code alone has to hold. The team's code is twelve characters of
`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, the alphabet a device's code uses, with no
look-alikes (no `0`, `1`, `I` or `O`): 32^12, about 1.2 x 10^18 codes. The
limits are the ones a family's code has, five tries a code and five codes an
hour for an address, which let an address be guessed at 219,000 times a year:
against six digits that is one chance in five in a year, against twelve of
these characters about one in 5 x 10^12. It is mailed in groups of four
(`K7QF-2MXP-9RTA`) and taken in either case, with or without the hyphens, or
with spaces; what is not twelve characters of the alphabet is the same `403`
and costs the pending code no try. A family's code is unchanged: six digits.

Whenever a session of the console is opened, by a code or by a passkey, every
address in `AULE_ADMIN_EMAILS` is mailed one fixed line: who, when (in the
configured local time) and how (`alerts::console_opened`), under a subject
that names nobody. The member who signed in gets it too, and is the one to
know it was not them. The mail is a job queued in the transaction that opens
the session, so it goes out even if the platform stops right after and the
sign-in does not wait for the mail server; the job keeps the member's id, not
their address. It is tried again while no mail at all could be sent.

| Route | What it does |
|---|---|
| `POST /v1/auth/team/start` | `{email}`: a code for the team's console, twelve letters and digits (above), mailed only to an address in `AULE_ADMIN_EMAILS` that has a guardian account. Every address gets the same `204`. These codes are kept apart from a family's, so asking for one leaves nothing a family's sign-in can read or use up: they have their own five an hour |
| `POST /v1/auth/team/verify` | `{email, code}`: `{token, expires_in_hours: 12}` for the code `team/start` mailed, a session of 12 hours instead of a family's 30 days. It never makes an account; anything else, a wrong or used code included, is the same `403`, and five wrong tries burn the code. The team is mailed that the session was opened |
| `POST /v1/auth/team/passkey/options` | What the browser needs to sign in with a passkey, `{ceremony, options: {publicKey}}`, for `PublicKeyCredential.parseRequestOptionsFromJSON`: the same for everyone, with an empty allow list (the browser's picker shows whose passkeys they are), user verification required, and no forced autofill |
| `POST /v1/auth/team/passkey/verify` | `{ceremony, credential}`, with `credential` as the browser's `credential.toJSON()` (16 KiB at most): `{token, expires_in_hours: 12, email}`, the session a code opens, for the team member whose passkey signed, and their address for the console's own check. Anything else is the same `403`: an unknown, used or expired ceremony, a ceremony the browser says ran in a frame of another site, a passkey nobody has, a user handle that is not its owner's, an owner no longer on the team, or one the library refuses (user verification, origin, RP id, signature, a change of backup eligibility, or a counter that did not go up, which also deletes the passkey) |
| `POST /v1/admin/passkeys/options` | What the browser needs to create a passkey for the caller, `{ceremony, options: {publicKey}}`, for `PublicKeyCredential.parseCreationOptionsFromJSON`: discoverable, with user verification, attestation `none`, and the caller's own passkeys excluded. The ceremony is bound to this session, which must have been opened in the last 15 minutes (`409` otherwise: sign in again); a session has one at a time, and a new one replaces it. The user handle is random, the same for all of a member's passkeys, never their guardian id; the name shown is their address. `400` at 10 passkeys |
| `POST /v1/admin/passkeys` | `{ceremony, label, credential}`, with `credential` as the browser's `credential.toJSON()` (16 KiB at most): the passkey, kept once the library has checked it. `201 {id, label, created_at, last_used_at}`, and the member is mailed that a passkey of that name was added, where mail is set up. `409` when the session's sign-in is no longer from the last 15 minutes, as at the start: the ceremony outlives what was left of it. `400` for a name that is not 1 to 60 characters on one line, a ceremony that is unknown, used, expired or another session's, a credential the browser says is not discoverable, one the library refuses, one already registered to anyone, or an eleventh |
| `GET /v1/admin/passkeys` | The caller's own passkeys, newest first: `{passkeys: [{id, label, created_at, last_used_at}]}`. Never a credential id, a key, a handle, a counter or a flag |
| `DELETE /v1/admin/passkeys/{id}` | Deletes one of the caller's own, and every session it opened: `204`. Someone else's is the same `404` as one that never was. A team session is enough: deleting gives nobody a way in |
| `GET /v1/admin/families` | The families, newest first, each with its guardians' addresses, how many children, its plan now (`standing`, as `/v1/me/plan` has it), its recorded acceptance date (`beta_accepted_at`, null if none is recorded), the link it came by (`source`) and how much it used Aule in the last 7 and 30 days. With nothing asked, the newest 300. `q` finds a family by its name or a guardian's address (any part, whatever the case; 100 characters at most), `source` by a link code and `status` by the plan it has now (`trial`, `diagnosis`, `card_trial`, `paid`, `granted`, `none`, `team`, `free` or `waitlist`); an empty one is no filter. `limit` (1 to 300) and `before`, the `next` of the page before, page through them. `total` is how many match `q` and `source`, and null with a `status`: a plan is worked out family by family, so a search by plan looks at 300 at most, and its page can come back short with a `next` that goes on from where it stopped. `sources` is every link code with its number of families, the most first (100 at most) |
| `GET /v1/admin/families/{id}` | One family's page: its name, link and sign-up date; when the team accepted it into the beta (`beta_accepted_at`); its guardians (name, address, language, how they get notices; 10 at most, oldest first); its children (nickname, age from the year of birth, grade, and for `voice`, `transcripts` and `memory` the current answer, `granted`, with when and how it was given: `at` and `source`, null when never answered; 20 at most); its plan now (`standing`), its `trial` (`started_at` and `ends_at`, as the trial runs or would once the plan it has now ends, null while it has not started; the sessions `used` of it, and its `sessions`; the whole of it null when the trial with a card took its place), every plan it has had, paid, granted or a card's free days, with its `tier_id`, the note and who on the team granted it (`granted_by`, null for the operator's token; 50 at most, newest first: a grant the team ended shows the days it ran); its `sessions`: how many `started`, the latest start, and how many are `open`; and its `hearing`: the speech recognition provider the team chose for it (`choice`, null for none), the agent's own setting (`default`, null when the platform is not told it) and what can be chosen (`choices`). Never a child's notes, interests or tutor, the id of a guardian or a child, who recorded a consent, a card's token, or anything said in a session. 404 for a family that is not there |
| `GET`, `PUT`, `DELETE /v1/admin/families/{id}/session-duration` | Staff can read, set or clear a fixed length for this family's new student sessions. PUT takes `{"minutes":45}` with a whole number from 1 to the installation ceiling. Each method returns `minutes`, null when the grade's usual timing applies. Fixed sessions have zero optional minutes. The installation ceiling and any remaining plan minutes still apply. |
| `GET /v1/admin/families/{id}/sessions` | Its sessions, newest first, started or not: when, `seconds` (null for one that never started or that the housekeeping closed), `status`, `end_reason`, `engine`, `via` (`web` or `device`), the child's nickname, the audience and `hearing`: the provider that heard it, as its agent said at the end (null until then, and for a session that never reported). 20 to a page, or `limit` from 1 to 50; `before`, the `next` of the page before, goes on. No id, room, token, objective or anything said |
| `GET /v1/admin/families/{id}/notices` | The notices it was sent, newest first: `kind`, when, about which child, and when they were read, mailed and pushed; never their words. Paged like its sessions |
| `GET /v1/admin/settings/primary-pace` | Team timing for new primary sessions. Returns `planned_minutes`, `extra_minutes` and the installed `ceiling_minutes`. The initial preference is 20 minutes plus 10 optional minutes, capped to that ceiling. The ceiling is the lowest of the platform limit, the explicitly configured agent limit and the exercise engine's 90-minute maximum. |
| `PUT /v1/admin/settings/primary-pace` | Save both whole-minute values together. Planned time must be positive and their sum must fit the ceiling. An extension of zero disables the offer. Returns the settings that took effect. |
| `GET /v1/admin/settings/family-limits` | What a family may use besides its plan: `trial_sessions` (null is no cap), `trial_days`, `sessions_per_day` (null is no cap) and `card_trial_days`, the free days a card has before its first charge (3 to 30, as the family is mailed two days before it; null, the default, asks for no card). |
| `PUT /v1/admin/settings/family-limits` | Save the four together; one left out is an error, not a cap taken away. They apply at once, to the trials going on too, except that a trial without a card that began before `card_trial_days` was set goes on to its end. Setting it needs [a statement run by hand](#changing-the-schema) first: until then it is a `409` and nothing is saved, while null is saved as always. |
| `GET /v1/admin/settings/spanish-tutor-voice` | Returns `voice`, `default` and `voices` (each with `id` and `name`). The default is `mascot`. Saved choices take precedence. |
| `PUT /v1/admin/settings/spanish-tutor-voice` | Accepts `voice` set to `mascot`, `aai-dalma` or `aai-ainhoa`. New Spanish rooms carry this setting in `spanish_tutor_voice`. English rooms omit it. |
| `GET /v1/admin/sessions/open` | Who is in a session now, newest first: the family and its id, the child's nickname (null for the operator's own tests), `status` (`created` while starting, `active`), when it was made and started, `engine`, `via` and `overdue`: open longer than the session's length and 50 minutes more (`overdue_after_minutes`), so more likely stuck than running; the housekeeping closes it after 3 hours. `open`, `starting` and `overdue` count every open session, the team's tests too; the list stops at 100 (`more`). Before a deploy that restarts the playground or the agent, `open` should be 0 |
| `POST /v1/admin/families/{id}/grant` | Gives the family the plan for `days` (1 to 366) from now, with an optional `note` of up to 500 characters and an optional `tier_id`, an active tier (`paid` when left out). Records who on the team granted it, and accepts the family into the beta if it was not |
| `DELETE /v1/admin/families/{id}/grant` | Ends what the team granted, from now. A paid plan is not touched |
| `POST /v1/admin/families/{id}/beta` | Records acceptance and returns `{family_id, beta_accepted_at, standing}`. Only closed mode requires approval. Repeating the request preserves the original date and approver |
| `DELETE /v1/admin/families/{id}/beta` | Takes the acceptance back: while the beta is closed the family waits again, from its next session. The same answer, with `beta_accepted_at` null. `409` while the family pays: a paid plan or a device's months running or waiting their turn, or a monthly renewal it authorized and has not cancelled |
| `GET /v1/admin/tiers` | Every tier, the lowest `position` first: `{tiers: [{id, name, price_cents, currency, minutes_per_month, sessions_per_week, active, position}]}` |
| `PUT /v1/admin/tiers/{id}` | Creates the tier or changes it, and answers with it. `id` is 1 to 32 lowercase letters, digits, `-` or `_`, starting with a letter. Body: `name` (1 to 60 characters), `price_cents` (0 to 1000000; 0 is a tier the team grants and nobody buys), `currency` (`PEN`), `minutes_per_month` (1 to 43200) and `sessions_per_week` (1 to 168), each null for no cap, `active` and `position` (0 to 1000). A field left out stays as it is, so changing one resets nothing; a new tier needs `name` and `price_cents`, and is otherwise active, first and without caps. A tier is never deleted: `active: false` retires it. A change applies to what is bought or granted from then on: a plan already paid or granted, and the renewals of a checkout, keep what they were bought with. With `paid` retired, a grant must name its `tier_id` |
| `PUT /v1/admin/families/{id}/hearing` | `{"hearing": "deepgram"}` or `"assemblyai"`: the provider that [hears this family's sessions](#which-provider-hears-a-family), from the next one that is opened. Answers with the family's `hearing` as its page has it. `400` for any other value, `404` for a family that is not there. The log says who chose it |
| `DELETE /v1/admin/families/{id}/hearing` | No choice: the agent's own setting again, from the next session. The same answer |
| `GET /v1/metrics/weekly?weeks=12` | [Pilot outcomes](#pilot-outcomes) by local sign-up week and source link. Staff and developer families are excluded. |
| `GET /v1/metrics/daily?days=14` | One object per day, newest first: sessions (started, never started, under a minute, median length, seconds to start), how the talk was shared, exercises (posed, not checkable, correct, failed, first-try rate, hints, and how many had their answer said by the tutor while still open), turns stopped by each safety gate, sessions warned and closed for not working, what the agent measured, what reached the family, and `cost_usd`: what the day's sessions cost by service (the tutor's model, speech to text, the voice, the platform's own model calls), in total and per hour of session, from the measured usage and the dated list prices in `metrics.rs`. Speech to text is the seconds the agent reports (`stt_seconds`: the audio sent to Deepgram, and for a session [heard through AssemblyAI](#which-provider-hears-a-family) the time its connection was open, which is what each bills), at Deepgram's list price a minute; AssemblyAI's is 2.7% less. Counts, rates, durations and dollars only |
| `GET /v1/metrics/method-gaps` | What to curate next: each school method and catalog skill that a plan found no guide for, the most asked for first (200 at most): `{gaps: [{method, skill_id, skill, plans, last_at}]}`, with `skill` the catalog's name and `method` `desconocido` for children whose guardian chose none. See [The school's method](#the-schools-method). Ids, counts and dates only |
| `POST /v1/mcp` | The [MCP server for the team's agents](#mcp-for-the-teams-agents): one JSON-RPC 2.0 message per request; a request gets one JSON answer, a notification `202` with no body. Tools give the numbers above, the families by id and figures only, tiers, grants and the closed beta. Never a name, an address or anything said |

The daily report leaves out staff and developer families, simulated students among
them. `sessions.team_started` counts the sessions they started, and `cost_usd` still
has every session, since each one is paid for.

In the daily report, `exercises.practice_resolved` counts practice exercises that
ended with a correct answer or exhausted the available hints. Diagnostic questions
and unfinished exercises fall outside that count. `practice_first_try_right`
counts those the checker marked right on the first try. Dividing it by
`practice_resolved` gives `first_try_rate`, rounded to two decimals. A day with
zero resolved practice exercises has zero for both counts and `null` for the rate
and `hints_per_exercise`. The tutor's answer disclosures are counted separately.

### Pilot outcomes

Each family belongs to one Monday–Sunday sign-up week and one source. Sum
counts before dividing. A zero denominator means the observation period is
still open. The plan and pilot exclude operator sessions, sessions shorter
than two minutes and sessions lost to a service failure.

| Count | Definition | Denominator |
|---|---|---|
| `with_profile` | Has at least one student | `families` |
| `started` | Completed a session of at least ten minutes | `families` |
| `repeated` | Three sessions in the first seven days | `week1_over` |
| `week4` | A session on days 21–27 after the first | `week4_over` |
| `trial_completed` | Four completed sessions outside plan coverage in the first 30 days after the first session | `families` |
| `paid` | At least one approved, positive tutoring payment with a matching paid month | `families` |
| `renewed` | A second paid period starts exactly when the first ends | `first_month_over` |

Completion requires a known session length. The pilot uses a fixed 30-day
window even when a closed-beta grant extends a family's trial access.
A card's free days are no plan coverage here: their sessions count for
`trial_completed`, and a family on them has paid nothing yet.
Trial and purchase shares show progress to date. Only families whose first
paid month has ended enter the renewal rate. Device orders, refunds and
grants are excluded from purchases.
The legacy `paying` field includes certain grants after day seven and remains
available for older clients. Use `paid` to measure purchases.

`children` counts students whose first session falls in the reporting weeks.
Compare `back_in_week1` with `week1_over` and `back_so_far` with
`with_a_session`. The `talk` block reports the median student turns per
minute, including breaks, and the number of measured sessions.

### MCP for the team's agents

`POST /v1/mcp` lets the team's AI agents (Claude Code and the like) read the
service's numbers and act as the team, over the Model Context Protocol
([`mcp.rs`](src/mcp.rs)). It is MCP's streamable HTTP transport in its
simplest, stateless form: one JSON-RPC 2.0 message per `POST`, one JSON answer
for a request, `202` with no body for a notification; no stream (`GET` is
`405`) and no session. It speaks the protocol versions `2025-11-25`,
`2025-06-18` and `2025-03-26`, answers `initialize` with the client's when it
is one of them and the newest otherwise, and refuses a request whose
`MCP-Protocol-Version` header names another (`400`). A message that is not
one gets `400` with a JSON-RPC error; an unknown method or tool, a JSON-RPC
error; a tool's refusal (an argument out of range, a family that is not
there) is its result with `isError: true`, for the agent to read.

Who may call it is who may call the team's routes (`auth::Staff`): the
operator's token or a team member's session, as a Bearer token. A family's
token gets `403`, none `401`. Each tool calls the same Rust as the route it
mirrors, and every call is logged with who made it (`plans::who`, never an
address) and the tool's name, never its arguments.

| Tool | Arguments (all required) | What it gives |
|---|---|---|
| `metrics_daily` | `days`: 1 to 90 | What `GET /v1/metrics/daily` gives, with `cost_usd` |
| `metrics_weekly` | none | What `GET /v1/metrics/weekly` gives for 12 weeks |
| `service_status` | none | Version and commit, sessions open now (`open`, `starting`, `overdue`), how many families there are and how many have each plan (over the newest 2,000), and whether the supervisor, embeddings and LiveKit are set up |
| `families_list` | `status`: a plan's name (`waitlist` among them), `beta` for families with a recorded acceptance date, or `any`; `limit`: 1 to 300 | The newest families: id, sign-up date, link code, `beta_accepted_at`, `standing` (with its tier and minutes), children, sessions in 7 and 30 days, minutes in 30 days, last session. By plan it looks at the newest 300, and `more` says whether any were left unread |
| `family_grant` | `family_id`; `days`: 1 to 366; `tier_id`: an active tier, empty for `paid`; `note`: up to 500 characters, empty for none | As `POST /v1/admin/families/{id}/grant`, recorded as granted by the caller, which also accepts the family into the beta |
| `family_ungrant` | `family_id` | As `DELETE /v1/admin/families/{id}/grant` |
| `tiers_list` | none | As `GET /v1/admin/tiers` |
| `tier_upsert` | `tier_id`, `name`, `price_cents`, `minutes_per_month` and `sessions_per_week` (0 for no cap, since no argument is ever null), `active`, `position` | As `PUT /v1/admin/tiers/{id}` |
| `family_beta_accept`, `family_beta_revoke` | `family_id` | As `POST` and `DELETE /v1/admin/families/{id}/beta` |

An agent hands what it reads to a model, so nothing about a child or a family
leaves through it: its answers are identifiers, counts, minutes, money, dates,
link codes and plan names. The queries behind the tools do not read a family's
name, a guardian's name or address, a child's nickname, or anything said, and
an answer that holds an `@` anyway is withheld and logged as an error. A note
given to `family_grant` is kept with the grant, as the console's is: never
put a name or an address in it.

To add it to Claude Code, with the platform's public address and a token of
the team (a console session's, which lasts 12 hours, or the operator's):

```bash
claude mcp add --transport http aule <PLATFORM_URL>/v1/mcp --header "Authorization: Bearer <TOKEN>"
```

### Operator only

| Route | What it does |
|---|---|
| `POST /v1/families` | A family and its first guardian, without sign-in |
| `PUT /v1/skills` | Loads skills into the catalog (`aule-platform import-skills <file>` does the same from a file) |
| `GET /v1/sessions/{id}/supervisor` | The plan and guidance of one session and, once it has been reviewed, `review`: the summary and next step written for the family, and `exercises`: each checked exercise with its answer, tries, hints and outcome |

### Agent

| Route | What it does |
|---|---|
| `GET /v1/agent/session` | Marks the session as running; returns the student's profile as `instructions`, with the plan when it is already written (it is when it was [written ahead](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#the-plan-written-ahead)); in a session the engine runs, with only what the plan says about the student ([in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#what-the-agent-gets)), `student_name` and `session_number` (how many sessions the student had started before this one) for written lines, `session_zero`: whether this is the student's first session with nothing asked for, which the tutor leads (what they like and their school, then their level) instead of offering choices, with those instructions added to `instructions`, `student_age` (from the year of birth) and `student_grade` for the physical-safety gate, which judges for the child's age, and `tutor` (`name`, `persona`, `note`): how the tutor presents itself to this child. The same three travel in the dispatch metadata as `tutor_name`, `tutor_persona`, `tutor_persona_note`, with the agent's token as `platform_token` and the session's length, every session's, as `limit_minutes` (the agent ends the session then), and where the session is operated from, `web` or `device`, as `surface` ([set by the route that opened it](../../contracts/README.md#where-a-session-runs)); the platform hands that metadata to LiveKit when it opens the room, and LiveKit gives it to the agent's job only. With `AULE_DISPATCH_KEY` the entire dispatch is encrypted with AES-256-GCM and authenticated against the room name. LiveKit Cloud URLs require the key. In a session the engine runs it also starts the engine and returns `script`: its opening lines. Optional `?homework=` (0 to 2): what the agent can do with a photo of the homework, held to 0 where the session's surface has no camera (a device); see [in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#a-photo-of-the-homework) |
| `POST /v1/agent/session/turns` | Reports turns; returns guidance written since the last call, and `plan` (text for the tutor, or null) when the plan was finished after the tutor started. `stop` is `"warn"` after 2 turns in a row in which the student is plainly not working, and `"end"` after 4, once the warning was heard: the tutor says a fixed line for each, once, and on `"end"` closes the session with `end_reason: "not_working"`. The request's optional `warned_after` is the `seq` of the last turn when the student had heard the warning; until the platform has it, it asks for the warning and not for the close, and only a turn after it can close. A turn that works on what was asked (an answer, right or wrong, «no sé», asking for help or to leave the question: `src/trying.rs`) never counts and starts the count over, as does an answer the tutor had checked. The family gets a notice when the close is asked for. `pause` is `"offer"` when a break is due: `AULE_BREAK_EVERY_MINUTES` of work have passed (default 30) or the supervisor read tiredness, no exercise is open and more than 10 minutes remain; the request's optional `breaks_taken` tells the platform a break happened, and an offer not taken in 2 minutes counts as declined. In a session the engine runs, `guidance` stays empty, `pause` stays null (the engine gives its own breaks), and `script` is present when an answer was typed on the page since the last report. A child's turn may carry `verified`: what it states that the agent verified with exact arithmetic ([in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#what-the-review-holds-to)) |
| `POST /v1/agent/session/said` | Only in a session the engine runs: what the student said, and what the tutor does next. See [in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#sessions-run-by-the-session-engine) |
| `POST /v1/agent/session/homework` | Only while the engine waits for a photo of the homework: what the agent read in it. See [in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#a-photo-of-the-homework) |
| `POST /v1/agent/session/flags` | Reports that a safety gate stopped a turn: the gate, what it did, fixed categories, and the agent's number for the flag (`seq`): one sent again with the same number is kept, published and told once |
| `POST /v1/agent/session/exercises` | The tutor states the exercise it is about to ask, as arithmetic (`expression`: `"3/4 + 1/8"`, optional `skill_id` and `form`: `any`, `simplified` or `mixed`) or as secondary-school algebra: an equation in one unknown of the first or second degree (`"2x + 3 = 11"`), two linear equations (`"x + y = 10; x - y = 2"`), a polynomial to expand (`"(x + 2)(x - 3)"`) or, when it is already expanded, to factor (`"x^2 - 5x + 6"`), or a value (`"3x^2 - 1 para x = 2"`). The platform works out the answer exactly and keeps it; the response says whether this one is to find out what the student can do (`probe`) and what to do (`say`). Optional `brought: true` says the problem is the student's own, from their homework: it is never a probe ([in aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#a-problem-the-student-brings)). Its numbers are read in the session's language as answers are (below). 400 when it is nothing it can check, such as an irrational root or, in Spanish, a number with two readings (`3.500`). 409 in a session the engine runs, as is the next route: the engine poses and checks its own exercises |
| `POST /v1/agent/session/answers` | What the student answered (`said`, their words). A number is judged by [`math-check`](../../engine/README.md), its comma and its point read as the hearing writes them in the session's language: in Spanish a comma marks the decimals and a point either the decimals or thousands (`12.000` is twelve thousand), in English `1,250` is a thousand two hundred and fifty and `2.375` has decimals. Returns `verdict` (`correct`, `wrong_form`, `incorrect`, `dont_know`, `unreadable` when no answer could be made out, `ambiguous` when the number has two readings and only one of them is right, as `12.500` in Spanish, or `not_an_answer` when the words are about another calculation or a question of the student's own; `unreadable`, `ambiguous` and `not_an_answer` count as no try: the tutor asks again, and for `ambiguous` it asks which number was meant and checks it written with one reading), the number that was `read` (in digits, with a point for the decimals), a named `misconception` when the mistake is a known one, and what to do next (`stage`, `next`, `say`). `reveal` carries the answer only once the exercise is closed and has to be worked out together. `probe` says whether the exercise was a question to find the level, whose result the student is never told: the agent marks a right answer on the screen ([`contracts/right-answer`](../../contracts/README.md#right-answers)) only for `verdict: "correct"` with `probe: false` |
| `POST /v1/agent/session/homework/verify` | Checks the final numeric answer to a student's own arithmetic word problem. Send `expression`, `cross_check` and `proposed` as strings. The result is `{"correct": true}`, `false` in the same field for a mismatch, or `null` for an unsupported calculation, inconsistent cross-check or open diagnostic probe. This read-only call belongs to the session's agent and gives no skill credit. |
| `POST /v1/agent/session/homework/read` | The result a student said for a problem of their own (`said`, their words, up to 500 characters), read by [`math-check`](../../engine/README.md) as their answers are, for the agent to send to `homework/verify` as `proposed`: `{"read": "165"}` for «me salen 165 libros» or «creo que es 165», `"5/2"` for «dos y medio». `null` when the words give no one number as the result («tengo 8 años», «está en la página 34», two numbers), when the number has two readings (`1.250`) or is a percentage. Nothing is stored. |
| `POST /v1/agent/session/end` | Closes the session and queues its review. `metrics` (optional) is what the agent measured: an object of short names and numbers, such as `first_word_ms`, at most 64 of them; under `stt` the speech recognition provider that heard the session, kept when it is one of the [contract's](../../contracts/speech/hearings.json) `providers`; under `llm_model` the tutor's model, kept when it has the shape of a model's name; and under `client_browser` the family of the browser the session ran in, kept when it is `chrome`, `safari`, `firefox` or `other`. Anything else in it is dropped |

When a session uses memory, its start response also includes
`instructions_without_plan`. Deleting an observation or revoking consent
increments `memory_revision` on affected sessions. Start and turn responses
include this number when positive. Missing means zero. On the next successful
report with a higher revision, the agent discards its plan and advice,
restores the base instructions and accepts the replacement plan. It ignores
older advice. The platform keeps the selected catalog skills and evidence,
drops generated examples and retries a review that crossed the change.
An earlier report's free-form next step is then excluded from planning.
This cannot recall words already spoken or a request already sent.

The nullable session column comes from [schema sync](#changing-the-schema).
Update the platform, worker and agent together for the live reset to work.

For `POST /v1/agent/session/turns`, a batch with an invalid turn stores none
of its turns. The agent can correct the batch and reuse its sequence numbers.
An accepted sequence number counts once, including any detected answer disclosure.

Errors are `{"error": {"code": "...", "message": "..."}}`.

## Events

Events are written to an outbox in the same transaction as the change they describe and delivered by the worker, at least once. Their shape is fixed by [`contracts/`](../../contracts/README.md), and the tests check every event the platform writes against those schemas.

| Event | When |
|---|---|
| `device.claimed.v1` | A family linked a device |
| `session.ended.v1` | A child's session on a device ended |
| `safety.flagged.v1` | A safety gate stopped a turn in a child's session |
| `session.reviewed.v1` | The supervisor finished reviewing a child's session |
| `exam.finished.v1` | A child handed in the diagnosis taken as [an exam on the screen](#the-diagnosis-as-an-exam-on-the-screen) |

The platform consumes its own events to write notices: a summary after each reviewed session, and a short, fixed-text note when a gate that listens to the child answered with support or asked for an adult: one per session for each of the two, so a risky activity and a child who may need their guardian are both told, however many flags there were of each. A flag with the category `harm_disclosure` (a child telling that someone hits, hurts, threatens or frightens them) leaves no note, whatever the gate did, because the guardian may be that person; it is kept in `session_flags` and published like any other, for the team. A flag with `sexual/minors` (possible sexual content involving a minor) or `sexual_image` (sexual content in an image the child showed) leaves no note either, because the adult may be the one who made or asked for it, decided by the owner on 2026-12-04. A sexual image alone is set aside with `redirect`, which leaves no note anyway; `sexual_image` is what keeps the family from being told when the same image also scores self-harm, and then only the team is mailed, of both. That rule is `UNTOLD` in [`notices.rs`](src/notices.rs), first decided on the owner's behalf on 2026-11-30, and that list is where it changes. A new notice is also emailed and announced with a push.

Because of that rule somebody else has to be told, and it is the team. A flag with `harm_disclosure`, `self_harm`, `sexual/minors` or `sexual_image` among its categories is mailed to every address of `AULE_ADMIN_EMAILS`, through the platform's mail service ([`alerts.rs`](src/alerts.rs)): once for a session and kind of flag, however many flags there were and however often the event is delivered (`team_alerts`). The mail is fixed text in English: that a safeguarding flag was recorded and a person should look at it today, which of the four it was, when (in the deployment's time, `AULE_TIMEZONE_OFFSET_MINUTES`), the family's name and id as the team's console shows them, the session's id, and whether the family got a notice. Its subject is the same for every alert and names no family and no flag. It never has the child's name or what was said, which the platform is not told. A flag the family is not told of is not mailed to a team address that is a guardian of that family. A mail that could not be sent is not sent again, as with the notices: the alert stays in `team_alerts` with no `mailed_at`, and the log says so, once, as an error. Without mail settings or without team addresses that is every alert. The push carries fixed text and the notice's id, never the child's name or what happened, because a locked phone shows it to whoever holds it.

With `AULE_EVENTS_WEBHOOK_URL` set, each event is also posted there as a CloudEvent with `X-Aule-Signature: sha256=<HMAC of the body>`.

## The school's method

Families want the tutor to teach a topic the way their child's school does
(AUL-19). Schools teach with different methods, and no team will ever have
every method, topic and grade written down, so the tutor uses the most
specific thing that is known, in this order:

1. **What the student told or showed** of how their class does it. Session
   zero asks how their class does what they are learning (the drawings,
   the materials, the words it uses), and the review keeps how the
   class does a procedure or what it calls something as a `fact` memory, with
   the guardian's consent for memory. Plans always read the latest `fact`
   memories (`memory::for_planning`), and the tutor reads the ones a plan
   keeps as `- About this student: …`.
2. **The guide of the school's method** for the skill: the one that names the
   skill, else the one that names its strand (the part of the id before the
   dot), else the same in the method it builds on (`base`), down to the
   national curriculum (`learning::methods::Methods::guide`).
3. **The national base**: what MINEDU's teacher guides say of the skill
   (`learning::explanations`), as before.
4. **Nothing curated**: the plan says nothing, and the tutor's own rules have
   it ask the student how their class does it, or to show their notebook,
   before it shows how to do something ([PROMPTS.md](../agent/PROMPTS.md)).

**The content.** A content package says how each method teaches in
`methods/metodos.json`, named by `"metodos": { "path": … }` in its
`manifest.json`, for the manifest's `subject` (`math`). A package without it
loads as before, with no method to choose, nothing added to a plan and nothing
counted. Each method has a name, a line for families, a summary, the words of
its classes and the method it builds on; `minedu`, the national curriculum, is
the root and must be there. Each guide is one method's for some skills
(`habilidades`) or whole strands (`ramas`): how to teach it (`texto`), what to
draw on the board (`pizarra`) and what to avoid (`evitar`). A guide may say
from which grade the method teaches those skills (`desde_grado`): it is read,
checked and kept, and nothing uses it yet. `aule-platform check-content`
refuses a file that would mislead the tutor (`Methods::parse` and
`check_catalog`: ids, bases without cycles, one guide for a skill or a strand
in a method, lengths, no address in a text, skills and strands that the
catalogs have) and prints how many methods and guides it found; the start's
log says them too. The sources and the state of each entry (`fuentes`,
`estado`) stay with the team, in aule-content: they are never sent to a model.

**What is kept.** `children.school_methods`, a nullable JSON map from a
subject to a method's id, both as the content names them:
`{"math": "fichas"}`. A guardian chooses the method from the list
`GET /v1/me` offers; none chosen is «No lo sé». It is an id from a list:
a school's name is never asked or kept, here or by the tutor, which only asks
how the teacher does things. It goes with the child when the child or the
family is erased, and nothing else holds a copy.

**What the tutor is told.** With the student's profile, in every session, the
engine's too: `Their school teaches math with the method «…»: «its summary»
Use the words of their class: …`. Under each skill of the plan, when the
method's chain has a guide for it: `How their school teaches it, to follow in
your own words (do not read it out): «texto» On the board: «pizarra» Avoid:
«evitar»` (`supervisor::SCHOOL_LABEL`), once for the skills that share it,
then the teacher guides' explanation as before, unless it only repeats the
national method's own guide. The planner reads the method with the student
(`student.school_method`: name, summary, vocabulary) and is asked to set its
first questions and its approach in it; it is not given the guides.

**The family's topic.** A family asks for what the school is teaching now,
which need not be a skill of the student's grade in the catalog, and the
learner model offers nothing past that grade. So when the family named a
topic, the planner also reads the ids of its subject's whole catalog
(`family_objective.catalog`) and names the skill the topic is
(`topic_skill_id` of the plan), or none; the platform keeps it only if it is
one of those ids. When the plan works on other skills, the tutor is told first
`- The topic the family asked for is the skill …:` with how the school
teaches it (`supervisor::TOPIC_LABEL`) and what the teacher guides say of it.
What the family wrote is not kept anywhere new: the plan holds the catalog's
id.

**What is missing.** Each time a session's plan is written, every catalog
skill it works on, and the skill its family's topic is, that the child's
method has no guide for is counted in `method_gaps` (`method_id`, `skill_id`,
`plans`, `last_at`; `learning::method_gaps::count`): a method's id and a
skill's, never a child, a family or a session. A skill that only MINEDU's
teacher guides explain is a gap for every method but `minedu`, whose way that
explanation is. A child with no method counts every skill under `desconocido`,
which says which skills are asked for most. A session the engine runs follows
no plan and counts nothing, and its own explanations do not follow the method
yet. The team reads the count at `GET /v1/metrics/method-gaps`, or in the
database:

```sql
select g.method_id, g.skill_id, s.name, g.plans, g.last_at
from method_gaps g left join skills s on s.id = g.skill_id
order by g.plans desc, g.last_at desc
limit 50;
```

A method's rows are the guides to write for it next; `desconocido`'s say which
skills to write first for the national curriculum, and how many children have
no method chosen yet. `desconocido` is not a method: no method of a package
should take that id.

Both `children.school_methods` and `method_gaps` come from their entities at
start ([Changing the schema](#changing-the-schema)): no SQL migration was
added. An image from before them starts on a database that has them and
ignores both.

## Settings

`.env.example` at the repository root lists them. Only `DATABASE_URL` and `AULE_ADMIN_TOKEN` are required: without LiveKit keys no session can be created (with them `LIVEKIT_URL` is required too: rooms are opened through LiveKit's server API there, at the address the agent connects to, and never through the public one), without mail settings nobody can sign in and notices stay in the app, without a Firebase service account there are no pushes, without `ANTHROPIC_API_KEY` plans come from the learner model alone and there is no guidance or review, and without `AULE_EMBEDDINGS_URL` memories are recalled by word matches and date.

The embedding model must return 1024 dimensions (`bge-m3` does). Another size needs a migration.

## Develop

Use Rust 1.94 or newer (required by SQLx 0.9) and PostgreSQL 17 with pgvector.
webauthn-rs, for the team's passkeys, links the system's OpenSSL, so a build
also needs its headers and pkg-config: `apt install pkg-config libssl-dev` on
Debian or Ubuntu, `brew install openssl@3 pkg-config` on macOS. The image
installs them itself.

```bash
cargo fmt --check && cargo clippy --all-targets -- -D warnings
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres cargo test
```

The tests in `tests/api.rs` run the API against a real Postgres with pgvector, each in its own temporary database, with scripted stand-ins for the language model and the embedding model.

### Changing the schema

The code reads and writes the database through SeaORM entities in `src/entity/`.
The schema grows from those entities. To add a table, a column, an
index, a unique key or a foreign key, change the entity (a new one is also
registered in `entity::schema()`). No file is added to `migrations/`: the SQL
migrations are frozen at 0039 (`LAST_MIGRATION` in `src/lib.rs`), and
`tests/schema.rs` fails on a later one.

At every start (`serve`, `worker` and `migrate`), `migrate` runs the SQL
migrations the database has not run and then `sync_entities`, under the same
lock: SeaORM's schema sync (2.0.4, `SchemaBuilder::sync`) compares the
registered entities with the database and, in one transaction,

- creates a missing table, with its keys and foreign keys, and a missing enum type;
- adds a missing column, foreign key, unique key or index;
- leaves alone a column that exists, even when its type, nullability or default
  differ from the entity (SeaORM logs a warning), and every table, column,
  check, function or index that no entity names.

So an entity names the type its column has in the database, and a start logs no
such warning: the strings the migrations made are `text`
(`column_type = "Text"`, and `Array(RcOrArc::new(ColumnType::Text))` for a
`text[]`), where a `String` alone says `varchar`; and `memories.embedding`,
`vector(1024)` in the database, is `Vector(None)`, because the sync cannot read
a vector's dimension back. `tests/schema.rs` fails on a warning.

It can also take something away: it renames a column whose entity says
`renamed_from`, and drops a unique key the table has when the entity does not
declare one on the same columns. `sync_entities` reads every statement before
committing; if one does more than create or add, it rolls all of them back and
the platform does not start (`the entities would take something from the
database`, with the statement). The fix is in the entity, usually
`#[sea_orm(unique)]` or `unique_key`; the database is left as it was.
`tests/schema.rs` checks this on the migrated database, and the other tests'
databases are built by the same `migrate`.

A column added to a table that has rows must be nullable or have a
`default_value`; otherwise adding it fails, nothing is committed and the
platform does not start. When that default is not true of every row there is,
its statement goes in `FILLS` (`src/lib.rs`): it runs in the transaction that
adds the column, so once, and no later start undoes what somebody chose. What an
entity cannot say (a check, a partial or expression index, a function, any other
backfill) and anything that removes or changes
(dropping or renaming a column or a table, changing a type, removing a unique
key) is done by hand on the server: take a backup first (`/etc/aule/aule-backup.sh`
as `aule-admin`; it also runs every six hours, `infra/server/README.md`), stop
the platform and the worker, run the statements in one transaction with
`sudo -u aule-admin /etc/aule/aule-compose.sh exec -T postgres psql -v ON_ERROR_STOP=1 -U aule -d aule`,
then start the image whose entities match. Put the statements in the pull
request that needs them: an empty database (the tests, a new server) gets only
what the migrations and the entities make.

A card's free days are a subscription whose `plan` is `card_trial`, and the
check of migration 0019 takes only `paid` and `granted`. Before the team sets
`card_trial_days`, on a new server too, run by hand:

```sql
alter table subscriptions
    drop constraint subscriptions_plan_check,
    add constraint subscriptions_plan_check check (plan in ('paid', 'granted', 'card_trial'));
```

Without it the row would be refused and a family that left its card would get no
days, so the platform refuses the setting until the check takes `card_trial`
(`family_limits::card_trials_admitted`). Earlier images run on the wider check
unchanged.

An image from before an entity change still starts on a database that has it:
sync never removes a column or a table. The exception is a unique key: an older
image whose entity lacks it refuses to start until that key is dropped by hand.

Migration 0026 creates `family_access_days`, one local date and two counts.
The staff daily metrics expose them as `email_access.issued` (the mail service
accepted a family code) and `redeemed` (the code opened a session). Both count
operations on the day they succeed, including resends and returning families.
There is no sign-in history to backfill and no email or identity in this table.
Weekly cohorts expose `with_profile` from the existing family and student tables.
Platform and worker images both need to know this migration when restarting.
For a rollback to 0025, back up the totals and, with both processes stopped,
drop `family_access_days` and remove migration 26 from `_sqlx_migrations`
in a single transaction before restarting the previous images.

Migration 0038 adds nullable `families.session_minutes`. Existing families inherit the usual duration.
Deploy the platform and worker together. To roll back to 0037, preserve any saved choices,
stop both processes, drop the column and remove migration 38 from `_sqlx_migrations` in one
transaction, then restart both previous images.

Migration 0027 creates `primary_pace_settings`. The first staff edit writes the single row.
A temporary reduction of the installation ceiling clips the values returned to callers.
Raising the ceiling restores the saved preference.

Migration 0028 records the session's planned and maximum minutes when its room opens. Changing the
team setting affects primary pupils in new rooms. The agent dispatch, exercise engine, planner,
browser clock and subsequent status reads for an existing room use its saved budget. Older
sessions with empty duration columns use the original deployment limit. Roll out the agent that
understands configurable durations together with the platform, then enable edits in the team console.

Migration 0029 adds optional provenance to checked attempts. The tutor records a unique link
to the session exercise, its issued hint count, the SHA-256 of the required form and posed
expression, and the checking algorithm revision. The engine snapshots the bank item's SHA-256,
checking algorithm revision and issued hint count when it grades the item. Replaying its inputs
preserves that grade. Bump the evaluator revision when grading semantics change. A count of zero
describes checker-issued hints only. An observed answer disclosure is kept on the tutor's linked
exercise. Historical, imported, guardian-reported and supervisor-inferred rows keep these fields
empty. The snapshot adds no words from a student. To revert past 0029, stop the platform and
worker, back up these fields, drop the four new columns on `attempts` and remove migration 29
from `_sqlx_migrations` in one transaction before starting the previous images.

Migration 0030 adds `notices.topic`: what a notice is about within its kind. A safety
note has what the gate did (`support`, `adult_help`); the other kinds leave it empty.
The unique key of a notice becomes session, kind and topic, where it was session and
kind, so a session keeps one note for each. The notes written before get their topic
from their fixed titles. The file is written by hand from the entity: the command
above writes no removal, and the old unique key had to go. To revert past 0030, stop
the platform and worker, and in one transaction delete all but the oldest `attention`
notice of each session (`delete from notices n using notices o where n.kind =
'attention' and o.kind = 'attention' and o.session_id = n.session_id and
(o.created_at, o.id) < (n.created_at, n.id)`), `alter table notices drop constraint
notices_session_id_kind_topic_key`, `alter table notices add constraint
notices_session_id_kind_key unique (session_id, kind)`, `alter table notices drop
column topic` and `delete from _sqlx_migrations where version = 30`, before starting
the previous images.

Migration 0033 creates `team_alerts`: for a session and a kind of safeguarding flag
(`harm_disclosure`, `self_harm`, and from 2026-12-04 `sexual/minors` and `sexual_image`), when the team's alert was recorded and when its mail
went out. It holds no name, no address and nothing of what was said, and its rows go
with their session. No row exists until such a flag is published. To revert past 0033, stop the platform and worker, then `drop table
team_alerts` and `delete from _sqlx_migrations where version = 33` in one transaction,
before starting the previous images: which alerts were mailed is lost, and nothing else.

Migration 0036 lets `sessions.end_reason` be `agent_lost`: the worker closes a
session with it when LiveKit says the session's room has had no tutor for 30
seconds ([A tutor that is gone](#a-tutor-that-is-gone)). Rows from before are
unchanged. To roll the image back past it, first close the reason out (`update
sessions set end_reason = 'error' where end_reason = 'agent_lost'`), then put
back 0020's check (`alter table sessions drop constraint
sessions_end_reason_check, add constraint sessions_end_reason_check check
(end_reason in ('child_ended', 'idle', 'budget_reached', 'parent_ended',
'device_offline', 'not_working', 'error', 'provider_error'))`) and `delete from
_sqlx_migrations where version = 36`, in one transaction.

Migration 0031 adds `session_exercises.brought` (false for every exercise from before) and nullable `session_turns.verified`. An image from before it does not start on a database that has run it: to go back, stop the platform and the worker, `alter table session_exercises drop column brought`, `alter table session_turns drop column verified` and `delete from _sqlx_migrations where version = 31`, in one transaction.

Migration 0023 adds nullable `session_reviews.next_brief`, the plan for the
child's next session ([written ahead](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/README.md#the-plan-written-ahead)): its key, the
plan and when it was written. Reviews from before keep null.

Migration 0022 adds `team_passkeys`, the passkeys the team signs in to its
console with: for each one, the team member's guardian account (it is erased
with it), the credential id, the public key with its counter and flags as
webauthn-rs keeps them, the member's name for it, and when it was made and last
used. Nothing in it is secret. No row exists until a team member adds one. It
also adds nullable `guardian_sessions.passkey_id`, the passkey that signed a
session in, so that deleting a passkey ends the sessions it opened; every
session from before keeps null.

Migration 0021 adds nullable `families.source`, the link a family signed up
from, with a check on its form; families from before keep null.

Migration 0020 adds nullable `sessions.end_reason`. Existing sessions keep null;
new closures persist the same fixed reason published in `session.ended.v1`, now
including `provider_error`. No transcript is returned by the lifecycle endpoint.

All four only add to the schema, and still an image from before one of them
does not start on a database that has run it: every command migrates first,
and sqlx refuses a database with a migration the image does not know
(`VersionMissing`). To roll the image back past one, undo it and delete its row
from `_sqlx_migrations` first, newest first. For 0023, `alter table
session_reviews drop column next_brief` (the plans written ahead are lost:
each child's next plan is then written at the session's start) and `delete
from _sqlx_migrations where version = 23`; for 0022, `alter table
guardian_sessions drop column passkey_id`, `drop table team_passkeys` (the
team's passkeys are lost: each member should also delete theirs from their
devices) and `delete from _sqlx_migrations where version = 22`; for 0021,
`alter table families drop column source` (the links families came from are
lost) and `delete from _sqlx_migrations where version = 21`.

A file in `migrations/` that a database has run is never edited: sqlx refuses
a changed checksum.

`migrations/0017_baseline.sql` is the whole schema as 0001 to 0016 left it;
those files are gone. At start, `migrate` (in `src/lib.rs`) marks a database
that ran 0001 to 0016 as having run the baseline, under one lock for the API
and the worker, and refuses one older than that (`infra/server/RESTORE.md`
says how to restore such a backup).

Not every table has an entity yet: the modules move to SeaORM one at a time.

To refit the learner model's parameters from a log of answers:

```bash
cargo run --release --example skill_model_eval -- answers.tsv
```

## Email format and opting out

Codes and family notices are UTF-8 `multipart/alternative`: plain text plus HTML,
with escaped content, inline styles and no remote images or tracking pixels.
`cargo run --example mail-preview` (or `-- en`) prints a synthetic HTML preview
without sending mail. Synthetic mobile previews: [Spanish](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/screenshots/mail-es.png)
and [English](https://github.com/meet-aule/aule-docs/blob/main/apps/platform/screenshots/mail-en.png). The SMTP sender remains `AULE_MAIL_FROM`; use the company
address, `Aule <admin@meetaule.com>`.

The supervisor writes the shared summary and the next step in the first
guardian's language, independently of the student's language. Each guardian's
email uses their own language for its greeting, subject and actions. Two
additions go only in the summary email, never in the in-app summary, and only
for the child's own sessions (a team member's session with the child adds
neither):

- The family's remaining trial sessions go with the child's first summary.
  Under the trial with a card there are none to count. The first summary says
  that continuing the diagnosis costs nothing while it is unfinished, and the
  summary of the session in which it finished says so and offers the free days,
  with the plans page (`?page=billing`) behind its button. That goes once per
  child, only while there is a plan to buy and the family has had no trial.
- What to reinforce goes once, with the first summary of a session in which
  the child answered a challenge. It names up to three skills the child got
  at least one answer wrong on in that session and has not mastered, the
  weakest first. A skill answered only right is not listed. When the answers
  show nothing to reinforce, the email says so in one line. A summary of a
  session with no answers, such as the getting-to-know-you session, leaves it
  for a later one. While the child has answered nothing in any session, their
  first summary says in one line that it will come. Answers the post-session
  review reads from the conversation do not count. It appears only in Spanish
  because that is the catalog's language.

They are worked out from the summaries already made and the session's
answers, so nothing is stored to remember that they were sent.

After the last counted session or the trial deadline, the worker checks for
an offer once a minute. It waits for open sessions and recent reviews, then
uses the same plan status and first buyable tier as the family page. Only
families with a counted session, no current plan and a working checkout can
get the email. A family whose trial is the one with a card is neither claimed
nor written to. It skips team accounts, the waitlist and free access. The
button opens `AULE_MAIL_PUBLIC_URL/?billing=return`. It never starts a payment.

The worker claims each ending once in `families.trial_end_seen_at` before
sending. Entity sync adds this nullable column. Only guardians who still
receive email notices get a copy. An ending at least a day old, a missing
offer or a failed delivery does not trigger a later mailing. This favors
avoiding duplicate mail if the worker stops during delivery.

With open enrollment a plan does not pause the trial, and its sessions count
as the trial's. A trial that shared any of its days with a plan, paid or
granted, is claimed without mail: what ended for that family was the plan.

Family notices include an action and an unsubscribe button. The latter
reaches `AULE_MAIL_PUBLIC_URL/unsubscribe` (default: the public session
page). Deploy the playground route **before** the platform and worker start
sending these links. A GET only shows confirmation; a POST validates a signed
capability and turns off that guardian's `notices_by_email` and
`class_reminders`: it says no more notices by email. In `PUT /v1/me` each of the
two changes alone. The reminder of a [class day](#class-days) has a button in
copper and two links: one to change the days (`?page=days&student={id}`) and a
way out of its own, `/unsubscribe?token=…&for=classes`, which turns off
`class_reminders` alone. The two tokens look the same and are signed for one
purpose each (`unsubscribe::Purpose`): neither works for the other, and `for`
only tells the page what to say.
Summaries and attention notices remain in the app, push preferences stay as
configured, and sign-in/security codes keep working. Re-enabling is the existing
authenticated `PUT /v1/me` setting, not an action available to the email token.

Tokens expire in 90 days, contain no email address or child details, and use a
purpose-separated HMAC under the existing operator secret. Rotating that secret
invalidates old links. The public handler forwards no browser credentials, has
bounded bodies and a timeout, and returns no-store/no-referrer pages. No database
migration or new secret is needed.

Notices also include List-Unsubscribe and List-Unsubscribe-Post headers. For mail
clients to offer RFC 8058 one-click unsubscribe, the SMTP provider must DKIM-sign
both headers; verify that in a delivered test message when configuring delivery.
The HTML button works independently. Sign-in and passkey emails never get list
headers or a notice unsubscribe action.
