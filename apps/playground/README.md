# Playground

Aule's browser interface for families and students. Families sign in, set up a
student and consent, and start tutoring sessions with voice, typing, exercises
and an optional camera. The team works from its own console at
https://admin.meetaule.com ([apps/admin](../admin/README.md)), and the home
shows the team a link to it. A separate access-code API supports operator tests.

The Node server serves the page, handles sign-in and cookies, and calls the
[platform](../platform/README.md) for accounts, consent, plans, session lifecycle
and progress. It has no database of its own. Family sessions are child sessions:
the [agent](../agent/README.md) requires both safety gates. Access-code operator
sessions use a separate path and do not replace family authorization.

In a session, Aule's face is at the centre of the screen, on a stage, with one line under it that says whose turn it is. The face is a cuy with glasses in pixel art: a character (`public/cuy.js`) for the [wobnimo](https://github.com/Pouryaak/wobnimo) mascot engine, shown in pixels by `public/pixels.js`, whose mouth moves while Aule's voice sounds (FIGMA.md D37). `npx wobnimo check public/cuy.js` checks the character and `npx wobnimo preview public/cuy.js` draws it in every state. The engine draws with WebGL2 and throws where there is none, so the page asks for it once, before the engine's script runs (`canDrawFaces` in `public/pixels.js`; `index.html` loads `wobnimo.js` after `app.js` for this): a browser without WebGL2 has its faces left out and keeps the plain dot, as one that cannot run the engine at all does. When the tutor shows something (an exercise, fraction bars, a number line...), the page draws it on the stage from the description it receives, and the face moves to a band at its bottom until the next drawing, a new exercise or the end; `public/visuals.js` is that drawing code, a plain function from the description to SVG. FIGMA.md D30.

The page's screens follow the Figma file «Login-Aule» v8, with the owner-requested usability adaptations documented in D42–D43: the parent's on paper (one entry with email and providers, the emailed code with a name only for a new account, the authorisation, the child's name and, if the family likes, their grade), then the child's in the device's black on white (the hand-off «¿Eres tú?», what today's session is for, the microphone before it, the session). [FIGMA.md](FIGMA.md) maps each screen, component, token and icon to the code, and says where the page differs from the file.

Family screens and the guide use a subtle, static CSS paper texture (FIGMA.md
D38), disabled for increased contrast, forced colours and printing.

At the head of every paper screen and of the guide is Aule's logo, a hand-drawn
cuy reading a notebook that stands for the «A» of «Aule»: one image named «Aule»
(`public/aule-logo.svg`), 40 px tall, and 52 px on the entry and its code step
from 960 px wide. Where those two are near-dark its letters are cream
(`public/aule-logo-dark.svg`); everywhere else they are brown, on paper. The tab
icon (`public/icon.svg`) and the installation icons (the four PNGs) are the
logo's cuy alone; drawn 40 px wide or less, as in a tab, the icon shows a bolder
cuy without its notebook, by a rule of its own inside the file. The logo is not
Aule's face: that is still the pixel cuy. FIGMA.md D49.

### The shared lesson board

The tutor and the exercise engine share the session stage. For a perimeter problem the tutor supplies the initial dimensions and unit. The student can compare two rectangles at the same scale and adjust the width while keeping the perimeter fixed. The tutor sees the dimensions the student selected. For example, a student working on a garden with 20 metres of fence can compare 2 × 8 m with 3 × 7 m and discuss which offers more planting space. The same surface supports text, equations, lines, arrows, boxes, ellipses and strokes. The tutor can highlight, edit or erase individual objects, and the student can point to them by tapping or using the keyboard.

The controls below the drawing step backward and forward, play or pause at three speeds, return to the live lesson, enlarge the mounted board, or print the retained steps with their tutor captions. Incoming steps keep arriving during review. Asking about an earlier editable drawing lets the tutor continue from that drawing. Reviewing a graded exercise preserves its live grading state.

The tab retains up to 64 steps and at most 2,400 characters of finalized tutor captions per step for this session. Ending the session clears the replay. Printing uses the browser's print dialog and supports saving a local PDF. The drawing and interruption design draws on the [Whiteboard AI Tutor reference](https://github.com/molly554/whiteboard-ai-tutor).

### A child's first steps

- **The road there.** New and returning families use the same entry, with the email field beside the configured providers. The code screen says which address the code went to, as the person typed it, so a mistyped one is seen before the wait; it asks for the parent's name only after a valid code for a new account; the platform rechecks that code when creating the account. A client that asks for codes or tries them too fast is told to wait a minute, by the edge's Worker, which counts both for each client address (`infra/edge/README.md`, «Sign-in limits per client»). The platform holds a client to its hour's codes too, whatever addresses it writes: the server names the client on each code request (`X-Aule-Client`, read by the platform only beside the operator's token), and says the platform's 429 in the same words. The name is a keyed hash of the address the Worker passes on in `X-Aule-Client-IP`, an IPv6 address by its /64, with a key derived from the server's own secret, so the platform never holds the address. That header is believed only on a connection from the server's own machine, where the tunnel hands over what the Worker sends (on the open port any Worker of any Cloudflare account can write it), and Cloudflare refuses a visitor's request that brings a `CF-Connecting-IP` of its own; with no address passed nobody is named, and the request is limited by its address alone (`clientNamer` in `src/access.ts`). Consent and the child's profile stay separate, with both storage choices unticked. The shortest new-family path to the microphone check is 7 screens by email (formerly 9), 6 by Google (formerly 7); choosing a subject adds the same details screen as before. Optional interests and expectations remain on the home after the first session. The entry and its code step have a layout of their own: the title over one card of ways in and, from 960 px, the pixel cuy dancing in a panel beside it. They alone are near-dark where the system asks for dark, and on paper otherwise; the one switch is the `prefers-color-scheme` block of `public/style.css`, which also says which logo they show. The card's ways in are rows of one size: Google's is the page's own with Google's button unseen over it, and GitHub, Apple and Facebook always show, as «Pronto» where the server does not have them yet. The eyebrow over the title is a line picked at random on each load from a pool (`ENTRY_LINES` in `public/signin.js` says when each holds; their words are with the page's others), some of them tied to the hour or the day by the visitor's clock; nothing about it is stored. FIGMA.md D34, D42, D45, D46, D47, D49.
- **The hand-off.** «Empezar su primera sesión» hands the browser to the child: «Ahora le toca a {nombre}.», «¿Eres tú?» and the name, with «Sí, soy yo» and «No soy yo» (which opens Configurar for the name). It follows César's A02; FIGMA.md D25.
- **The microphone check (A05).** A05 asks the browser for the microphone alone. A bar moves with its level, and once a voice has been heard the line beside Aule's face says «Te escucho.»; with no voice it gives one hint at a time, and a microphone the browser will not give is named (blocked, missing or busy) with «Intentar otra vez». «Probar el sonido» plays the chime Aule joins with. The level is worked out in the browser by an AnalyserNode that is not connected to anything: no sound leaves the device, is played back or kept. While permission is pending or unavailable, or after muting, «Empezar escribiendo» enters the same session with the microphone off. The student can turn it on in the session. FIGMA.md D26.
- **The camera, off until it is needed.** A05's camera starts off and the browser is asked for it only when it is turned on; there it only shows what it sees. A session never turns it on by itself, as it joins or as the tutor comes in. «Mostrar mi tarea» works in two steps: the camera turns on and the stage shows all of what it sees, on this device only, while the child points it at their work; «Listo» publishes that same camera (the browser is not asked twice) and asks the tutor to look, and the camera goes off 1.5 s after the picture; «Cancelar», or 30 seconds with nothing, turns it off. The keyboard goes to the line that says what to do, never to «Listo», and with hold to talk Space never presses the camera's buttons. No picture leaves the device until «Listo»; then one frame is used and none is stored. With a tutor that takes no pictures, the session's «Cámara» turns it on and off once the tutor is in. FIGMA.md D12, D31.
- **The first turn.** On a first run (the child said «Sí, soy yo» in this visit, or the family's trial has not started) the session's title is A16's «Hola, soy Aule» and «Soy tu tutor. Soy una inteligencia artificial.». With hold to talk, a line right above the button teaches holding until the first good hold (fixed with the button on every phone held upright, and in the right-hand column on a short screen from 560 px, so nothing covers the session's controls); it waits while the child aims the camera. A press too short to carry a voice gets a hint. FIGMA.md D27, D28.
- **When Aule is full, or the day's sessions are used.** The platform may refuse to open a session. With every place taken (its `AULE_MAX_OPEN_SESSIONS`; 503 `service_full`) the server answers 503 `{"error":"service_full"}` with the platform's `Retry-After`, and A05 says «Aule está lleno en este momento; prueba otra vez en unos minutos.» in the student's language: the screen stays as it is, with what was chosen for the session and the microphone's check, and the same button sends the same request again. A refused start is not one of the day's sessions (`DailyLimit.undo`). With a family's day used up under free access (`AULE_FREE_SESSIONS_PER_DAY`; 402 `plan_limit`, `free_day_used`) the family is back on its home, which says «Hoy tu familia ya usó todas sus sesiones. Aule los espera mañana, sin costo, como siempre.» in the page's language, as the plans' own limits are said. The home's line for free access says what it is, «Acceso gratuito: las sesiones no tienen costo.», and no number: the plan the platform reports is the same with or without a ceiling.
- **When Aule does not arrive.** After 15 seconds the session says so, with «Intentar otra vez», which closes the attempt and goes back to A05. A session Aule never came to does not count: the platform's plan counts only a session its tutor started, and the page gives the day's session back when such a session is closed (`api/session/end`, at most `PLAYGROUND_DAILY_SESSIONS` times a day). FIGMA.md D29.

The words of these steps are the page's (`public/words/`, group `first`), said by `public/first-steps.js` in the student's language, whatever the interface's, from A04 and A05 to the session's line under Aule's face and its own words around the stage («La sesión empezó.», «Terminar», «Enviar», the conversation's «Tú»): one short sentence an element, and, for a microphone or a camera only an adult can fix, a smaller line for the adult under the child's (FIGMA.md D33). `public/session-messages.js` says the endings' and the recovery's words (groups `ending` and `recovery`), one sentence each too, in the session's language. First run is held in the page's memory only: nothing new goes into the browser's storage.

### What a session sounds like

Aule's voice, and three sounds of the page's own, drawn in code with the browser's audio by one synth in `public/app.js`: no file, nothing fetched. A chime as the session joins, which «Probar el sonido» plays on A05; one as it ends; and a short one when an answer was checked and found right: three soft notes going up, a third of a second, about 6 dB under the joining chime at its peak. Nothing sounds for a wrong answer, a hint or a step passed over.

The right answer's sound follows a check made in code, never the tutor's words. The tutor sends the page one message on the text-stream topic `aule.right_answer` ([`contracts/right-answer`](../../contracts/README.md#right-answers)) when the platform's checker, the student's own arithmetic verified exactly, the homework verifier or the session engine's own check found the answer right, in every kind of session; it comes after the turn passed the tutor's input gates and before the tutor says so, so the sound is first and the voice follows. The page (`public/right-answer.js`, `soundRight` in `public/app.js`):

- takes the message only from the tutor of this room, by its identity, as it takes a drawing; nobody else in the room can make it sound;
- plays once for an answer: the message is an id and nothing else, and an id the session already had does nothing. Nothing is replayed after a reload or in a session carried on, and replaying the board never asks for it;
- knows nothing of right or wrong beyond that. There is no message for a wrong answer, and none for a question that finds the student's level (a probe of the tutor's, the engine's screening, its practice exam), which say nothing of an answer: that is decided where the answer is checked, and the page plays for what it is told and for nothing else;
- leaves the sound out, and never plays it late: while the browser holds the session's sound back («Escuchar a Aule»), with the connection down, on an audio context that is not running, or while the talk button is held, so that it is not sent as the child's voice.

While the session shows, `#stage` counts each one played in `data-right-sounds`.

### What a family sees after a session

The student's ending screen shows the same pixel-art cuy at rest above its title and explanation, with the return or reconnect controls below. It reuses the session's character and renderer, without loading another image or opening a room.

Back on the home, each student's row says what their last three sessions were: the day and the minutes, the skills practised or what the session was for, how many exercises were practised (not how many were right: a child lands on the home too), the breaks, and an ending that was not the ordinary one («Hoy · 6 min Sumar hasta 20 · 3 ejercicios · 1 pausa»). «Ver resúmenes» under each child opens a separate reading screen (`public/reviews.js`), with the latest five summaries and their next steps, an empty state while none are ready, and refresh/retry. The same guardian-scoped `api/student/known` read also shows up to three named skills to revisit and three to keep practising, each backed by a recorded attempt. The screen renders names and summaries as text and clears them on leaving or signing out. A late response cannot populate another child's screen. In Configurar, guardians can page through older and newer groups of memories and delete any individual observation. The home itself still shows only facts, never the review's words. FIGMA.md D43. The lines come from `api/student/sessions`, which reads the platform's guardian-scoped `GET /v1/children/{id}/sessions/facts` and keeps only those facts: never the transcript, anything said or typed, the topic written on A04 · Detalles or the review's words (`src/students.ts` `latestSessions`, `public/summaries.js`). On a first run the session says so to the child too: «Tu papá o mamá recibe un resumen de lo que hacemos.» FIGMA.md D28, D35.

Mobile examples with synthetic data: [shared entry](screenshots/entry.png) and
[session summaries](screenshots/summaries.png). These are documentation images,
not public assets served to families. Both were taken before the logo (FIGMA.md
D49) and still show the wordmark as it was.

### Languages

The public documentation at `<base path>/docs` opens independently of a family account.
It covers the first session, the conversation and board, student summaries and the
fraction-bar JSON example from `contracts/visuals`. Section fragments are shared by both
languages, including `docs?lang=en#developers` for the English technical reference.

The page is in Spanish or English. Every word it says is in `public/words/`, one file a language with the same groups and keys (`es.js` is the source, and what a missing key falls back to); `public/i18n.js` says them, with `{name}` places and the language's own plural forms, and writes dates and numbers in its locale. The markup of `index.html` holds the Spanish, as what shows if the scripts fail, and names each element's key in `data-i18n` (an attribute's in `data-i18n-attr`). FIGMA.md D48.

- **Which language shows.** `public/language.js`, the page's first script, settles it before any screen shows: `?lang=en` in the address (a link from the landing), then the language picked before in this browser, then the first of the browser's own languages the page has, then Spanish. The address keeps `?lang=` through the page's own steps; GitHub's, Apple's and Facebook's sign-in come back to the bare address, so the language is kept as the person leaves for them.
- **The picker.** In the entry's corner and among the home's account links: each language by its own name. Picking one changes the page at once, with no request, and is remembered in this browser (`aule.language`): a preference the person asked for, read by the page alone. The kept choice is not sent by itself; the language the page shows goes with a sign-in (next point). Nothing is kept for a language that came from the browser's own settings.
- **The sign-in's mail.** A request for a code, the code's check and a Google sign-in say which language the page shows (`language`, `es` or `en`; anything else is Spanish). The platform writes the code's mail in it and keeps it on a new account, for what Aule writes to that guardian later. A sign-in through GitHub, Apple or Facebook does not say it: an account made that way starts in Spanish.
- **Not the tutor's language.** The screens a child reads and the tutor's voice follow the student's «Idioma de las sesiones» (Configurar), as before: a family can read the app in English and have sessions in Spanish.
- **Another language** is one more file in `public/words/`, named in `i18n.js` (`LANGUAGES`) and in the server's `OWN_SCRIPTS` list (`src/server.ts`). `test/i18n.test.mjs` then holds it to the Spanish: every key, every `{place}`, no word left empty, and no screen that keeps a word only the Spanish has. While developing, an edit to a file of `public/words/` shows once the server is started again: it watches `public/` itself, not the folders in it.
- **Left as they are in every language:** Aule's name, a family's own words, what the tutor and the platform say (a session's skills and summaries, the engine's exercise card), the legal pages and «Libro de Reclamaciones», the family guide's two pages, and the web manifest.

### The cookie notice

The paper screens say once which cookies the page uses: only its own and only the necessary ones, none for advertising: the account's and the session's and, for a family that came by an invitation, that link's until they sign in, with the policy's cookie section linked. It is a slim bar along the bottom edge of a phone or of a screen under 600 px tall, and a card from 481 px; «Entendido» is remembered in this browser (`aule.cookies`, in its local storage, as the picked language is: neither is a cookie, and «Entendido» never leaves the browser), and while it shows the paper screens end just above it, so the footer starts behind it. FIGMA.md D36.

## Open teaching resources

The public activity library at `<base path>/resources` includes original, bilingual
fifth-grade fraction exercises with lesson plans, observation rubrics and exit
questions. Families and teachers can print or download an editable Markdown
guide under Apache-2.0 without an account or model credentials. To adapt the
activities in a self-hosted installation, edit `public/teaching-resources.js`.
Choosing to practise with the tutor takes a family through the usual sign-in,
student selection and session checks. The session planner receives the topic
and the exercise in the student's language. The worked example and answer key
stay in the adult guide. If the supervisor model is unavailable, Aule's normal
fallback plans from the matching skills and may offer another exercise.

## Settings

| Variable | Meaning |
|---|---|
| `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Signs the room tokens |
| `AULE_LIVEKIT_PUBLIC_URL` | The LiveKit URL as the browser reaches it (falls back to `LIVEKIT_URL`) |
| `PLAYGROUND_ACCESS_CODE` | At least 16 characters. Whoever has it can start a session through the API; the page does not offer it |
| `PLAYGROUND_PUBLIC_URL` | Optional. Where people reach the page; GitHub, Meta and Apple sign-in come back to it, and are offered only with it and with their settings on the platform. It is also the only origin a browser may end or resume a session, or change billing, from (see «Reload recovery and session endings») |
| `PLAYGROUND_HOST`, `PLAYGROUND_PORT` | Default `127.0.0.1:8090` |
| `PLAYGROUND_BASE_PATH` | Default `/playground` |
| `PLAYGROUND_SESSION_MINUTES` | How long a token lasts. Default 20 |
| `PLAYGROUND_DAILY_SESSIONS` | Daily cap per signed-in account. Default 3; the platform also enforces the family's plan |
| `AULE_FREE_ACCESS` | `1` bypasses plan/trial quotas and the browser's daily cap when set on both platform and playground. Authentication, consent, safety gates and individual session deadlines remain enforced |
| `PLAYGROUND_ENGINE` | `1` asks the platform to run supported topics through the session engine |
| `AULE_AGENT_NAME` | The agent to ask for. Default `aule-tutor` |
| `AULE_PLATFORM_URL`, `AULE_ADMIN_TOKEN` | Required for the family experience. Sessions are created by the [platform](../platform/README.md); sign-in uses emailed codes and configured Google, GitHub, Facebook or Apple providers |
| `PLAYGROUND_CHILD_ID` | Optional, with a platform: a child profile to try the tutor with. Its guardian must have consented to `voice` |

Put it behind a reverse proxy with HTTPS: browsers only give the microphone and the camera to secure pages.

The team's panel moved to its own console, https://admin.meetaule.com. Its old
addresses, `<base path>/admin` and `/admin`, with or without a trailing slash,
answer a 302 to exactly that address, and pass nothing of the request on; the
old `api/admin/*` routes, `admin.js` and `pilot.js` are gone (404). An
unknown page opened by a browser returns to the start page. Unknown API routes,
files and write requests keep their error responses. These redirects are not
cached and do not accept a destination from the request.

### Links per source and the family guide

Choose the destination for a campaign when sharing its link. Use a group
label such as `piloto-docentes` and keep personal or student identifiers out
of both URLs.

| Where the link takes the reader | What the team can measure |
| --- | --- |
| [Public landing with a campaign label](https://meetaule.com/?utm_source=piloto-docentes) | PostHog counts public page views and clicks to try the tutor. Opening the tutor from the landing drops the campaign parameters. |
| [Playground with a source code](https://playground.meetaule.com/session/?src=piloto-docentes) | The [pilot panel](https://admin.meetaule.com/#pilot) groups new families by source and signup week to report activation and return. |

PostHog runs on the public website and shop. A public click records an event.
The platform measures tutoring from its own records. A shared campaign label
can describe a group in both reports. Individual clicks and family accounts
have no join key.

While signed out, opening the Playground or either family guide with a valid
`src` sets the HttpOnly cookie `aule_source` for 30 days. The code starts
with a lowercase letter and contains up to 24 lowercase letters, digits or
hyphens in total. The next successful sign-in passes the code to the platform
and clears the cookie. The platform records the source only when creating a
family. The bare-host, base-path and guide redirects preserve the query.

The family guides are `<base path>/guia` in Spanish and `<base path>/guide`
in English. The server prepares the HTML for both when it loads the assets.
They work without JavaScript. With `AULE_FREE_ACCESS=1`, they explain the
current free access and the possible daily limit. In paid mode they explain
the trial, its start and the plan. Keep the wording in both languages aligned
with [the billing configuration](../platform/BILLING.md).

Rooms wait up to two minutes after a network disconnect so LiveKit can rejoin
the same session. This applies both with the platform and to operator sessions
issued by the playground. The page shows its reconnecting state while the SDK
retries; a failed recovery still reports that the connection was lost. Reload
recovery for families is described below; an ended tutor cannot be resumed.

## The family app's API

The family app ([meet-aule/aule-app](https://github.com/meet-aule/aule-app))
reaches the platform, which listens only on its own machine, through this
server: `<base path>/api/v1/<path>` goes on to the platform's `/v1/<path>`. In
production that is `https://playground.meetaule.com/session/api/v1`. The list
is in `src/passthrough.ts`.

- **Only the app's calls.** Signing in by code or with Google, signing out,
  `me`, adding a child, a child's profile, consents, reviews, skills, sessions
  and memories (with `limit`) and forgetting one, the skill catalog, a
  session's state and ending it, the notices and the family's devices. Anything
  else is a 404 that reaches nothing: starting a session, the team's routes,
  the metrics, the agent's, the devices' own (`ota`) and the health check, and
  so is another method or an address that is not quite one of these. Each part
  of an address is a word of its route or an id; a query is the route's own
  number, once, or a 400.
- **Only the bearer.** Of the request's headers only `Authorization` (`Bearer`
  and a session's token) and `Content-Type` go on, with the page's own
  `User-Agent`; a cookie, an address or anything else the request carried stays
  here, and of the platform's answer only its status, its type and its body
  come back. Without a bearer only signing in goes on (401 otherwise); the
  operator's token is refused with the answer a wrong token gets, and a line in
  the log that says it was tried.
- **Bounded.** A body is JSON of 16 KiB at most (413, and the connection closes)
  sent within 10 seconds (the connection closes otherwise); the platform has 10
  seconds to answer (503 otherwise). The refusals are in the platform's error
  shape, `{"error": {"code", "message"}}`.
- **Nothing of a request is logged**, only a route's shape when the platform
  does not answer: never a token, an id or a body.

The family API accepts connections only from the local host. Its Worker sends the
bearer and body over a dedicated encrypted tunnel. The playground checks the
Worker's origin credential before handling a mobile request. The page's own
requests arrive from the local host as well, through the tunnel the Worker uses
for them, so the credential is what closes the family API to them: the Worker
takes it out of everything it forwards for a browser, and sends every address
the server reads as the family API's by the API's own way. The Worker returns 503 when its protected origin
is unavailable. Provision and verify that route before rolling out this server
or distributing a native build to families. See the [mobile API rollout](../../infra/edge/README.md#family-mobile-api).

## Boundaries

- The platform owns accounts, consent, transcripts, retention and learning records. The browser server has no database; its cookies carry sign-in, source attribution and encrypted recovery state.
- The page does not record audio or camera frames. Live media and typed turns still reach the tutor and its configured providers; the platform processes turns for review under its retention rules.
- Without a platform, only access-code operator tests are available. Ten wrong access codes in a minute lock that code endpoint until the minute passes.
- A browser device-screen simulation does not validate physical firmware, a hardware microphone switch or an IoT network connection.

## Develop

Node 24 runs the TypeScript sources directly.

```bash
pnpm install --frozen-lockfile
pnpm --filter @aule/playground typecheck
pnpm --filter @aule/playground test
node --env-file=../../.env src/server.ts
```

## Testing as on the device

- **Device screen** («Modo tinta», a switch under the session's stage, shown only to Aule's team and off until selected) shows the drawing as the device's panel would: the panel's frame, snapped to black, white and one grey, with a flash on every redraw, and the exercise in hand drawn as well as written. It does not imitate ghosting. Families never see it (FIGMA.md D32).
- **Hold to talk** appears when the tutor sets the participant attribute `aule.turns` to `manual`. The microphone is then closed except while the button (or the space bar) is held; Space talks wherever the focus is not on another control, and on «Mostrar mi tarea», «Listo» and «Cancelar» too (Enter presses those): pressing calls the tutor's `start_turn`, letting go calls `end_turn`, and losing the button or the window calls `cancel_turn`. The microphone switch is the device's mute: while it is off nothing is sent. While the button is held, a bar inside it follows the microphone's level, measured in the browser.

- **Typing** to the tutor works at any time, next to speaking. A typed message passes the same safety gates as a spoken one.
- **Answers to tap** come under Aule's question when it has a few possible answers: the engine's (such as «Sí» to «¿Empezamos?», a break's activities or «No tengo mi tarea») or the tutor's model's, once the question has been said. A tap is the student's turn, sent as a typed message, so it passes the same safety gates; where several may be marked, «Listo» sends them as one turn, joined by commas. Once answered, or once the conversation moves on, they cannot be pressed. FIGMA.md D44.
- **Report for the family**: with the team box ticked and a platform, the page shows, after the session ends, the summary and next step the review wrote for the family.

### Reload recovery and session endings

A signed-in family can reload, select the same student and choose «Seguir con
la sesión» within the room's 120-second departure window: that student goes
straight to A05, which asks «¿Seguimos donde nos quedamos?» (FIGMA.md, D22).
The agent stays alive with its conversation context; an abandoned partial
push-to-talk turn is cancelled. Resume uses the same room and participant
identity, with no agent dispatch, no new platform session, no extra quota charge
and no clock reset. Another tab that is still connected must leave before resume
succeeds. Choosing a new session («Empezar otra sesión») explicitly closes the
previous one first, then asks A04 what the new one is for, as any new session is.

The browser holds an encrypted HttpOnly/Secure/SameSite=Strict cookie scoped to
the app. It contains only room routing, the student identifier, a hashed sign-in
owner and the original deadline, never a room JWT, dispatch metadata, names or
transcripts. There is no BFF ticket cache to lose on a restart or evict when full.
AES-256-GCM authenticates the cookie; HKDF derives a separate key from the existing
LiveKit credentials and binds the ticket to the app's base path. These use
[Node's crypto primitives](https://nodejs.org/docs/latest-v24.x/api/crypto.html).
No new secret, database, volume or service is needed.

Ending or resuming a session is refused (403 `wrong_origin`) when the browser
names an origin that is not the page's own, as a billing write is; one rule
decides both (`ownOrigin` in `src/access.ts`). The page's own origin is
`PLAYGROUND_PUBLIC_URL`. The Host header is not compared with it: behind the
edge Worker (`infra/edge`) a request arrives with the server's own address as
its Host, never the one people open. Only a server with no public address set,
as one run by hand, goes by the request's Host.

Each recovery still rechecks family authorization, voice consent, remaining time
and the live tutor. The ticket is routing, never permission to join: platform
revocation or closure wins even if an old cookie is replayed. Tickets expire five
minutes after the deadline so the final reason can be read; those extra minutes
never allow a resume. Rotating the LiveKit credentials, changing the base path or
deploying this format over the old RAM tickets invalidates old tickets. Deploy
when rooms are idle. A tutor restart still loses its in-memory conversation;
this recovers a live tutor across a BFF restart, not an ended tutor. Operator
access-code sessions do not support reload recovery.

When signalling or media reconnects, a held microphone is muted locally at once.
Pending microphone starts and delayed releases cannot submit the interrupted
turn. On return the page asks the tutor to cancel partial input, then a fresh
press starts a new turn; automatic turns still respect the microphone switch.
The original clock continues. Tests cover HTTP recovery after recreating the BFF,
tampered tickets, revocation, and delayed microphone/RPC promises on the page.
These synthetic checks do not validate a physical IoT board or mobile radio.

`LIVEKIT_URL` is also the server-side RoomService address (converted to HTTP);
the browser still uses `AULE_LIVEKIT_PUBLIC_URL`. Session lifecycle responses are
`no-store`. The page explains known endings on the student's end screen
(FIGMA.md, D23) using fixed Spanish/English text in `public/session-messages.js`;
it never renders raw provider errors. Old sessions may have no stored reason.

### Email unsubscribe

`/unsubscribe?token=…` under the configured base path is public and needs no
account cookie. GET/HEAD only show confirmation. POST forwards the signed,
notice-only capability to the platform; it never forwards cookies or the
operator credential. The page is Spanish/English, works without JavaScript,
and never caches or includes third-party assets. Deploy this route before the
platform/worker release that puts it in notice emails.
