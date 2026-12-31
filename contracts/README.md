# Contracts

The events Aule's components send each other, as JSON Schema. This folder is the single source of truth: the Rust platform and the Python agent both validate against these files, so a change here that one side does not follow fails its tests.

```text
envelope.schema.json   the envelope every event uses (CloudEvents 1.0, structured JSON)
events/                one schema per event type and version, for the envelope's `data`
examples/              one valid example per event type, used by the tests of both sides
visuals/               what the tutor shows on a screen: one schema, an example per kind and per variant (<kind>.<variant>.json)
content/               what a content package brings for the screens (the board's maps), with an invented example
choices/               answers the student can tap under the tutor's question, with examples
right-answer/          the tutor telling a screen that an answer was checked and found right
not-yet/               the tutor telling a screen that an answer was checked and is not right yet
notice/                a standing notice the tutor says in a first meeting, for a screen to show apart from the conversation
speech/                regional Deepgram recognition locales and the countries that suggest them,
                       and the speech recognition providers a session can be heard through
device/                the device routes: check-in, activation and a signed session, with examples
session/               where a session is operated from, web or device, and what each of them can do
math-answers/          how a student's number answer should be judged, run against every checker
```

The [Deepgram regions file](speech/deepgram-regions.json) maps each supported
regional recognition locale to its uppercase ISO 3166-1 alpha-2 country codes.
List each country once. The playground Worker uses this mapping for session
launches. A session uses the suggested locale only when its base language
matches the student's session language.

The [hearings file](speech/hearings.json) names the speech recognition
providers. `providers` are the ones the agent can be set to hear through
(`AULE_STT`), written as the agent names the one a session used when it reports
the session's numbers (`stt`). `family_choices` are those of them Aule's team
can choose for one family in its console. The platform keeps a family's choice
and puts it in the dispatch of each session of that family's children, as
`hearing`; a dispatch without one means the agent's own setting. The agent takes
a `hearing` only from `family_choices`, and only when it has that provider's
key: anything else is heard through its own setting. A child's voice goes to
the provider that hears the session, so a provider is added to `family_choices`
only once it may be sent one.

## Rules

- **Names:** `<thing>.<what_happened>.v<N>`, past tense: `session.ended.v1`.
- **Versions:** adding an optional field keeps the version. Removing or renaming a field, changing a type or making a field required needs a new version (`v2`) next to the old one, until no consumer reads the old one.
- **No unknown fields:** every event schema sets `additionalProperties: false`.
- **Privacy:** events never carry a child's words, audio, transcripts or model scores. They carry IDs, timestamps, counts and fixed categories. If a consumer needs more, it asks the platform through an authenticated API.
- **Every event type has an example** in `examples/`, as a full envelope.

## Check

```bash
pnpm install
pnpm test                               # Node: schemas compile, examples validate
cd apps/agent && uv run pytest          # Python: same examples, plus the agent's event builder
```


## Visuals

### Progressive board pilot

Compatible Playground sessions use the progressive board by default. Set
`AULE_PROGRESSIVE_BOARD=0` on the voice worker to use static drawings. It uses the existing `show` tool, session audio and monochrome SVG
renderer. The step-by-step interaction is inspired by
[Whiteboard AI Tutor](https://github.com/molly554/whiteboard-ai-tutor).

The linked learner's screen handles the LiveKit RPC `aule.board.v1`. A read
returns its revision, visible rows or rectangle, the tutor's mark and the
learner's selected part. Every change must match that revision. A tap, a new
press to speak, a new drawing, hiding the screen or a reconnect invalidates
outstanding changes. The tutor sends a whole drawing (`replace`) again, five times
at most, when only the revision moved, since it does not build on what was up. It does
the same with bars asked for whole, which go up as a step (`scene`), while the drawing
under them has not changed. A step the tutor wrote itself is not sent again: it gives
way to the part the student pointed at. A bar added by a step has its fraction written
only with `labelled: true`, which the tutor sends unless the fraction is what it asks.
`clear` takes the live drawing off the board and keeps it among the steps; it is sent
again as a whole drawing is. While the student goes back over a step, changes are refused
until they take a turn on it: the tutor's answer then returns the board to the live
drawing. `reviewing` in every response says that such a step is in front of them. An
interrupted turn keeps the drawing on the screen. Each new learner turn reads the screen
again.

A whole drawing the screen could not take, being hidden, reconnecting or on an earlier
step, is owed: the tutor reads the screen every two seconds for a minute, and at the next
turns, until it goes up or a newer drawing does. What an earlier turn left waits while
`reviewing` is true. A drawing whose turn the student interrupted is not owed. An exercise
posed with no drawing of its own takes off the board one that is another exercise's
(`board.gives_way`), and that is owed in the same way. A step the tutor wrote on what was
up never is. All board state lives in the room and tab for the session's lifetime.

When the student taps «Actualizar pizarra», the screen asks the tutor with the RPC
`board_refresh` ([refresh](board/refresh.v1.schema.json)), sending the revision its
drawing went up with. The tutor sends its last drawing again if the screen has another
one, which settles one that was owed, puts up what it is asking if the drawing is about
something else, or answers that the board is right. A tap is no turn of the student's. A
tutor from before this call does not know the method, and the screen then only draws
again what it has.

The board lives in the page: loaded again in the middle of a session, it comes back to the
same tutor with none. `empty` in every response says that the page has no drawing. When the
student's page comes back to the room, the tutor reads it every two seconds for a minute at
most, until it answers, and sends its last drawing again if it is empty. A page that kept
its board, as after a cut in the connection, is sent nothing, nor is one that does not say
`empty`. A reply being made then draws first, and what was to leave the board, or was for
an exam question already left behind, is not put back. In a session the engine runs, the
page puts up the platform's step by itself.

[Steps](board/step.v1.schema.json) and [acknowledged views](board/view.v1.schema.json)
bound the data on this path. A bar can have up to twelve cells and a board
holds up to four bars. Rectangles use whole centimetres. The
[sample lessons](board/lesson.v1.example.json) compare one half to two quarters
and work through an eight-by-three rectangle. The existing visual stream
serves screens with an older client.

To check in Safari, start a voice session with the pilot enabled. Ask for a
single bar showing one half, answer the tutor, then ask to add two quarters.
Tap the third cell of the second bar and ask why it is unshaded. Ask for the
rectangle, tap its right side and ask about its length. Hold the talk button
while another change is pending and check that the last drawing stays visible.
The agent and Playground regression tests exercise the same fixtures,
including an interruption before moderation finishes and a stale delivery
after a new press.

Screens advertise diagram support in the board RPC acknowledgement. A `draw` step
can add or revise up to eight named objects in one change. Each object's points
use percentages from the top-left corner of the drawing area. For example, a
tutor can draw an axis, add its label and trace a curve, then mark or erase an
object by its stable ID. The item schema covers text, lines, arrows, rectangles,
ellipses and polylines. Confirmation includes the current objects and selected
part. A public visual on the legacy stream retains its existing schema.

Screens that acknowledge `perimeter` can receive `compare_rectangles` with the
original width, height and unit from the exercise. Both designs use the same
drawing scale. Changing the second width sets its height to the original sum
of the sides minus that width. The tutor receives the original and current
dimensions when the student asks a follow-up.

### Other visuals

`visuals/visual.v1.schema.json` describes what the tutor can put on the student's screen: the statement of an exercise, fraction bars, a number line, an array of dots, a table, a bar chart or a rectangle with its sides. It is a description, not a picture. The agent's `show` tool takes exactly this shape, checks it and sends it to the room on the text-stream topic `aule.visual`; each screen draws it itself, in black on white, so it costs nothing to render and works on e-ink. A bar or a circle has its fraction written next to it unless the fraction says `labelled: false`, for when the fraction is what the student has to find. A new kind needs its example here, a drawing in every screen that shows visuals, and a line in the tool's description.

A `bar_chart` compares two groups with `series`, their two names: each bar then has two `values`, one for each in that order, in place of `value`, and there are at most five. A bar is named by what both groups have, such as a day or a month, never by one of them: a JSON Schema cannot compare the two, so the agent's code refuses it (`visuals.problems`). The two stand side by side, each in its own colour over every name, with a legend over them. The agent tells the model those colours once the chart is up.

The page tells bars apart by colour (`bar_chart`, a `plot` of bars, `bar_model`), and `visuals/bar-colours.json` says which one each has: by place, except that a bar or a group named after one of the page's colours has it («Equipo Azul» is blue) and no other bar does. The page and the agent each work it out, and the tests of both hold them to that table, so the tutor names the colour that is seen. A new word for a colour goes in the table and in the page's list.

A `map` marks places by name on a map of Peru, South America or the world. The maps, the places' positions and the reviewed routes are content: `content/maps.v1.schema.json` describes the package's `maps/maps.json`, and `content/examples/` has an invented one for the tests. The agent refuses a place that is not there and a route nobody reviewed. When the package has `divisions`, the map of Peru also takes `divided` (its departments), `area` (one department with its provinces) and `divisions` (those to shade and number). When it has `physical`, it takes `relief` (altitudes in shades, with the rivers) and `rivers` (those to number).

A `coordinate_plane` is a grid with axes (`plane`, named as Khan Academy's Perseus graph names them; the first quadrant from 0 to 10 when left out) and fixed `figures`. A function's `equation` is read by a grammar of its own on each side, never run as code; `visuals/equation-cases.json` holds the equations both the page and the agent must read alike, and the ones both refuse. With `respond`, the student draws one of Perseus's graphs on it (contracts/board/answers/coordinate_plane.*.json).

Screens advertise `methodVisuals: true` through the board RPC to receive `bar_model`,
`column_operation` and `long_division`. The examples for these kinds use synthetic
numbers. A model joins two to four parts or compares two lengths from a common
start. Its labels describe what the learner sees, including an unknown marked
with `?`. The two operations start with the answer hidden. Set `worked` to the
number of completed operand columns or quotient digits to show that much work.
The screen derives carries, borrows and intermediate subtractions from the operands.

## Choices

An `exercise` visual can carry one question in `lines` and two to four single-answer labels in `options`. A Playground that supports buttons advertises `exerciseOptions: true` in the board acknowledgement. Tapping a label sends its text as one learner turn through the same input path as the chat. On an older screen, the agent includes the labels in the exercise lines so the learner can still read and answer them.

`choices/choices.v1.schema.json` describes the answers a student can tap under the question the tutor has just asked: one to four short options, `multiple` when several may be marked and sent together, and `skip` when one of them is the way past the question and not an answer to it: its place in `options`, counted from 0. A screen may draw that one apart from the answers; tapping it sends its words like any other. A sender puts `skip` in only once every screen and agent in use knows it: one that does not refuses the whole message, since unknown fields are refused. The session engine offers its own (its questions with known answers, and an exercise's options); the tutor's model offers them with its `offer_choices` tool, which takes two to four, and they pass the gate on what the tutor says before any screen gets them. The agent sends them to the room on the text-stream topic `aule.choices` once the question has been said, and the screen draws them under that line. A tapped option is the student's turn: the screen sends its words as a typed message, so it passes the input gates like anything typed; several marked go as one turn, joined by commas («1/2, 2/4»).

## Answers on the board

A visual may carry `respond`, what the student can do on the drawing to
answer it, and `answer`, the right response, shaped as the student's answer.
Today these are a point on a number line (`{"mode": "point"}`, with
`snapDivisions` equal places between two ticks, 2 by default, as Khan
Academy's Perseus number line snaps it) and the options of an exercise, one
(`{"mode": "choice"}`) or all that apply (`"choices"`), with `rationales`
for why each is right or not. The tutor keeps `answer` and `rationales`:
they never reach a screen. A screen that takes answers says which families
in the board acknowledgement (`answers`); the tutor draws any other to be
answered by voice.

`board/answer.v1.schema.json` is what the student has answered: the board
revision the drawing went up with, its `kind`, the `mode` and a `state`, one
variant per kind and mode, and `submitted` once «Listo» sent it. The board
view carries it, so the tutor reads it at every turn, and the screen sends it
with the RPC `board_answer`. The tutor answers with whether it took it and
whether the drawing still takes another; once the answer is right, the reply
may bring the rationales. `board/answers/` has, for each variant, a drawing
and responses to it.
A new family adds its `respond` mode and `answer` field to the visual,
its `state` to `$defs` with one line in `oneOf`, and an example; the envelope
stays as it is.

## Right answers

`right-answer/right-answer.v1.schema.json` is what the tutor sends a screen when the answer the student has just given was checked in code and found right: an `id`, unique to that answer within the session, and nothing else. The agent sends it to the room on the text-stream topic `aule.right_answer`, after the input gates and before it says so in words, so a screen can mark the moment first (the Playground plays a short sound) and the voice follows. A screen takes it only from the tutor, and does nothing with an `id` it already has.

Code decides it, never a model's words:

- in a session the tutor runs, the platform's checker returned `correct` (for a probe, a question to find the level, the message says `"light": true` and the Playground plays a softer sound), or the student's own arithmetic was verified whole and right for what was just asked or written, or the homework verifier agreed with the result they proposed;
- in a session the engine runs, the engine's own check found the answer right in a stage that tells the student so (`"right": true` in the platform's reply to the agent).

There is no right-answer message for a wrong answer (that is [not yet](#not-yet)'s), a hint, an answer nothing could check, or the engine's own questions to find the level (its screening, its simulated exam): those say nothing of right or wrong, and neither does the screen. The message carries nothing of what was said.

## Not yet

`not-yet/not-yet.v1.schema.json` is what the tutor sends a screen when the answer the student has just given was checked in code and is not right yet: an `id`, unique to that answer within the session, and nothing else, as a right answer's. The agent sends it on the text-stream topic `aule.not_yet`, after the input gates and before it says so in words, so a screen can mark the moment first (the Playground plays a soft sound, smaller than a right answer's) and the voice follows. A screen takes it only from the tutor, and does nothing with an `id` it already has.

Code decides it, never a model's words, and only where a right answer would have been told:

- in a session the tutor runs, the platform's checker returned `incorrect` for an exercise that is no question to find the level (`probe` is `false`);
- the board's check found wrong an answer the student sent from the board. One still being placed, read with whatever the student says next, is never marked: they may be saying they do not know.

Nothing is sent for "I don't know", a hint, a skip, the right amount in another form, an answer that could not be read or checked, a question to find the level, or anything in a first meeting: rapport, T1 and the screening never say right or wrong. Nor for a slip the agent finds in the student's own arithmetic, or a result the homework verifier disagrees with: those are numbers picked out of free talk, where a misheard one would mark a right answer wrong, and a wrong mark costs a child more than a missing one. In a session the engine runs, the engine tells right answers only, so no not-yet comes there yet. At most one comes for a turn of the student, and none after a right one.

## Notices

`notice/notice.v1.schema.json` is what the tutor sends a screen before it says a standing notice of a first meeting: who Aule is (an artificial intelligence), what is kept and that the family gets a summary, and what the student may say at any time. Its `text` is the line, word for word. The session engine marks those lines (`"notice": true` on a line of the platform's reply to the agent); no model does, and nothing else is a notice: the greeting, the line about memory and every question are conversation.

The agent sends it to the room on the text-stream topic `aule.notice` just before it says the line, and says the line as it says any other: the notice is always spoken. A screen with a conversation shows it apart from the conversation and writes it once: the Playground keeps it behind the info button of Aule's card, in place of the card's own introduction, and keeps the spoken line's words out of the conversation's list. A screen takes it only from the tutor. A screen that does not know the topic, or a message that did not arrive, changes nothing: the line is in the conversation, as before. The words are the engine's, as answers to tap are, and never the student's.

## Photos

`photo/photo.v1.schema.json` is how a student shows the tutor a photo they already have, when the session runs in a browser (a picture of the homework on the phone, a screenshot), or the picture their camera shows as they press «Listo». The screen decodes the picture itself, makes it no larger than 1024 pixels a side, and sends its RGBA pixels to the tutor as a LiveKit byte stream on the topic `aule.photo`, with `width` and `height` as the stream's attributes. It then calls the tutor's RPC `show_photo` with the stream's id. The tutor looks at the photo exactly as at a frame of the camera after «Mostrar mi tarea», answers `ok`, or `no_photo` when it has no such stream, and keeps nothing: one photo at a time, in memory. A tutor that takes photos says so with the participant attribute `aule.photos` set to `stream`; a screen offers the button only then. One that looks at no picture, of the camera either, sets it to `none` (a first meeting, an experiment), and a screen offers neither.

## Homework

A photo of the homework, read into text a screen can show next to it, for the student to accept before the tutor works on it. Three schemas in `homework/`, with examples whose first word names their schema. The tutor answers them in a session it runs (`apps/agent`, `homework_states`); the Playground asks when the tutor offers this reading.

`homework/sheet.v1.schema.json` is the homework as read: one to twelve exercises in reading order, each with the `label` the page numbers it with, its `text` on one line and how it was `read`. It is data, not markup: no field carries HTML, and a screen writes every string as text with its own components. Math is written as in the `exercise` visual, so a tight `3/4` is a fraction a screen may stack. An exercise that could not be read is `illegible` and has no text at all: it is asked about, never filled in; `unsure` says some of it may be wrong. `expression` is the computation an exercise asks for, as the tutor's `pose_exercise` takes one. Code writes it, never a model, and only when its own arithmetic read the text as a computation, so an item that has one can be checked in code. `photo` says where the picture came from and its size, never an address: a photo is not stored. A sheet holds at most twelve exercises and, as the tutor writes one, 3,000 characters of text, so that an approved sheet fits one turn of the conversation; `more` says the page has exercises beyond that, to be read from another photo.

`homework/request.v1.schema.json` is what a screen asks, as the payload of the LiveKit RPC `homework`: `read` a photo it has just sent as `photo/photo.v1.schema.json` describes, naming its byte stream; `approve` or `retake` the reading with a given `revision`; or `sync`, for a screen that was reloaded. A request never carries words of the homework: to approve is to name a reading, and the tutor works from the sheet it holds.

`homework/state.v1.schema.json` is the tutor's answer, and what it sends on the text-stream topic `aule.homework` when a reading takes longer than an answer may: `reading`, then `proposed` with the sheet, then `approved` or `discarded`; `failed` with a fixed `reason` and nothing of what the photo showed; `none` when there is nothing to tell. A `revision` counts the readings of a session, and a request that names another than the current one changes nothing. A photo passes the gate on what a student shows before it is read, and a sheet's words pass the gates before any screen gets them: a failure of either is `declined` or `unavailable`, never a sheet. A tutor that reads homework says so with the participant attribute `aule.homework` set to `1`.

What the tutor sends on the topic goes to the participant that asked and to nobody else: `proposed` or `failed` once a reading is over, and `discarded` when a sheet waited three minutes for an answer. Everything else is the answer to a request. A screen that missed one asks `sync`. The tutor holds a photo in memory, with the faces in it covered, until its sheet is accepted, another photo is taken or the sheet is dropped; a payload that is not a request is refused as an RPC error and changes nothing.

## Where a session runs

The [surfaces file](session/surfaces.json) names where a session is operated
from, its `surface`, and what each surface can do. `web` is a web page: the
family's page in a browser, on a phone's home screen or in the browser the
family's app opens. `device` is an Aule device, signed in with its own key.

The platform sets a session's surface once, from the route that opens it:
`POST /v1/sessions` opens a `web` session, whoever calls it and whatever its
body says, and a device's signed `POST /ota/session` a `device` one, the only
route that links a device to its session. No control on a page changes it. It
says what the session was opened for, not who is in its room: the device
bridge joins a device to the room of any open session whose token it is given
(`GET /ota/session/check`), an operator's `web` session in its end-to-end check
included. The platform puts the surface in the session's dispatch as
`surface`; a dispatch without one, such as a standalone playground room's, is
`web`.

What a session does follows from what its surface can do, never from its name:
only the platform turns a surface into its capabilities, as this file lists
them, and the agent and the pages act on a capability they are given, never on
whether the surface is `device`. Logs and counts may group sessions by surface.
A capability is listed once something reads it, with a value for every
surface:

- `camera`: the student can show the tutor something with a camera, such as
  their homework. A device has none, so on one the platform allows no photo of
  the homework (`homework` in `GET /v1/agent/session`), whatever the agent
  says it can do.

- `teacher_handoff`: a web learner can accept or decline a [human teacher's
  invitation](session/teacher-handoff.md). The teacher needs a separate console
  sign-in and explicit permission. The default is off.

Others come with their first reader, such as what a surface can display
(nothing, a screen or e-ink), turns taken with a button, or typing; a device's
may then depend on its model as well.

The same fact has older names, where it was read before this file: `via`, `web`
or `device`, in the team's console and its Staff API, and `on_device` in the
family app's list of a child's sessions. And "surface" means other things in
the Playground: the design surface of each of its screens, `paper` or `ink`
(`steps.ts`, `<html data-surface>`), a local name for the board in `app.ts`,
and the colour token `--surface`, which the console has too.

## Device routes

How an Aule device signs in and gets a session, as the platform serves it
(`apps/platform/src/devices.rs`) and the firmware (`aule-fw`, branch `aule`,
`main/ota.cc`) reads it. Each schema's description has the statuses.

| Route | Body | Answer |
|---|---|---|
| `POST /ota/` (check-in) | the firmware's system information; the platform reads only `application.version` | [check-in.response.v1](device/check-in.response.v1.schema.json) |
| `POST /ota/activate` | [activate.request.v1](device/activate.request.v1.schema.json) | 200 linked, 202 waiting for a guardian, 403 refused |
| `POST /ota/session` | [session.request.v1](device/session.request.v1.schema.json) | 201 [session.response.v1](device/session.response.v1.schema.json) |

The device is known by its `Serial-Number` header (check-in) or `serial_number`
(the other two), and trusted only for what it signs with the 32-byte key burned
into it. Two messages are signed, each with HMAC-SHA256 under that key, sent as
64 hex characters:

- activation: the `challenge` string from check-in, as it came;
- a session: `session:<serial_number>:<timestamp>`, the timestamp in Unix seconds
  and in decimal, within 120 s of the server's clock and greater than the last one
  the device used.

The examples are signed with the test key `000102…1f` (the bytes 0 to 31), so a
firmware's signing code can be checked against them.

The flow: check-in sets the device's clock (`timezone_offset` is always 0, or
every signature would be hours off) and, while the device is not linked, gives it
a code to show and a challenge to sign. Once a guardian has typed the code and
the device has signed, check-in instead names the WebSocket `url` of the device
bridge (when the deployment sets `AULE_DEVICE_WEBSOCKET_URL`) and clears any
saved `token`. To talk, the device asks `/ota/session` for a session and opens
that WebSocket with the session's `token` as `Authorization: Bearer <token>`,
held in memory only.

### First meeting conversation

In a first meeting the voice worker sends every answer with
`"rapport_followup":true`, as in
`{"said":"I drew a little dragon with paper wings.","rapport_followup":true}`
to `POST /v1/agent/session/said`. When the student told a story in the
rapport, the engine may grant one question about it:

```json
{"lines":[{"say":"Dragons with wings!","show":null,"reword":false,"echoes":false},
  {"say":"Tell me more?","show":null,"reword":true,"echoes":false}],
 "converse":"rapport_followup","closed":false}
```

The worker says the lines before the last, then the model's one question. The
last line, marked `reword`, is the program's own question: it is said only
when the model's is late or unusable. No other meeting reply has a `reword`
line, and an aside (`rapport`, `t1`) has no lines. The answer to the question
fills what it can, and the engine then asks the question it held.

No question is granted about what the family asked to be careful with
(`family_care`, as the family told it), nor a sentence of the model's about it
(`rapport_bridge`, below): the answer is thanked for, with nothing said back of
it in the rapport and no pet's name kept, and the meeting goes on. The
program's own questions about it are left out of the rapport.

The worker also sends `"rapport_bridge":true`. When an answer in the rapport or
the T1 has details of its own, the engine may let the model acknowledge it:

```json
{"lines":[{"say":"Swimming!","show":null,"reword":true,"echoes":false},
  {"say":"What else do you like?","show":null,"reword":false,"echoes":false}],
 "converse":"rapport_bridge","closed":false}
```

The worker says one sentence of the model's in place of the line marked `reword`,
or that line as written when the sentence is late or unusable, then the rest.
The model is given what the answer tells, never what it asks.
The engine grants a follow-up or a bridge in a turn, never both. Without
the flag, nothing is granted and the engine's lines are said as before.

When its gates cannot clear what the student said a second time in a row, the
worker leaves the question for them: `{"said":"paso","unheard":true}`. The
engine goes on to its next question and counts no skip of the student's.

When the student spoke before the pending question began to be heard (they
pressed to talk over the acknowledgement), the worker adds `"early":true`.
Unless they ask to stop, are uneasy or need care, the engine reads no answer
in their words and counts nothing: it answers with the pending question and
`"again":true`, and the worker says again what it had left unsaid in place of
those lines.
