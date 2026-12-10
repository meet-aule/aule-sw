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

In a session, Aule's face is at the centre of the screen, on a stage, with one line under it that says whose turn it is. The face is a cuy with glasses in pixel art: a character (`web/src/cuy.ts`) for the [wobnimo](https://github.com/Pouryaak/wobnimo) mascot engine, shown in pixels by `web/src/pixels.ts`, whose mouth moves while Aule's voice sounds (FIGMA.md D37). `npx wobnimo check web/src/cuy.ts` checks the character and `npx wobnimo preview web/src/cuy.ts` draws it in every state. Before each session the student can choose another animal for that face on A05: a T. rex, a spinosaurus, a velociraptor, a hummingbird, an axolotl, a platypus, a cat, a bunny or a panda. The cat, bunny and panda come from the engine's cast; the other models are custom characters shown in the same pixels (`web/src/mascots.ts`); the platform keeps the last choice for the student's next session (FIGMA.md D53). Drawing a face costs the browser a frame, and its first drawing far more, so `web/src/faces.ts` has a face drawn only while its screen shows, and of A05's tiles only the chosen one moves: the others are stills, drawn once and one at a time. The engine draws with WebGL2 and throws where there is none, so the page asks for it once, before the engine's script runs (`canDrawFaces` in `web/src/pixels.ts`; the page's entry, `web/src/main.tsx`, loads `wobnimo.js` after `app.js` for this): a browser without WebGL2 has its faces left out and keeps the plain dot, as one that cannot run the engine at all does. When the tutor shows something (an exercise, fraction bars, a number line...), the page draws it on the stage from the description it receives, and the face moves to a band at its bottom until the next drawing, a new exercise or the end; `web/src/visuals.ts` is that drawing code, a plain function from the description to SVG. FIGMA.md D30.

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

Design notes, measurements and history that are not needed to build, run, test or configure this are in [aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/playground/README.md).

### Languages

The public documentation at `<base path>/docs` opens independently of a family account.
It covers the first session, the conversation and board, student summaries and the
fraction-bar JSON example from `contracts/visuals`. Section fragments are shared by both
languages, including `docs?lang=en#developers` for the English technical reference.

The page is in Spanish or English. Every word it says is in `web/src/words/`, one file a language with the same groups and keys (`es.ts` is the source, and what a missing key falls back to); `web/src/i18n.ts` says them, with `{name}` places and the language's own plural forms, and writes dates and numbers in its locale. The prerendered screen markup holds the Spanish, as what shows if the scripts fail, and names each element's key in `data-i18n` (an attribute's in `data-i18n-attr`). FIGMA.md D48.

- **Which language shows.** `web/src/language.ts`, the first module the page's script runs (`web/src/main.tsx`), settles it before any screen shows: `?lang=en` in the address (a link from the landing), then the language picked before in this browser, then the first of the browser's own languages the page has, then Spanish. The address keeps `?lang=` through the page's own steps; GitHub's, Apple's and Facebook's sign-in come back to the bare address, so the language is kept as the person leaves for them.
- **The picker.** In the entry's corner and among the home's account links: each language by its own name. Picking one changes the page at once, with no request, and is remembered in this browser (`aule.language`): a preference the person asked for, read by the page alone. The kept choice is not sent by itself; the language the page shows goes with a sign-in (next point). Nothing is kept for a language that came from the browser's own settings.
- **The sign-in's mail.** A request for a code, the code's check and a Google sign-in say which language the page shows (`language`, `es` or `en`; anything else is Spanish). The platform writes the code's mail in it and keeps it on a new account, for what Aule writes to that guardian later. A sign-in through GitHub, Apple or Facebook does not say it: an account made that way starts in Spanish.
- **Not the tutor's language.** The screens a child reads and the tutor's voice follow the student's «Idioma de las sesiones» (Configurar), as before: a family can read the app in English and have sessions in Spanish.
- **Another language** is one more file in `web/src/words/`, named in `i18n.ts` (`LANGUAGES`); the build puts it in `language.js` with the others. `test/i18n.test.mjs` then holds it to the Spanish: every key, every `{place}`, no word left empty, and no screen that keeps a word only the Spanish has.
- **Left as they are in every language:** Aule's name, a family's own words, what the tutor and the platform say (a session's skills and summaries, the engine's exercise card), the legal pages and «Libro de Reclamaciones», the family guide's two pages, and the web manifest.

### What families type

Every box where a family types something Aule keeps or says is cleaned as the platform cleans it, by the same steps (`web/src/typed.ts`, after `apps/platform/src/typed.rs`): the child's name on the name screen and in Configurar, another interest, the note, the interview's answers, the guardian's name at sign-up and SE00's topic. Letters in another style become plain ones (NFKC), what shows nothing or steers the text's direction goes, typographic apostrophes and dashes become `'` and `-`, and white space becomes single spaces; in a name, `_`, `.`, `,` and middle dots also become spaces and emoji go. What is sent is the cleaned text.

The line under the box says, as it is typed, what will be kept («Se guardará como: …», on SE00 «Aule lo leerá así: …», in the student's language) when it differs from what was typed in more than its spaces, and, after a paste that brought invisible characters, that they will not be kept. A name is letters of any script, with one space, hyphen or apostrophe between words, and 2 to 40 characters: a digit or a symbol is said under it at once, a name too short once the parent leaves the box or presses the button, and the form is not sent until it fits (the field is marked invalid and takes the focus). The platform cleans and checks again, and is the rule that holds: its `name_invalid` and `name_refused` reach the page as a 422 with that code (`src/server.ts`), and the page says them in its own words, never the platform's (`students.js` `nameAnswer`). Each line is the field's description (`aria-describedby`), not a live region of its own, as [Modern Web Guidance's form validation guide](https://github.com/GoogleChrome/modern-web-guidance/blob/v1.0.0/skills/modern-web-guidance/guides/forms/validate-input-after-interaction.md) asks; unlike it, a character a name cannot have is said as it is typed, because it is wrong however the name ends. `test/typed.test.mjs` holds the page to the platform's examples and to the same properties over generated strings.

## Browsers

The page works in **Safari and iOS/iPadOS 15 and later, Chrome and Edge 100 and later, and Firefox 115 and later**. Families use the devices they have: an iPad or iPhone that stopped at iOS 15 still runs Safari 15, and that is the floor. Vite builds the scripts for those browsers (`BROWSERS` in `vite.config.ts`), which turns newer syntax into older; what a browser does not have, it cannot add, so the code keeps to what those browsers run:

- **Scripts** use no syntax newer than Safari 15.0 (no regular-expression lookbehind, no class static blocks): one such line stops its whole module. A newer function is called only behind a check that it exists, with the older way beside it (`structuredClone`, `Object.hasOwn`, `Array.prototype.at`, `requestSubmit`, `crypto.randomUUID`, which LiveKit calls too, and `<dialog>`'s `showModal`, where «Terminar» falls back to the browser's own confirm and the docs leave out their search).
- **Styles** give a newer value an older one first (`100vh` before `100dvh`, a plain colour before `color-mix()`, `-webkit-mask` and `-webkit-appearance` beside the unprefixed ones). A selector list never mixes `:focus-visible` with selectors that do not need it, since an older browser drops the whole list; before Safari 15.4 the focus rings show on `:focus`.
- **What degrades on Safari 15.0–15.3** and stays usable: layout refinements written with `:has()`, `text-wrap: balance`, the home menu's `inert` while it fades, and a photo's EXIF orientation (Safari before 17 rejects `imageOrientation: "from-image"`; the photo is decoded with the browser's default). An iPad or iPhone on iOS 15 can update to 15.8, whose Safari 15.6 has `:has()` and `<dialog>`.

`test/browser-floor.test.mjs` holds the page's scripts as they are built, LiveKit's and wobnimo's bundles and the style sheets to this, with plain Node: Safari 15 itself cannot be automated. `test/browser/` opens the signed-out entry in Chromium, Firefox and WebKit, and in WebKit as an iPhone 13 and an iPad Mini, with Playwright: no page or console error, every module loaded, LiveKit's client present, the language picker working, and Aule's face defined, or left out where there is no WebGL2. Before the tests, `test/browser/warm-up.ts` opens the page once in each browser, so that no test pays for a browser's first start on the machine. CI runs both; to run the browsers yourself, `npx playwright install --with-deps` once, then `pnpm --filter @aule/playground test:browser`.

## Open teaching resources

The public activity library at `<base path>/resources` includes original, bilingual
fifth-grade fraction exercises with lesson plans, observation rubrics and exit
questions. Families and teachers can print or download an editable Markdown
guide under Apache-2.0 without an account or model credentials. The activities
are published from `public/teaching-resources.json` inside the installed content
package. Set `AULE_CONTENT_DIR` for native runs or `AULE_CONTENT_PACKAGE` in the
shell that runs Compose. For software tests, run
`bash scripts/prepare-test-content.sh --guides` from the repository root.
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

### Pages opened from the family app

Google Play and the App Store do not let an app lead people to pay for what
it sells in any other way (Google Play's Payments policy; the App Review
Guidelines, 3.1.1). So a page the family app opens shows no web checkout:

- **How the page knows.** The app opens it as `?app=android` or `?app=ios`.
  The server keeps which app in the `aule_app` cookie for a day
  (`src/from-app.ts`), so the page's own steps, a new tab and the family guides
  know it too; the app sets it again each time it opens a page. It holds the
  app's name and nothing else, and the page reads it (`web/src/in-app.ts`). The
  app opens the system's browser, whose user agent it cannot mark: that is why
  it is a query and not a user-agent token.
- **What the page leaves out.** «Mi plan y mis pagos» shows the plan and its
  payments but no plans to buy, no Mercado Pago and no «¿Ya pagaste?»; a payment
  still pending says so without sending anyone to Mercado Pago. The plan's
  words for an ended trial, and the refusals `trial_used` and `trial_over`, say
  what happened without the web's price or «Mi plan y mis pagos» (`steps.ts`
  `planLine` and `limitKey`). What the markup marks `data-web-only` is hidden:
  the footer's link to the landing. The family guides leave out what is
  between `<!-- web-payments -->` and `<!-- /web-payments -->`: the plan's price
  and how to pay on the web.
- **What the server refuses.** `api/billing/subscribe` and `api/billing/month`
  answer `403` with `in_app` to a request with the cookie, whatever the page
  shows. Reading the plan, cancelling a renewal and activating a device's
  months work as on the web.

A plan bought on the web still works in the app: the stores allow using in an
app what was bought elsewhere.

## Boundaries

- The platform owns accounts, consent, transcripts, retention and learning records. The browser server has no database; its cookies carry sign-in, source attribution and encrypted recovery state.
- The page does not record audio or camera frames. Live media and typed turns still reach the tutor and its configured providers; the platform processes turns for review under its retention rules.
- Without a platform, only access-code operator tests are available. Ten wrong access codes in a minute lock that code endpoint until the minute passes.
- A browser device-screen simulation does not validate physical firmware, a hardware microphone switch or an IoT network connection.

## Develop

Node 24 runs the server's TypeScript sources directly. The page's own code is in `web/`: Preact and
TypeScript in `web/src/`, and the files served as they are (fonts and images) in
`web/public/`. `pnpm build` (Vite, `vite.config.ts`) writes the page into `public/`, which the server
serves and which is not kept in the repository; the tests build it first. After an edit to `web/`,
build again. The build renders the playground, documentation, activities, family guides and unsubscribe responses
from Preact in `web/src/pages/`. Vite compiles the CSS Modules alongside their components. In the browser, `web/src/hydrate.tsx` attaches the family and student controls
when the router first needs them. The profile editor and farewell are ready before navigation
because their controllers populate them first. The device lobby and live session keep their
media elements in place. They hydrate the mascot choices and conversation controls separately.
The session uses the official LiveKit client through the exports in `web/src/session-client.ts`.

```bash
pnpm install --frozen-lockfile
pnpm --filter @aule/playground typecheck
pnpm --filter @aule/playground test
pnpm --filter @aule/playground build
node --env-file=../../.env src/server.ts
```

**How the tests are written.** A test runs the code and checks what it does: import the module, or, for the page's scripts that export nothing, take the functions by name with `test/support/page-code.mjs` and run them with `node:vm` against stand-ins for the DOM, the room and `fetch` (`lobby-entry.test.mjs`, `camera-aim.test.mjs`, `tutor-gone.test.mjs`). Do not assert the source's wording: no regular expression over a function's body, no count of how often a string appears, no order of statements. A refactor that keeps the behaviour must keep the tests green. A check over the source text is allowed only for a privacy, safety or legal rule that running the code cannot show, such as nothing being logged, stored or sent, the microphone's meter never reaching the speakers, the camera turning on only when the child asks, consent boxes starting unticked, or a Figma citation that `figma.test.mjs` exists to check; it matches the one token that carries the rule, and says so in a `// Source check kept:` comment. Markup and style sheets are the page's data and may be checked as such.

## Testing as on the device

- **Device screen** («Modo tinta», a switch under the session's stage, shown only to Aule's team and off until selected) shows the drawing as the device's panel would: the panel's frame, snapped to black, white and one grey, with a flash on every redraw, and the exercise in hand drawn as well as written. It does not imitate ghosting. Families never see it (FIGMA.md D32).
- **Hold to talk** appears when the tutor sets the participant attribute `aule.turns` to `manual`. The microphone is then closed except while the button (or the space bar) is held; Space talks wherever the focus is not on another control, and on «Mostrar mi tarea», «Listo» and «Cancelar» too (Enter presses those): pressing calls the tutor's `start_turn`, letting go calls `end_turn`, and losing the button or the window calls `cancel_turn`. The microphone switch is the device's mute: while it is off nothing is sent. While the button is held, a bar inside it follows the microphone's level, measured in the browser.
- **How the audio travels** is measured in the browser while a session lasts (`web/src/link-stats.ts`, AUL-8): every ten seconds the page reads the WebRTC statistics of its microphone's sender and of the tutor's voice's receiver (livekit-client's `getRTCStatsReport()`), keeps each stream's totals, and calls the tutor's `client_link` with what they add up to, and once more as the session ends. It sends the shares of packets lost and of audio the browser filled in, jitter, round trip and buffer times in milliseconds, and the browser's family (`chrome`, `safari`, `firefox` or `other`): no user agent, no address and nothing of what is said. The agent keeps the last report with the session's measures (`client_*`, [its README](../agent/README.md)). A reading or a report that fails is skipped and never stops a session.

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
(FIGMA.md, D23) using fixed Spanish/English text in `web/src/session-messages.ts`;
it never renders raw provider errors. Old sessions may have no stored reason.

### Email unsubscribe

`/unsubscribe?token=…` under the configured base path is public and needs no
account cookie. GET/HEAD only show confirmation. POST forwards the signed,
notice-only capability to the platform; it never forwards cookies or the
operator credential. The page is Spanish/English, works without JavaScript,
and never caches or includes third-party assets. Deploy this route before the
platform/worker release that puts it in notice emails.
