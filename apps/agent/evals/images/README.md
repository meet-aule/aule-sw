# Image evaluations

Three measurements of how pictures are read, all on synthetic pictures only.
Two ask TypeSafe's Jev, with its image questions and its `box` question (Jev
1.14). Images sit behind the header `TypeSafe-Danger-Zone-Images: true`, which
every request to it here sends (`jev_images.py`). TypeSafe says this is not
ready for production and may change between releases (docs.typesafe.ai/images,
read 2026-12-07). The third asks the tutor's own reader to copy a page of
homework into a sheet.

In a session the agent covers detected faces locally before checking a
student's photo. With both `AULE_MODERATION=jev` and `AULE_JEV_IMAGES=1`,
`safety.Gates.seen` sends that image to Jev for moderation. With `jev`
and the image setting off, the gate reports that it could not check the
image and the tutor sets it aside.

Each request is billed as input tokens, the pictures included. Every report
says how many there were. Run by hand or on the trusted evaluation worker,
never in CI. `uv run pytest` checks how requests are built and answers read,
with no call.

## The board, its words and the voice (`board_judge.py`)

AUL-7: in a session, the board's text said dinosaurs were being counted
while the drawing and the tutor's voice were balls ([engineering lessons](https://github.com/meet-aule/notes/blob/main/sources/doc-aule-sw-lessons.md)). The
browser evaluation's `--board-image` suite asks the deployed tutor for boards
of named things (`apps/playground/evals/board/board-image.ts`). After each
turn it takes a picture of `#board` and hands it, with the board's visible
lines and the tutor's reply, to this judge. The judge asks three questions:

| Question | Type | What it reads |
|---|---|---|
| `voice_names_board_objects` | noul | the tutor's words against the board's words |
| `drawing_shows_what_voice_says` | noul | the tutor's words against the picture |
| `drawing_style` | choice | the picture against the board's words: those things, plain marks, other things, or nothing |

Code decides (`verdict`). A clear no to either noul, or a drawing of other
things, is `mismatch`. Both nouls yes is `consistent`. Anything else is
`unclear`, and the turn fails, because the picture did not settle it. The thresholds
are 0.7 and 0.3, the provider's suggested starting values; they have not been
tuned on any case.

The board draws plain shapes, and the picture's question says which shape
stands for which thing (a circle cut in slices for a pizza, a bar cut in parts
for a ribbon, a clock face for a clock): a pizza told of over a bar is a
mismatch. A board that writes nothing is judged by that question alone, as the
other two read the board's words.

```sh
# from apps/agent: print the questions, no call
uv run python evals/images/board_judge.py
# from apps/playground/evals/board, on the trusted worker
AULE_EVAL_BOARD_JUDGE=<executable running: uv run python evals/images/board_judge.py --live> \
  node run.ts --board-image --live
```

The report keeps each turn's verdict, the probabilities and the input tokens.
It keeps no picture and no words.

### Before a deploy (`board_play.py`)

The browser suite needs a deployed tutor and opens a session on its platform
for each case. `board_play.py` plays the same cases through the tutor of the
checkout: typed turns through the real gates, the tutor's model and its tools,
with the page's own board for a screen
(`apps/playground/evals/board/board-screen.ts`: no room, voice, platform,
checker or plan). For a case that names a thing it also counts, with no judge,
the turns whose board drew a drawing that cannot stand for it (`stands`).

A turn of a case may be marked `keeps`: what the student says there (an answer,
a number of their own, talk) asks for no drawing, and the board must stay as it
was. The report counts those turns (`keeps_turns`) and the ones whose board
changed (`keeps_changed`), read from the board's revision before and after the
turn. Among the times code stepped in (`events`), three are for what the
student asked to see (AUL-52): `asked_drawing`, the turn's first step drew it;
`refused`, a drawing that did not show it was refused once; `recounted`, an
object drawn was given the one they asked for. A reply asked again for it is
`asked_again:asked`.

Read a run's verdicts only as far as the judge reads the known pairs of
`board-image.ts` (an invented line over its drawing, with the verdict a person
gives): `--pairs` asks the judge about each, with no tutor and no model, and
counts the matches it calls a mismatch and the mismatches it lets through.

```sh
# from apps/agent, with Node 24, the workspace's packages and a Chromium
uv run python evals/images/board_play.py                      # no call
AULE_EVAL_BROWSER=<chromium> uv run python evals/images/board_play.py --live --pairs
AULE_EVAL_BROWSER=<chromium> uv run python evals/images/board_play.py --live --output <folder>
```

Every paid call is entered in the pedagogy ledger, in the output folder.

## Synthetic homework pages (`homework_photos.py`)

The tutor reads a photo of the homework with one model call that writes JSON
(`aule_agent.homework`). This asks the same things as typed questions:

- what the page shows (a choice of the tutor's own four answers);
- the level it needs (a choice with one option per level of the course);
- whether there is an exercise of the course on it (a noul);
- where that exercise is (a box).

The level and the box are asked in the same request and read only when the
page has the course's homework.

The pages are drawn by `apps/playground/evals/board/homework-photos.ts` from
`homework-cases.json`. Each page is drawn clear, tilted, dim or blurred. The
course there is a stand-in. Pass `--course` with the platform's homework course
to read the pages against the bank's own words.

```sh
# from apps/playground/evals/board
AULE_EVAL_BROWSER=<chromium> node homework-photos.ts --out /tmp/homework-pages
# from apps/agent
uv run python evals/images/homework_photos.py --photos /tmp/homework-pages          # no call
uv run python evals/images/homework_photos.py --photos /tmp/homework-pages --live
```

The output is one JSON line per page, then a summary. The summary gives how
many pages were read as drawn, the level, the median overlap of the box with
the exercise drawn (1 is the same box), and the input tokens.

This evaluation never sends a photo a child takes: only the pages drawn for it.

## Copying a page of homework into a sheet (`homework_transcription.py`)

The tutor's reader (`aule_agent.homework_sheet`) copies a photo of the homework
into a sheet of typed text (`contracts/homework/sheet.v1.schema.json`). This
asks it for every page of `homework-transcription-cases.json`, drawn by
`homework_pages.py` with no browser: ruled paper on a desk, exercises in a
handwriting font with their fractions one number over the other, some crossed
out until they cannot be read, one page with more exercises than a sheet holds
and one with a drawing and no exercise. Each page is drawn clear, tilted, dim
and blurred, and two also beyond reading. The same seed gives the same pictures.

The evaluation compares each sheet with the page that was drawn.

- `read` allows differences in spacing, accents, punctuation and how a sign
  is written, but not in a space between two digits: `1 1/2` is not `11/2`.
  `read_but_unsure` counts the copies the reader doubted.
- `misread_as_clear` counts changed digits, signs or words the reader marked clear.
- `crossed_marked` counts crossed-out exercises marked `illegible`. `invented`
  counts text for a crossed-out exercise or one the page does not have.
- `expressions_copied` and `expressions_right` both use the number of legible
  computations the sheet should hold. A missing exercise counts against both.
  Writing `4 + 4` for `48 ÷ 6` gets the value right and the copy wrong.
- `in_order` counts pages where the exercises kept their order, out of pages
  with at least two returned exercises matched by label (`order_checked`).

Every call is admitted before it is sent by the ledger of the pedagogy
evaluation (`../pedagogy/budget.py`), against `--cap` (USD 2 unless given), and
settled with the usage the answer reports.

```sh
# from apps/agent
uv run python evals/images/homework_pages.py --out /tmp/homework-sheets              # the pictures, to look at
uv run python evals/images/homework_transcription.py --output /tmp/transcription     # the plan and its ceiling, no call
uv run python evals/images/homework_transcription.py --output /tmp/transcription --live
```

For a short run with twelve synthetic photos, check this plan first. Add
`--live` to the same command to make the calls.

```sh
uv run python evals/images/homework_transcription.py \
  --output /tmp/transcription-sample --cap 0.10 --seed 42 --only \
  fractions.clear operations.tilted word-problems.dim one-crossed-out.clear \
  already-answered.clear decimals.blurred english.clear more-than-twelve.clear \
  two-crossed-out.tilted no-numbering.dim a-drawing.clear operations.unreadable
```

The output is one JSON line per page and look, with counts only, then a summary
for each look and for all: what was read, what a photo cost and how long it
took. `--show` adds what a page said and what was read where they differ; every
page is invented, so that is safe to print. A photo a child takes is never
sent from here.
