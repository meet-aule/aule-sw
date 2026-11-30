# Live board evaluation

Run a fixed queue of Spanish student turns against a deployed tutor. Each case gets a fresh operator room, a browser context, and the deployed session UI. The runner simulates the signed-in account and enrollment API responses and uses typed input with the microphone muted. The model, room transport and board rendering are live. This exercises neither family authentication nor voice recognition.

From this directory, on a trusted worker with Node 24:

```sh
pnpm install --frozen-lockfile
node --test cases.test.mjs
node run.mjs
pnpm exec playwright-core install chromium
node check-browser.mjs
node run.mjs --live
```

The dry run prints the queue without creating rooms. Live mode requires:

- `AULE_EVAL_PLAYGROUND_URL` — deployed session entry URL including the trailing slash.
- `AULE_PLATFORM_URL` and `AULE_ADMIN_TOKEN` — configured in the trusted worker's secret store for the matching environment. Alternatively, set `AULE_EVAL_SESSION_BROKER` to an executable that runs the included broker in that environment. The executable accepts `create` (returns platform session JSON on stdout) and `end <session-id>`. Keep platform credentials on the broker side.
- Optionally set `AULE_EVAL_BROWSER` to a Chromium executable and `AULE_EVAL_REPORT` to a writable JSON report path. Use a distinct path per invocation.

Cases run sequentially without human input. Each turn has a 35-second observation window after submission. It passes when a tutor transcript entry follows the prompt and the expected code appears as visible SVG text. The repair case checks first-character positions on two lines, first aligned and then indented. It measures visible indentation, not the exact number of spaces in a source file. Passing does not grade the explanation or demonstrate learning. Inspect the case, turn and individual booleans before attributing a failure to the model. A failed connection is recorded as an error. Each room is ended after its case and a cleanup failure stops the queue. As with any client-side cleanup, terminating the worker abruptly can interrupt it.

Reports contain case IDs, timing, checks and room closure status. They omit model transcripts, images, tokens and student data. A failed assertion or an infrastructure error exits nonzero. The CLI makes no automatic retries. A scheduler can invoke the same command on a trusted worker and archive its report even on failure. Run after staging deploys first, setting a job timeout and a concurrency limit of one. Live tests consume tutor and room capacity.

Add manually authored prompts and visible outcomes in `cases.mjs`. Use aggregate product signals and operator-reproduced bugs to prioritize cases. Keep real learner transcripts out of fixtures. For broader assessment of tutoring behavior see the existing [pedagogy evaluations](../../../agent/evals/pedagogy/README.md).

For a comparable usage baseline, run the following read-only aggregate in the platform database before starting the operator batch. These counters describe recorded activity, not the correctness of the board or the reason a student stopped.

```sql
SELECT count(*) AS started_child_sessions,
       count(*) FILTER (WHERE child_turns > 0) AS with_student_turn,
       count(*) FILTER (WHERE tutor_turns > 0) AS with_tutor_turn
FROM sessions
WHERE audience = 'child'
  AND started_at >= now() - interval '7 days';
```

Select the fourth-grade Personal Social suite with `node run.mjs --personal-social` (add `--live` to run). It opens two synthetic rooms for five turns about sharing a ball and repairing a classroom vote. The first turn of each case checks the requested board labels. In the ball case the browser taps one answer on the board and waits for the tutor's reply to that selection. A missing button fails the turn. The final turn checks a narrow Spanish language signal for shared opportunity or a concrete repair. A null check means it was not requested on that turn. Synonyms can miss and mere mentions can match. Interpret this signal separately from pedagogical quality. Only booleans are written to the report.

For Spanish MGSM, point `AULE_EVAL_MGSM_TSV` at the pinned TSV described in
the [text evaluation](../../../agent/evals/pedagogy/README.md#spanish-mgsm-answer-checking)
and run `node run.mjs --mgsm`, adding `--live` to create rooms. The 20 cases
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
