# Live board evaluation

Run a fixed queue of Spanish student turns against a deployed tutor. Each case gets a fresh operator room, a browser context, and the deployed session UI. The runner simulates the signed-in account and enrollment API responses and uses typed input with the microphone muted. The model, room transport and board rendering are live. This exercises neither family authentication nor voice recognition.

From this directory, on a trusted worker with Node 24:

```sh
pnpm install --frozen-lockfile
node --test cases.test.ts
node run.ts
pnpm exec playwright-core install chromium
node check-browser.ts
node run.ts --live
```

The dry run prints the queue without creating rooms. Live mode requires:

- `AULE_EVAL_PLAYGROUND_URL` — deployed session entry URL including the trailing slash.
- `AULE_PLATFORM_URL` and `AULE_ADMIN_TOKEN` — configured in the trusted worker's secret store for the matching environment. Alternatively, set `AULE_EVAL_SESSION_BROKER` to an executable that runs the included broker in that environment. The executable accepts `create` (returns platform session JSON on stdout) and `end <session-id>`. Keep platform credentials on the broker side.
- Optionally set `AULE_EVAL_BROWSER` to a Chromium executable and `AULE_EVAL_REPORT` to a writable JSON report path. Use a distinct path per invocation.

Cases run sequentially without human input. Each turn has a 35-second observation window after submission. It passes when a tutor transcript entry follows the prompt and the expected code appears as visible SVG text. The repair case checks first-character positions on two lines, first aligned and then indented. It measures visible indentation, not the exact number of spaces in a source file. Passing does not grade the explanation or demonstrate learning. Inspect the case, turn and individual booleans before attributing a failure to the model. A failed connection is recorded as an error. Each room is ended after its case and a cleanup failure stops the queue. As with any client-side cleanup, terminating the worker abruptly can interrupt it.

Reports contain case IDs, timing, checks and room closure status. They omit model transcripts, images, tokens and student data. A failed assertion or an infrastructure error exits nonzero. The CLI makes no automatic retries. A scheduler can invoke the same command on a trusted worker and archive its report even on failure. Run after staging deploys first, setting a job timeout and a concurrency limit of one. Live tests consume tutor and room capacity.

Add manually authored prompts and visible outcomes in `cases.ts`. Use aggregate product signals and operator-reproduced bugs to prioritize cases. Keep real learner transcripts out of fixtures. For broader assessment of tutoring behavior see the existing [pedagogy evaluations](../../../agent/evals/pedagogy/README.md).

For a comparable usage baseline, run the following read-only aggregate in the platform database before starting the operator batch. These counters describe recorded activity, not the correctness of the board or the reason a student stopped.

```sql
SELECT count(*) AS started_child_sessions,
       count(*) FILTER (WHERE child_turns > 0) AS with_student_turn,
       count(*) FILTER (WHERE tutor_turns > 0) AS with_tutor_turn
FROM sessions
WHERE audience = 'child'
  AND started_at >= now() - interval '7 days';
```

Select the fourth-grade Personal Social suite with `node run.ts --personal-social` (add `--live` to run). It opens two synthetic rooms for five turns about sharing a ball and repairing a classroom vote. The first turn of each case checks the requested board labels. In the ball case the browser taps one answer on the board and waits for the tutor's reply to that selection. A missing button fails the turn. The final turn checks a narrow Spanish language signal for shared opportunity or a concrete repair. A null check means it was not requested on that turn. Synonyms can miss and mere mentions can match. Interpret this signal separately from pedagogical quality. Only booleans are written to the report.

For Spanish MGSM, point `AULE_EVAL_MGSM_TSV` at the pinned TSV described in
the [text evaluation](../../../agent/evals/pedagogy/README.md#spanish-mgsm-answer-checking)
and run `node run.ts --mgsm`, adding `--live` to create rooms. The 20 cases
use source rows 1, 13, …, 229. Row 145 is paraphrased to fit the input limit.
Each tests three turns: topic and specified numeric data in visible board
text, a topic-linked question or action after a wrong answer, and a reply
starting with “Correcto” after the reference answer. These are narrow signals.
A valid paraphrase, quantities written in words or a different verdict format
can miss. Each check remains visible in the report. Set `AULE_EVAL_CASE` to
one case ID to reproduce it. Cite Shi et al., MGSM (CC BY 4.0) when reusing.

For a meaning-based final check, set `AULE_EVAL_MGSM_JUDGE` to a trusted
executable wrapping `mgsm.py --live --judge-browser --ledger PATH` in the
agent environment. Calibrate first with the text evaluation and use its same
ledger. The runner sends only the synthetic question, proposed result and reply
over stdin, and expects one of `correcto`, `incorrecto`, `unclear`. The
report retains the label and the separate prefix signal. An unavailable judge
is an error. Raw replies are never written to the browser report.

## The session's layout, offline

`session-layout.ts` opens the page's own files in a browser with no server
and no tutor: a stand-in room (`stand-in-room.ts`) takes the place of
`session-client.js`, and the routes the page calls get fixed answers. It puts
the page in a session with a drawing on the board, an exercise card with its
answer and explanation boxes and six lines of conversation, at a phone's, a
tablet's and a small laptop's size, and measures what a student can see and
reach: the card (none of it cut in a box of its own, its question, answer box
and «Responder» within one scroll of the page), Aule's latest line, the talk
bar and the typing box (pressable, over nothing else), the board's tab, which
leads to «Salir», and the clock (in sight at the page's top and at its end,
with «Terminar» shown nowhere), the drawing's size and the
scale its 800 × 480 is drawn at (on a phone, never under the 0.396 its
smallest words count on), and that the conversation follows its newest words
until a wheel is turned up over it. It exits nonzero when a required size fails. Nothing leaves the machine and no
model is called.

```sh
AULE_EVAL_BROWSER=<chromium> node session-layout.ts --out <folder>
```

`--out` saves a picture of each size at the page's top, at «Responder» and at
its end, with the numbers as JSON. `--state face` and `--state drawing` show a
session with no exercise, and `--state camera` the camera while the student
aims it, opened from the board's tools. `--words` gives the exercise no
drawing, so the board over its card is empty, and `--open` an open
microphone, with its switch in place of the talk bar. `--returning` is a session that is not a first run (no first-run
lines, no coach above the talk bar),
`--also` adds the sizes around the required ones, `--only <size>` runs one,
`--webkit` runs in Playwright's WebKit, and `--public <folder>` measures
another copy of `public/`, for a before and after. Look at the pictures before saying a size
works: the numbers do not see a control that is ugly, only one that is out of
reach.

## The board gallery: every kind of drawing, looked at

`gallery.ts` draws every case of `gallery-cases.ts` (invented drawings of
every kind: the ordinary ones and the ones that strain a layout) with the
page's own renderer, three ways side by side: as a child sees it on a phone
(the board at the 0.396 of its size that a 360 × 740 phone gives it, as
`session-layout.ts` measures), on a laptop (800 px), and as the device's
e-ink panel shows it, through the page's four-greys filter at half its size.
The look is the page's own: its built stylesheet and filter are read from
`public/`, so build the page first. No session draws the panel's look since
«Modo tinta» went (FIGMA.md D69): the gallery is where the team sees it, and
`test/page.test.ts` keeps the filter and the `.board.device` rules in the
build for it. `gallery-shot.ts` then takes a picture of each kind. Nothing
leaves the machine and no model is called.

```sh
pnpm --filter @aule/playground build
node gallery.ts --out <file.html>            # --kind <kind> keeps one kind
AULE_EVAL_BROWSER=<chromium> node gallery-shot.ts <file.html> <folder>
```

For a before and after, run the same two commands in a checkout of the other
version (or pass `--public <folder>` for another build's stylesheet). A new
kind adds its cases to `gallery-cases.ts` in a block of its own. Look at
every kind at the phone's size before saying it reads well: the property
tests check that text stays on the board and apart, not that a drawing is
clear.

## The board's words, drawing and voice, judged from a picture

`node run.ts --board-image --live` asks for boards of named things and, after
each turn, sends a picture of `#board`, its visible lines and the tutor's reply
to the executable in `AULE_EVAL_BOARD_JUDGE`, which asks TypeSafe's Jev whether
they name the same things (AUL-7). A turn passes only on `consistent`. The
judge, its questions and what it costs are in
[agent/evals/images](../../../agent/evals/images/README.md), as is
`homework-photos.ts`, which draws the synthetic homework pages read there.

`board-screen.ts` is the page's board with no tab and no room, for
`board_play.py` there: it plays these cases, and the known pairs beside them,
through a tutor that is not deployed. Its picture carries the page's own rules
for a drawing's tap targets, which paint nothing until one is marked.
