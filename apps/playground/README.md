# Playground

The browser tutor serves family sign-in, student profiles and consent, and
tutoring with voice, text, exercises and an optional camera. The Node server
owns the web session and calls the [platform](../platform/README.md) for
accounts, plans and progress. Child sessions require both
[agent safety gates](../agent/README.md). Operator access-code tests use a
separate API. Staff use the [team console](../admin/README.md).

See [FIGMA.md](FIGMA.md) for screen behaviour and
[aule-docs](https://github.com/meet-aule/aule-docs/blob/main/apps/playground/README.md)
for design history.

### Languages

The account interface and public `/docs` use Spanish or English. The page
prefers an explicit `?lang=`, then the saved choice and the browser preference.
The sign-in request uses the interface language. The student's session
language controls child-facing screens and speech. Translation keys live in
`web/src/words/` and `test/i18n.test.ts` checks parity. Both languages share
documentation fragments such as `/docs?lang=en#developers`. The family
guide, documentation and activity links keep that language on the way back
to Aule. An explicit `?lang=en` also selects the English link preview and
installation manifest before any JavaScript runs. The picker updates the
manifest and build labels in place. Both installations use the same start
address so opening Aule still respects the family's saved choice.

### The family's pages

The sidebar links to the family's students and account (`?page=account`).
In «Mi cuenta», «Pagos» opens billing (`?page=billing`). Both pages share
the «Cuenta» icon in the sidebar (`web/src/components/FamilySidebar`,
`web/src/family-navigation.ts`, FIGMA.md D56).
A student's days of class (`?page=days&student=`) and learning plan
(`?page=plan&student=`) have an address too, which Aule's emails open.
A reload stays on the current page, and a link opened
signed out leads there after the sign-in. `?billing=return`, where a payment
comes back, opens billing, which asks the provider each time it opens. «Ayuda» opens the
guides' index in the page's language. Each card has a handwritten name and actions for starting,
summaries and settings. On each visit the heading follows the local clock,
the weekday and a few special dates. An open session takes priority.

With memory consent, the server maps the newest preference in the last 20
memories to one of twelve drawings. Only the drawing key reaches the home.
Without a match or if the read fails, cards use drawings in list order.
A 40 × 30 canvas uses the mascot’s flat palette filter. The card scales
the drawing by two or three so its pixels stay square.
The last card opens consent for another student. With no students an
existing sign-in sees the same action across the whole row, with a
translucent reading cuy. A new registration still enters consent directly.

When adding a student, a signed-in guardian can open an optional section
under the grade. Only selecting the student's sex and explicitly granting
permission sends an answer, together with the new profile. The registration
draft, family list, student cards, tutor and session memory never receive
this answer. It is for comparing progress across groups in the same grade.

The editor reads the answer on demand through `POST api/student/statistics`
with `student_id`. A write includes `statistics` with the separate choice
described in the [platform API](../platform/README.md#learning-statistics).
Corrections and withdrawals do not depend on saving other profile edits.

Neither the profile interests nor the tutor mascot chooses the drawing.
From 720 px up, the sidebar is an 80 px column of icons. Hover or focus
an icon to see its name. Account and sign-out sit at the bottom. Below
720 px, a button in the top bar opens the same links and sign-out with
visible labels. Escape closes the menu or dismisses a label.

Home shows a warning above the student cards when sessions are running
low or study is blocked. The disabled start button describes the reason
to screen readers. While the team asks for a card (`free_diagnosis` in the
plan), each student's button is their own (`steps.ts` `startOf`): the free
diagnosis they have not finished, or the way to «Pagos» for the card's free
days or the plans. Billing shows the plan allowance, recovery rule and
plan end date. The end date says how long the plan lasts. The platform
does not report when the next session becomes available. When the platform
offers free days (`trial_days`), billing says the first charge's day and
amount before the card is left, sends the days it showed, and draws the offer
again if they changed meanwhile. A month paid at once can be given back until
`refund_until`. Without those fields billing is as it is without the trial.

The site and legal links stay in the page footer. Among the family pages,
only the account shows the build details there.
The account page groups language, stored data and account erasure in three
expandable rows. A right arrow marks «Pagos» between the last two rows.
Erasure still requires the account email and a separate confirmation.

### Student grades

Creating a student or saving their full profile requires a school grade
(`P1`–`P6` or `S1`–`S5`). The family chooses it even when postponing the
first session. The page and the Playground server both check the choice.
Older profiles without a grade open with an empty selector. Saving the
family questions alone preserves the existing profile's grade.

### The family questions

Starting a new student's first session opens the three optional questions
before the hand-off. Choosing Start later saves the profile and returns home.
For an existing student with empty interests and no note, Start opens the
same questions unless the student has an open session or a recognized
preference from a conversation. A profile that could
not be read is never treated as empty.

The adult can select interests, up to two goals and a tone. Back keeps the
choices until the family returns home. Skipping discards the draft and
continues to the hand-off or the student's usual session flow. The page
remembers that choice for this student only until reload or sign-out.

«Listo» sends one `api/student/save` request with `scope: "preferences"`.
The server keeps the grade, language, consent, subjects and school methods.
A successful save plays a thank-you and continues. A failed save leaves
the answers in place for retry. No family audio is captured or uploaded.

The start button prepares playback and preloads the three MP3s in the
interface language. Leaving a step stops playback and invalidates
pending decodes. The questions work with audio unavailable.
French recordings are stored for future use. The interface and tutor still support Spanish and English only.

#### Re-record a line

Update the matching `voice` key in `web/src/words/` and the recorded line
in `web/src/contracts/voice.ts`. The latter lists every file and transcript.
`test/interview.test.ts` checks every language and file.

From the repository root with Node 24, ffmpeg and a running agent, use
the following commands to replace the Spanish thank-you. The first runs
`docker compose exec -T agent /app/.venv/bin/python -` with the agent’s own
AssemblyAI key. It prints JSON lines of base64 mono PCM at 24 kHz. The
second trims leading silence and writes 64 kb/s MP3s. Omit the question
for every line or both arguments for all three languages. Listen and
check the transcripts before committing the new recordings.

```sh
takes=$(mktemp)
node apps/playground/scripts/record-questions.mjs es thanks > "$takes"
node apps/playground/scripts/record-questions.mjs --mp3 < "$takes"
rm "$takes"
```

### What families say

Before a student's first session, and later from their settings, the family is
asked three questions: how the student is, what they hope for and what Aule must
be careful with. They answer aloud or in writing, and can skip any of them. With
`ASSEMBLYAI_API_KEY`, the key the agent hears with, the page sends what they say,
up to two minutes, straight to that provider with a pass this server gives for one
answer. No recording is made or kept here; the words show on the page for the
family to correct. Without the
key there is only the box to type in. The platform keeps the three answers apart
from the profile: only the family reads them, and the tutor is told them.

### What families type

`web/src/typed.ts` mirrors the platform's normalization. The UI shows the
cleaned name or topic, and reports invalid names by the field. The platform
validates again and the page translates `name_invalid` and `name_refused`.
`test/typed.test.ts` checks the shared examples and generated strings.

### How a child answers on the board

A drawing the tutor sends with `respond` takes an answer on the board
([contract](../../contracts/README.md#answers-on-the-board)); its right
answer stays with the tutor. `web/src/board-answer.ts` is the controller,
and `web/src/widgets/` holds one widget per kind and mode, named in
`widgets/index.ts`. A widget adds its own layer to the drawing (or its
controls to the exercise card), keeps the state in the contract's shape,
moves by pointer and by keyboard, and leaves a target a finger's band across
(`FINGER` in `visuals/design.ts`, 44 CSS pixels on the smallest phone). A
handle it drags holds the finger's touch (`holdTouch` in `board-svg.ts`): a
phone otherwise takes the drag for a pan of the board and cancels it, and
Chromium does not apply touch-action to an SVG's children. While a widget is
up the page is marked `data-answering`: on a phone the board then takes the
conversation's spare room, as the camera does. In either orientation the
drawing and its controls scroll above a separate row for «Listo». The keypad's
field stays at the top while the lower keys are in use. Where the board is too
short to show the field and the keys under the drawing (a small phone, a
phone on its side), a tap on the drawing (a table's own box) takes its field, and a
finger's brings the keys into sight under it (`showKeys` in `keypad.ts`): the
whole keypad with the least scroll where the board holds it, its first rows
where it does not. From 901 px wide the field and the first row of keys show
under the drawing at any height; on one column a drawing with a keypad leaves
it 330 px (and is never under 196 px), and on a short phone held upright it
leaves the line that says how to answer in sight. The controller gives every widget the same
«Listo»; it sends the answer with the tutor's RPC `board_answer` and keeps it
in the board view, so the tutor reads it at every turn and «ya lo puse», said
aloud, works without the button. A number line's point is dragged or tapped,
and the arrow keys move it a place (Page Up and Page Down a tick, Home and
End to the ends). It stops where the agent counts places, as Khan Academy's
Perseus snaps it (`snapDivisions`). An exercise's options are marked, one or
all that apply, in the board's question card. Enter sends; Space marks an
option without starting the talk button. Reviewing the history takes the
widget off and keeps the answer, and a session's end forgets it. A new family is a
file in `widgets/` and a line in its index. `test/board-answer.test.ts`
pins the widget's line to the one `visuals.ts` draws and checks every state
against the contract. `test/browser/board-answers.spec.ts` drags and taps in
Chromium, and `test/browser/board-finger.spec.ts` drags every handle with a
finger in a session, in Chromium as an Android phone.

### Board notes

Replay keeps the steps in this tab for the session. Each caption keeps the
last three distinct tutor lines that fit in 480 characters, without copying
the exercise statement again. Print uses at most twelve recent distinct
drawings in lesson order. On paper, short questions lose the blank space
above and below them. Returning from print or leaving clears the print
view. Neither action saves a transcript or sends the notes to the server.

### Sounds

A session's sounds are made in code with the browser's Web Audio, through one
mix with an echo and a limiter: no file is fetched. Joining and leaving have a
chime. Answers have earcons (`web/src/answer-sounds.ts`), played when the tutor
says code checked one: right (`contracts/right-answer`) or not right yet
(`contracts/not-yet`). The design follows what is known of sound and feedback:

- **Earcons, one family.** Short abstract motifs that mean something by their
  contour, register, rhythm, timbre and loudness, made as a family that shares
  a timbre and a key so they are learnt together (Blattner, Sumikawa and
  Greenberg 1989; Brewster, Wright and Edwards 1995). The tutor's words follow
  each one, so a child learns what it means within a turn or two.
- **Consonant, and major.** Every note is on C major's pentatonic scale, which
  has no semitone and no tritone, so no two of its notes clash: it is among the
  most consonant sets of five notes (Huron 1994), and the scale Orff and
  Keetman's *Music for Children* starts with. Children from about six hear the major mode as happy (Dalla Bella et
  al. 2001), so both sounds stay in it. C major has the notes of the joining
  chime's A minor.
- **Right: rising to an arrival.** Do, mi and a higher note, short, short and
  long, each louder than the last, under half a second.
- **A run climbs a ladder.** Each right answer in a row puts that last note a
  step higher on the scale (G5, A5, C6, D6, E6, then G6), so a run is heard
  growing and the sound never quite repeats: a sound repeated as it is fades
  from attention (Thompson and Spencer 1966). The third, the fifth and every
  fifth after are milestones, with a flourish of under a second: a rush up the
  scale landing on the C major chord. An answer not right yet, or a new session,
  starts the run again. A question that finds the level plays a smaller sound
  (two notes at half the level) on the same ladder, and never a flourish. In a
  session the engine runs no answer is told not right yet (the engine tells
  right ones only), so there a run counts the session's right answers.
- **Not yet: soft, short, and about the work.** Feedback should say where the
  work stands, not judge the learner (Hattie and Timperley 2007); feedback that
  turns attention to the self often lowers performance (Kluger and DeNisi
  1996), and a mistake is part of learning: not yet, rather than wrong (Dweck
  2006). So it is la falling a whole step to sol, below a right answer's motif,
  dark, dry and with a soft onset, quieter and shorter than any right answer:
  no buzzer, no clash, no minor key and no sad slide. It ends on sol, where a
  half cadence rests, so it sounds unfinished: there is more to come. A right
  answer is always the more salient sound.
- **At once, and small.** Each starts 50 ms after its message, inside the 0.1 s
  in which a response feels immediate (Miller 1968; Nielsen 1993), and before
  the tutor's words. No note is louder than a right answer's 0.12, which was
  measured through the page's mix at about 6 dB under the joining chime; the
  new sounds have not been measured, nor heard against the voice on a device.

They play only where Aule's voice would, and never into the microphone: not
while the talk button is held or just let go, the browser holds the session's
sound back, the connection is down or the audio is not running, and never
later. None plays in a first meeting: a meeting never says right or wrong, and
the session's step names its stage (`rapport`, `t1`, `ready`, `t2`, and its
end). The stage counts what played (`data-right-sounds`,
`data-not-yet-sounds`) for tests.
`test/answer-sounds.test.ts` holds the design to these rules as data and as
the page plays it.

Sources: Blattner, Sumikawa and Greenberg, "Earcons and icons: their structure
and common design principles", *Human-Computer Interaction* 4(1), 1989.
Brewster, Wright and Edwards, "Experimentally derived guidelines for the
creation of earcons", *Adjunct Proceedings of HCI'95*. Huron, "Interval-class
content of equally tempered pitch-class sets: common scales exhibit optimum
tonal consonance", *Music Perception* 11(3), 1994. Dalla Bella, Peretz,
Rousseau and Gosselin, "A developmental study of the affective value of tempo
and mode in music", *Cognition* 80(3), 2001. Thompson and Spencer,
"Habituation: a model phenomenon for the study of neuronal substrates of
behavior", *Psychological Review* 73(1), 1966. Hattie and Timperley, "The
power of feedback", *Review of Educational Research* 77(1), 2007. Kluger and
DeNisi, "The effects of feedback interventions on performance",
*Psychological Bulletin* 119(2), 1996. Dweck, *Mindset*, 2006. Miller,
"Response time in man-computer conversational transactions", *AFIPS Fall Joint
Computer Conference*, 1968. Nielsen, *Usability Engineering*, 1993.

**The exam's music.** The sheet of the diagnosis has one recorded track, the only
sound of the page that is music: "First Snow" by HoliznaCC0, instrumental and in
the public domain (CC0 1.0; `web/public/music/first-snow.txt`). It loops while the
sheet's questions show, waits while a question is read aloud, and a button on the sheet
silences it for the visit (`web/src/exam-music.ts`, FIGMA.md D89). It is low in the file itself, about
-34 LUFS, 8 dB under Aule's recorded lines: a phone's Safari ignores the volume a
page sets on an `<audio>`. The page fetches the file whole and plays it from
memory, as the server answers no byte ranges.

## Browsers

Support starts at Safari and iOS/iPadOS 15, Chrome and Edge 100, and Firefox 115.
Vite sets the syntax target. Keep API and CSS fallbacks for features those
versions lack, including `requestSubmit`, modal dialogs, `:focus-visible`
and viewport units.

`test/browser-floor.test.ts` checks the built artifacts against the Safari
floor. Playwright runs Chromium, Firefox and desktop and mobile WebKit.
Install its browsers once with `pnpm --filter @aule/playground exec playwright install`.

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
| `AULE_FREE_ACCESS` | `1` bypasses plan and trial quotas when set on both platform and playground; the family's sessions a day, which the platform counts, still hold. Authentication, consent, safety gates and individual session deadlines remain enforced |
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
They work without JavaScript. In the open beta, families can sign up without
an invitation. The guides explain when the trial starts and how plans work.
Only the [platform](../platform/README.md#api) controls the optional waiting
list. With `AULE_FREE_ACCESS=1`, the guides instead describe temporary free
access. They write no price and no quota: those are data the team changes in
the console (the [platform's](../platform/README.md#api) tiers and family
limits), and the guides link to the store's pricing page, which reads them.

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
  session's state and ending it, reporting what the AI said in a session
  (below), the notices and the family's devices. Anything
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
  payments but no plans to buy and no Mercado Pago; a payment
  still pending says so without sending anyone to Mercado Pago. The plan's
  words for an ended trial and for the card's free days, and the refusals
  `trial_used`, `trial_over` and `card_needed`, say what happened without the
  web's price or «Pagos» (`steps.ts` `planLine` and `limitKey`). What the
  markup marks `data-web-only` is hidden:
  the footer's link to the landing. The family guides leave out what is
  between `<!-- web-payments -->` and `<!-- /web-payments -->`: the plan's price
  and how to pay on the web.
- **What the server refuses.** `api/billing/subscribe` and `api/billing/month`
  answer `403` with `in_app` to a request with the cookie, whatever the page
  shows. Reading the plan, cancelling a renewal, asking for a month's money
  back and activating a device's months work as on the web.

A plan bought on the web still works in the app: the stores allow using in an
app what was bought elsewhere.

## A photo from a phone

Taking the homework's photo with a phone: the server's side (`src/capture.ts`,
and its routes in `src/server.ts`), the page the phone opens, and the session's
screen, which asks for a code as «Cámara» opens the ways to take the photo,
draws it as a QR code (`web/src/qr.ts`), asks every two seconds for the photo,
and ends the code as the ways close or the photo comes (`web/src/homework-photo.ts`,
FIGMA.md D59). The photo then goes to the tutor as any photo the student
chooses, to be read into a sheet the student approves (contracts/homework).
Codes are offered only with a platform and `PLAYGROUND_PUBLIC_URL`, under
`<base path>/api`; every request is a POST from the page's own origin.

| Request | Who | What it does |
|---|---|---|
| `capture` | The sign-in cookie | Gives a code for one session, once the platform says the session is that guardian's and still running: `{url, expires_in}`, with the code as the fragment of `<public URL><base path>/foto`. The session's earlier code ends. |
| `capture/photo` | The code, as a bearer | The one thing a phone can do: send a JPEG. An empty 204, or an error's name. |
| `capture/take` | The cookie that asked for the code | The waiting photo, once (`image/jpeg`); 204 while none waits; 410 when the session has no code of that sign-in's, and the screen asks for another. The platform is asked again before a photo is handed over. |
| `capture/revoke` | The cookie that asked for the code | Ends the code and the photo waiting with it. |

- **A code** is 128 random bits and lasts five minutes, or what is left of the
  session if that is less. The server keeps its SHA-256 and a hash of the
  guardian's token, never either one. It takes three photos, one waiting at a
  time. A session has six codes and ten photos. A replacement, a revocation,
  ending the session from the page or restarting the server ends the code.
- **An upload** requires an active session. Before reading the body and again
  before keeping a valid photo, the server uses its own credential to check
  the session recorded with the code. The phone cannot choose a session. An
  ended or missing session or withdrawn voice consent invalidates the code
  with the usual 401. A failed connection returns `busy` (503) for a retry.
  There is no push notification of an external stop. A photo already waiting
  is discarded when the server learns of the stop or when the code expires.
  Only the original sign-in can collect it, after a fresh check with the
  guardian's own token.
- **A photo** is a whole JPEG of a megabyte at most, with no side over 1024
  pixels, read from its segments without decoding. One with an APP1 segment
  (Exif or XMP: the place, the time and the phone) is refused. It is kept in
  this process's memory, never on disk or in a log, until it is collected or
  its code ends; at most 64 wait at once.
- **Whoever holds a code** learns nothing with it: no route reads with it, and
  no answer to it carries anything of the session or the student. A code that
  never was, an expired one and a spent one get the same 401, and ten wrong
  codes in a minute lock the phone's route for everyone until the minute
  passes, on a count apart from the access code's.
- **The phone's page**, `<base path>/foto` (`web/src/pages/PhonePhoto.tsx` and
  `web/src/phone-photo-page.ts`): Aule's logo, «Toma la foto de tu tarea», a
  button that opens the phone's camera, the photo, «Enviar» and «Tomar otra».
  It reads the code from the address's fragment and sends it only as the
  bearer of `capture/photo`, with no cookie and no referrer. It first draws the
  photo again on a canvas, the right way up and no longer than 1024 pixels on
  a side, and sends that as a JPEG within the megabyte, with any APP1 the
  browser's own encoder wrote taken out: only the pixels leave the phone. A
  204 says «Listo. Mira la pantalla.»; the 401, that the code expired and to
  scan the new one; anything else offers «Intentar otra vez». The page is the
  same for everyone: a GET or a HEAD gets it whole, nothing of the request is
  read and no cookie is set, and it is never kept or indexed. Its policy
  allows its own files, its one request and the camera's file (`blob:`), and
  nothing else. `test/browser/phone-photo.spec.ts` takes a photo with it on an
  iPhone and in Chromium.
- **The QR code** a screen shows is drawn by `web/src/qr.ts`, with no
  dependency: `qrModules(text)` gives the modules and `qrPath(text)` one SVG
  path to set on a `<path>` the screen creates. Byte mode, level M, versions 1
  to 10 (up to 213 bytes; a code's address takes version 5), and the mask the
  standard's penalty chooses. `test/qr.test.ts` holds it to two reference
  encoders' symbols.

## Reporting what the AI said

Google Play's AI-Generated Content policy asks that offensive AI output can be
reported without leaving the app, and Apple's App Review Guidelines (1.2) ask
for a way to report. «Reportar» stands under each line of Aule's in a family's
session and under each summary on «Ver resúmenes»; it opens two reasons,
offensive or not right for a child, or wrong, and a reason sends the report.
The platform keeps it and mails Aule's team, never the family
([its side](../platform/README.md#reports-of-what-the-ai-said)). FIGMA.md D57
has the control and its words.

- **The page** (`web/src/ai-report.ts`) sends `api/ai-report` which session,
  whether it is an `answer` or the `summary`, why (`offensive` or `wrong`) and,
  for an answer, how many seconds ago it showed it: never the words, and
  nothing is kept in the browser. In a session the control is an item of its
  own in the conversation, so a line of Aule's stays its words alone; Space
  still holds the bar to talk there. The reasons take no press for 0.6 s
  after they open (`SETTLE_MS`), so the second tap of a double tap on
  «Reportar» reports nothing. A summary names its session
  (`session_id` in `api/student/known`) so that it can be reported. An
  access-code session has no «Reportar».
- **The server** (`src/ai-report.ts`, and `api/ai-report` in `src/server.ts`)
  takes a JSON POST from a signed-in guardian and the page's own origin, as a
  photo's code is asked for, and sends on only those fixed fields, with the
  guardian's own token: the platform says whether the session is that
  family's. `201` with `{reported: true}`; `401` `not_signed_in`, `403`
  `wrong_origin`, `400` `bad_request`, `404` `not_reported` (not the family's
  session, or no summary yet) and `429` `too_many_reports` (a session takes 20).
  Nothing of a report is logged.
- **The family app** can report through its pass-through, `POST
  sessions/{id}/reports` (`src/passthrough.ts`); its own «Reportar» is built
  in its repository, not here.

`test/ai-report.test.ts` covers the server, `test/ai-report-page.test.ts` the
control, and `test/browser/ai-report.spec.ts` both screens in the browsers.

## Boundaries

- The platform owns accounts, consent, transcripts, retention and learning records. The browser server has no database; its cookies carry sign-in, source attribution and encrypted recovery state.
- A photo sent from a phone waits in the server's memory for its screen, five minutes at most (see «A photo from a phone»).
- The child's microphone check and tutoring page do not record audio or camera frames. Live media and typed turns still reach the tutor and its configured providers. The platform processes turns for review under its retention rules.
- Without a platform, only access-code operator tests are available. Ten wrong access codes in a minute lock that code endpoint until the minute passes.
- The page does not simulate the device (FIGMA.md D69), and nothing in a browser validates physical firmware, a hardware microphone switch or an IoT network connection.

## Develop

Node 24 runs `src/` directly. Vite builds Preact, TypeScript and CSS Modules
from `web/` into the server's generated `public/`, including prerendered
pages and documentation. The session connects through the official LiveKit
client in `web/src/session-client.ts`.

```sh
bash scripts/prepare-test-content.sh --guides
pnpm install --frozen-lockfile
pnpm --filter @aule/playground typecheck
pnpm --filter @aule/playground test
pnpm --filter @aule/playground test:browser
pnpm --filter @aule/playground build
cd apps/playground
node --env-file=../../.env src/server.ts
```

**How the tests are written.** Check behaviour directly or use
[`test/support/page-code.ts`](test/support/page-code.ts) for older scripts
without exports. Source assertions are reserved for privacy, safety or legal
rules that cannot be checked at runtime, and documented with
`// Source check kept:`. Markup and styles can be checked as data.

## Testing as on the device

No session shows the device's screen (FIGMA.md D69); the board gallery draws
every drawing in its four greys (`evals/board/README.md`).
For manual turns, hold the talk button or Space. The browser starts, ends or
cancels the turn through the tutor, and the microphone switch takes priority.
Typed messages and tapped choices pass through the same safety gates.
`web/src/link-stats.ts` reports aggregate connection quality every ten seconds
and at session end, without speech content or device identifiers.

### Reload recovery and session endings

After reload, the same signed-in student can rejoin a living tutor within its
120-second departure window. Resume keeps the room, identity, session and
original clock. An active tab must leave first. Starting a new session closes
the previous one. Operator access-code sessions use a separate path.

The encrypted, HttpOnly, Secure, SameSite=Strict cookie holds room routing, the
student identifier, a hashed owner and the deadline. The server rechecks family
permission, consent, remaining time and the live tutor. A stale ticket cannot
override revocation or closure. Rotating LiveKit credentials or changing the
base path invalidates existing tickets. Deploy between sessions.

During reconnect, the client mutes the microphone and invalidates the pending
turn. On return it cancels partial input before accepting a fresh press.
Resume and end requests use `PLAYGROUND_PUBLIC_URL` for the origin check.
`LIVEKIT_URL` is the server's room-service address and
`AULE_LIVEKIT_PUBLIC_URL` is the browser's. Lifecycle responses use
`no-store` and ending messages use fixed, translated wording.

### Email unsubscribe

`/unsubscribe?token=…` under the configured base path is public and needs no
account cookie. GET/HEAD only show confirmation. POST forwards the signed,
notice-only capability to the platform; it never forwards cookies or the
operator credential. The page is Spanish/English, works without JavaScript,
and never caches or includes third-party assets. Deploy this route before the
platform/worker release that puts it in notice emails.

With `&for=classes` the page speaks of class reminders alone. What a link turns
off is in the token's signature, which only the platform can check.

### Class days

A student's `class_plan` comes with their profile, so the home asks for nothing
more. `POST /api/student/days` saves the days, the hour and the browser's offset
from UTC, or removes them with no days; `reminders` changes the guardian's
`class_reminders`. `POST /api/student/days/sign` records that the student signed.
Where the account carries a `web_push_key`, the days have a switch for this
browser: `web/src/class-notices.ts` subscribes it, `POST /api/account/browser`
gives the platform its address or takes it back, and `web/public/push.js`, the
page's service worker, says that a class is near. Signing out turns it off.
Safari on an iPhone or an iPad has it only for a page added to the home screen.
The drawing of the signature is in no request: it stays in this browser's
`localStorage` (`aule.signatures`), and `web/src/signature.ts` says when it goes.

The family's week (`?page=schedule`) is drawn from the same profiles, and its link in
the sidebar shows while the platform sends `class_plan`.
