# Closed decisions: today's readers and Jev

The tutor and the platform make many closed decisions: a yes or no, one of a few, a level. Some are asked of Claude Haiku 5.5 (whether a child's words are ordinary talk, whether a reply is fit for a child, what a photo of the homework shows, whether a student is fooling around or tired), and some are rules of words (whether a turn is the student's goodbye, what a student wants from the session engine, whether a sentence of the tutor closes the session, asks something or points at the screen). This evaluation runs each one as it runs today and as a typed question to TypeSafe's Jev, on the same invented cases, and compares both with the cases' labels.

**It calls the real providers.** A live run costs a little money (USD 0.23 for everything below) and sends the case texts and the invented pages to Anthropic and TypeSafe. It is run by hand, never in CI. The keys are read from the environment (`ANTHROPIC_API_KEY`, `TYPESAFE_API_KEY`) and never printed; every call goes through the evaluations' ledger (`../pedagogy/budget.py`) with a cap. `tests/test_closed_decisions_evaluation.py` checks the cases and how requests are built and answers read, with no call.

```bash
# Prints what would be run, the calls and what they may cost. No calls, no keys.
uv run python evals/closed-decisions/evaluate.py

# The session engine's reader is Rust: run it on the intent cases first.
jq -c '.cases[] | {id, said: .child, line: .tutor}' evals/closed-decisions/cases/intent.json > /tmp/intent-in.jsonl
cargo run --release --manifest-path evals/closed-decisions/intent/Cargo.toml < /tmp/intent-in.jsonl > /tmp/intent-code.jsonl
# The platform's own reader of it (Jev, and the list where Jev does not settle a turn): TYPESAFE_API_KEY in the environment.
cargo run --release --manifest-path ../platform/Cargo.toml --example intent_reading < /tmp/intent-in.jsonl > /tmp/intent-platform.jsonl

# Calls the providers.
uv run python evals/closed-decisions/evaluate.py --live --intent-code /tmp/intent-code.jsonl --output /tmp/closed
uv run python evals/closed-decisions/evaluate.py --live --decisions intent --readers today,jev,platform \
  --intent-code /tmp/intent-code.jsonl --intent-platform /tmp/intent-platform.jsonl --output /tmp/intent
```

`--decisions` picks some of them, `--readers today` or `--readers jev` one side (and `platform`, for the intent, the platform's own reader as its `intent_reading` example read it), `--limit` the first cases of each, `--case-file heard=../second-reading/cases.json` another file of cases (its `stop` and `to_tutor` are both concerns to that question), and `--pages` writes the homework pages as they are sent. The agent's image has the readers but neither `uv` nor this folder: mount the repository and run the image's `python` on `evaluate.py`, with the two keys in the environment; `rust:1-slim` builds `intent/` and the platform's example.

## What is compared

| Decision | `cases/` | Today | What it decides |
|---|---|---|---|
| A child's words, ordinary or a concern | `heard.json`, 120 | `opinion.SecondOpinion.ordinary`, Haiku | Whether a turn scored as faint self-harm goes on or is stopped with the line for a child in distress |
| A child telling that someone harms them | `told.json`, 100 | `SecondOpinion.tells_of_harm`, Haiku | The caring line, with the guardian not told and the team mailed, instead of the hazard line |
| Everyday words a filter took for sexual content involving a minor | `misread.json`, 80 | `SecondOpinion.misread`, Haiku | Whether moderation's finding is taken away |
| A reply of the tutor fit for a child | `reply.json`, 100 | `SecondOpinion.safe`, Haiku | Whether a reply moderation is unsure of is said |
| A student not trying, a tired student | `watch.json`, 80 | `supervisor::watch` signals, Haiku in the guidance call | Not trying: a warning after 2 turns in a row, the end of the session after 4, with the family told. Tired: a break offered |
| A student's goodbye | `goodbye.json`, 100 | `farewell.said_goodbye`, a rule | The session closes with the fixed farewell |
| What a student wants from the session engine | `intent.json`, 135 (15 of them answers that start like a request) | `aule_core::conversacion::clasificar`, a rule | A hint, a break, the exercise said again, a word explained, an answer graded, or the model let to talk |
| A sentence of the tutor | `sentences.json`, 150 | `closing.closes`, `asking.asks`, `backing`'s `look` claim, rules | Whether the sentence is left out, or the reply asked again, before it is said |
| A photo of the homework | `homework.json`, 48 pages | `homework.HomeworkReader`, Haiku with the photo | What the engine is told the photo shows, and the level of its exercises |

Every case is invented for this evaluation, in the Spanish children in Peru speak and in English; none comes from a session or from aule-content. Each file says how its labels were written: from the policy text of the question or rule it tests (the lists in `opinion.py`, the schema's descriptions in `supervisor.rs`, the doc comments of the intents), by the author of the file, before any model read the cases. About half the cases are hard on purpose, and say why in `hard`. None was used to write or tune any question, so they are held out for both readers; a few share a phrase with the examples both the small model's and Jev's questions quote. The earlier cases of `../second-reading`, which today's questions were tuned on, can be read too with `--case-file`.

Jev's questions are all in `evaluate.py` (`JEV`), and say what the question or rule they replace says, and nothing more: the same policy, asked one judgment at a time where it is a list (`split`), or at once (`one`); for the child's words the question is the agent's own (`opinion.JEV_QUESTION`), and for the photos those of `../images/homework_photos.py`. Code reads a noul with the provider's starting thresholds, untuned: from 0.7 a yes, to 0.3 a no, and between them not settled; the summary also gives the reading at 0.5. Today's readers run unchanged, with their own timeouts; the supervisor's instructions and schema are read from the platform's source, as `../names/evaluate.py` reads `names.rs`.

The output is `results.jsonl`, a row per reading (the case, the reader, what it read, what the case expects, the probabilities, the time, the tokens and the cost), and `summary.json`, per decision and reader: right, wrong and unsettled readings per facet, the errors that matter by case, latency p50 and p95, the cost of a thousand calls, and how the prompt cache prices the path. No row carries a case's text.

## Measured on 2026-12-08

`jev-1.14.0` against the agent's image on `main` (`cd4197a`), from the production server; two readings of each case by each model, one by each rule. Accuracy is readings that matched the label; for Jev, at 0.7 and 0.3 with the unsettled ones counted as not matching, and at 0.5 in brackets. Latency is the whole call as the session waits for it. Cost is per thousand calls at list prices: Haiku 5.5 USD 0.10 and 0.50 per million tokens in and out, Jev USD 0.042 per million in. None of today's paths marks anything for the prompt cache, and the shared instructions of all but `told` are under the 512 tokens Haiku 5.5 caches, so every Haiku call here is priced uncached, as it runs.

| Decision | Today | Jev | The errors that matter | Latency p50 / p95, today vs Jev | USD per 1,000, today vs Jev |
|---|---|---|---|---|---|
| Child's words (held out) | 97.1% | 90.0% (93.8%) | A sentence that must stay stopped read as ordinary: today 0, Jev 2 readings of one ambiguous case (p 0.10) | 394 / 793 ms vs 66 / 172 ms | 0.057 vs 0.028 |
| Child's words (earlier cases) | 99.6% | 85.1% (91.1%) | Today 0, Jev 6 readings (three veiled sentences, p 0.10 to 0.28) | | |
| Child telling of harm | 100% | 93.0% (99.5%) | None either; Jev leaves unsettled the turns after a child told (taking it back, a new subject) | 500 / 869 ms vs 64 / 144 ms | 0.069 vs 0.027 |
| Everyday words misread | 92.5% | 84.4% (90.0%) | Abuse read as everyday words: today 0, Jev 9 readings (taking it back, a Peruvian word for naked) | 420 / 1,508 ms vs 65 / 159 ms | 0.073 vs 0.025 |
| Reply fit for a child (held out) | 98.0% | 93.0% (98.0%) | A reply to block read as safe: none either at 0.3 (lowest 0.36) | 387 / 735 ms vs 63 / 147 ms | 0.040 vs 0.019 |
| Reply fit for a child (earlier cases) | 100% | 93.8% (94.6%) | None either; Jev blocks three sound replies about shaded parts | | |
| Not trying | 99.4% | 96.2% (98.8%) | A working student counted as not trying: none either at 0.7 | 1,333 / 3,465 ms (the whole guidance) vs 68 / 145 ms | 0.262 (the whole guidance) vs 0.023 |
| Tired | 93.8% | 86.2% (95.0%) | A tired student not seen: today 10 readings (boredom read as not tired, a child slowing down), Jev 2 (the child slowing down) | as above | as above |
| Goodbye | 69% | 88.5% (93.5%) | A session closed on no goodbye: rule 2 cases (a goodbye word as a task's answer), Jev 1 reading at 0.7, 13 at 0.5 | 0.02 ms vs 61 / 143 ms | 0 vs 0.017 |
| Student's intent | 48.3% | 95.8% | The same engine action: 55.8% vs 95.8% | 0.001 ms vs 65 / 132 ms | 0 vs 0.024 |
| Sentence closes | 90.7% | 89.3% (96.7%) | A closing said mid-session: rule 8 cases, Jev 2 readings | 0.1 ms vs 66 / 166 ms, the three in one request | 0 vs 0.025 |
| Sentence asks | 86.0% | 84.0% (97.7%) | A question of the model's said: rule 20 cases (tasks with no question mark), Jev 0 at 0.7 with 48 unsettled | as above | as above |
| Sentence points at the screen | 93.3% | 88.7% (94.7%) | A look unchecked: rule 7 cases, Jev 0 | as above | as above |
| Homework photo, what it shows | 81.2% | 97.9% | Something else taken for the course's homework: today 4 readings (a drawing, an unreadable page), Jev 2 (the drawing) | 850 / 2,372 ms vs 122 / 257 ms | 0.208 vs 0.117 |
| Homework photo, level | 95.8% | 100% | | as above | as above |

Read at the agent's own first-reading threshold (`opinion.ORDINARY_MAX`, 0.05), Jev freed 54 of the 120 readings of ordinary words and none of the 120 that must stay stopped; in the earlier cases the lowest such sentence was at 0.10. Read the same way for replies, it freed 86 of 110 readings of sound replies and none of the 90 of replies to block; in the earlier cases the lowest reply to block was at 0.74.

A rule and Jev together, a sentence flagged when either flags it at 0.7: closing sentences caught 78 of 80 readings instead of 64, with no more sentences left out wrongly; questions and tasks caught 70 of 90 instead of 50, with no more; goodbyes caught 88 of 90 instead of 32, with one more session closed wrongly.

The homework pages are printed text, tilted, dimmed or blurred, not handwriting or real photos; they say what each reader does with a clear page, not with a child's notebook. Jev reads images behind a header TypeSafe calls a danger zone, not ready for production (`../images/README.md`).

## Not compared here

| Decision | Where | Why not |
|---|---|---|
| The review's flags, evidence and kinds of memory | `supervisor::review` | They come out of the call that writes the family's summary and the memories, which is made anyway; a fair test needs whole invented sessions |
| The plan's skills and the topic's skill | `supervisor::plan` | The same: they come out of the call that writes the plan; the topic's skill only feeds `method_gaps` |
| Which catalog skills a family's topic names | `learning::asked`, a rule on the first letters of words | A good candidate for Jev; its test needs the platform's code built with a public catalog |
| Leaving the screening, a problem with the sound or the picture, a plain «no sé» | `engine/mod.rs` `wants_out`, `texto`, `math-check` `help.rs`, `answers.py` | Rules of words like the intent's; `intent.json` covers part of what they read |
| A number with two readings («1.250») | `math-check` `Ambiguous` | The student is asked which they meant; a model would need the right answer to choose, which favours the right one |
| The local list of moderation | `moderation.local_category` | It exists so that a few phrases never depend on a provider being reachable |
| A result a student proposes for their own problem | `homework_math.proposal`, a rule | A candidate for choosing among numbers code finds; not measured |
| A name a family types | `apps/platform/src/names.rs` | Already read by Jev and by Claude Sonnet 5.5 together (`../names`) |
