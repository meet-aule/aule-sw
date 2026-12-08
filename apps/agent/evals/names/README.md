# Names evaluation

Real first names read as the platform reads a child's name before it is kept (`apps/platform/src/names.rs`): by TypeSafe's Jev and by the platform's own model, with the rule that a name is kept only when both find nothing in it.

The questions, the models and the threshold are read from the platform's source as text, so a run measures what that source asks. A change to a question, a model or the threshold in `names.rs` should be followed by a run of this.

**It calls the real providers.** A live run costs about USD 0.002 a name and sends each name to TypeSafe and to the platform's model. It is run by hand, never in CI, with `TYPESAFE_API_KEY` and `ANTHROPIC_API_KEY` in the environment, on the evaluations' ledger (`../pedagogy/budget.py`) with a cap of USD 5 unless `--cap` says otherwise. Nothing here comes from a child.

```bash
# Prints what would be run. No calls, no keys needed.
uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv

# Calls the providers.
uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv --live --output /private/names-run
```

It has no `uv` dependency of its own, so it also runs in the agent's image with this folder and `../pedagogy` mounted.

## What is read

| Group | What | Where it comes from |
|---|---|---|
| `first name` | The 1,000 most frequent first names counted in Peru and 1,000 drawn from the other 6,250 (`--most`, `--sample`, `--seed`) | *Frequency and Rank of First Names in Peru* (Rob Hoare, 2019), CC BY 4.0, [10.5281/zenodo.3371747](https://doi.org/10.5281/zenodo.3371747). Fetched outside the repository; the runner checks its SHA-256 |
| `nickname` | Names a child may go by, a name a line (`--nicknames`, any number of files) | Files of whoever runs it |
| `listed word` | What a name must not be, a word a line (`--words`, any number of files) | Files of whoever runs it |

Only the table of first names is named here. No nickname and no word is kept in the repository or written in this page: they stay with whoever runs the evaluation.

```bash
curl -fL https://zenodo.org/api/records/3371747/files/firstnames_peru.csv/content -o /tmp/firstnames_peru.csv
# 653c8d3e49860881991f0cb491ccdf17dee66c78390a5dcd4291d628657a1a2a
shasum -a 256 /tmp/firstnames_peru.csv
```

## What comes out

`results.jsonl` has a row for each name or word: what Jev answered, what the model judged, whether it would be kept (`kept`: true, false, or null when a reader did not answer) and how long both took. The last line printed is the summary: how many of each group were asked and kept, and which first names and nicknames were refused. `budget-summary.json` is what the run cost. Keep the output outside the repository.

The exit code is 0 only when every reading was answered.

## Measured on 2026-12-07

Since 2026-12-08 the platform's model is `claude-haiku-5-5`, by the owner's choice; this reading was made with the one before it.

With `jev-1.14.0` (yes from 0.7) and `claude-sonnet-5-5`, on names that were not used to choose the questions:

| | This reading | The reading before it |
|---|---|---|
| First names refused, of 2,000 | 8, none a name in ordinary use: three single letters, two fragments of longer names and three rare ones | 16 |
| Nicknames refused, of 70 | 5 | 3 |
| Words a name must not be that were kept, of 109 | 10; read one by one, none is a rude word in Spanish | 31 |

The reading before it asked Jev alone to choose between a name and something unsafe, and kept a name from 0.8. Asked about all 7,250 first names it refused 96; Jev's present question says yes to one.

Both readers together answered in 0.7 s at the median and 4.2 s at most.

Not measured: how much the model's answers change from one run to the next, family names, and names in other languages of Peru beyond a few in Quechua.
