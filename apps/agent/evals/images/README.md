# Image evaluations with TypeSafe's Jev

Two measurements that ask TypeSafe's Jev about pictures, with its image
questions and its `box` question (Jev 1.14). Images sit behind the header
`TypeSafe-Danger-Zone-Images: true`, which every request here sends
(`jev_images.py`). TypeSafe says this is not ready for production and may
change between releases (docs.typesafe.ai/images, read 2026-12-07). Nothing in
the tutor sends an image to TypeSafe, and these evaluations send synthetic
pictures only.

Each request is billed as input tokens, the pictures included. Every report
says how many there were. Run by hand or on the trusted evaluation worker,
never in CI. `uv run pytest` checks how requests are built and answers read,
with no call.

## The board, its words and the voice (`board_judge.py`)

AUL-7: in a session, the board's text said dinosaurs were being counted
while the drawing and the tutor's voice were balls ([engineering lessons](https://github.com/meet-aule/notes/blob/main/sources/doc-aule-sw-lessons.md)). The
browser evaluation's `--board-image` suite asks the deployed tutor for boards
of named things (`apps/playground/evals/board/board-image.mjs`). After each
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
  node run.mjs --board-image --live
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

The pages are drawn by `apps/playground/evals/board/homework-photos.mjs` from
`homework-cases.json`. Each page is drawn clear, tilted, dim or blurred. The
course there is a stand-in. Pass `--course` with the platform's homework course
to read the pages against the bank's own words.

```sh
# from apps/playground/evals/board
AULE_EVAL_BROWSER=<chromium> node homework-photos.mjs --out /tmp/homework-pages
# from apps/agent
uv run python evals/images/homework_photos.py --photos /tmp/homework-pages          # no call
uv run python evals/images/homework_photos.py --photos /tmp/homework-pages --live
```

The output is one JSON line per page, then a summary. The summary gives how
many pages were read as drawn, the level, the median overlap of the box with
the exercise drawn (1 is the same box), and the input tokens.

A photo a child takes is not sent to TypeSafe. That would need the provider's
retention terms and the data protection assessment to cover it first, and the
provider to call images ready for production.
