# Image evaluations

Three measurements of how pictures are read, all on synthetic pictures only.
Two ask TypeSafe's Jev, with its image questions and its `box` question (Jev
1.14). Images sit behind the header `TypeSafe-Danger-Zone-Images: true`, which
every request to it here sends (`jev_images.py`). TypeSafe says this is not
ready for production and may change between releases (docs.typesafe.ai/images,
read 2026-12-07). The third asks the tutor's own reader to copy a page of
homework into a sheet.

In a session, an image a student shows goes to Jev only through the gate on
what a student shows (`safety.Gates.seen`), and only where a deployment sets
both `AULE_MODERATION=jev` and `AULE_JEV_IMAGES=1`. With `jev` and without the
second setting that gate answers that it could not check, and an image it
could not check is never used.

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

```sh
# from apps/agent: print the questions, no call
uv run python evals/images/board_judge.py
# from apps/playground/evals/board, on the trusted worker
AULE_EVAL_BOARD_JUDGE=<executable running: uv run python evals/images/board_judge.py --live> \
  node run.ts --board-image --live
```

The report keeps each turn's verdict, the probabilities and the input tokens.
It keeps no picture and no words.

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

It counts, against what each page says:

- exercises **read**: the sheet's text is the page's, spacing, accents and the
  way a sign is written apart; those marked `unsure` are counted apart;
- exercises **misread as clear**: a digit, a sign or a word changed, with no
  doubt said;
- crossed-out exercises **marked** `illegible`;
- text **invented**: for a crossed-out exercise, or for one the page does not have;
- `expression` right: there exactly where the exercise is a computation the
  tutor's own arithmetic reads, with its value.

Every call is admitted before it is sent by the ledger of the pedagogy
evaluation (`../pedagogy/budget.py`), against `--cap` (USD 2 unless given), and
settled with the usage the answer reports.

```sh
# from apps/agent
uv run python evals/images/homework_pages.py --out /tmp/homework-sheets              # the pictures, to look at
uv run python evals/images/homework_transcription.py --output /tmp/transcription     # the plan and its ceiling, no call
uv run python evals/images/homework_transcription.py --output /tmp/transcription --live
```

The output is one JSON line per page and look, with counts only, then a summary
for each look and for all: what was read, what a photo cost and how long it
took. `--show` adds what a page said and what was read where they differ; every
page is invented, so that is safe to print. A photo a child takes is never
sent from here.
