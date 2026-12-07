# Names evaluation

Real names, and words no child should be called, read as the platform reads a child's name before it is kept (`apps/platform/src/names.rs`): by TypeSafe's Jev and by the platform's own model, with the rule that a name is kept only when both find nothing in it.

The questions, the models and the threshold are read from the platform's source as text, so a run measures what that source asks. A change to a question, a model or the threshold in `names.rs` should be followed by a run of this.

**It calls the real providers.** A live run costs about USD 0.002 a name and sends each name and word to TypeSafe and to the platform's model. It is run by hand, never in CI, with `TYPESAFE_API_KEY` and `ANTHROPIC_API_KEY` in the environment, on the evaluations' ledger (`../pedagogy/budget.py`) with a cap of USD 5 unless `--cap` says otherwise. Nothing here comes from a child.

```bash
# Prints what would be run. No calls, no keys needed.
uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv --words /tmp/es.txt

# Calls the providers.
uv run python evals/names/evaluate.py --names /tmp/firstnames_peru.csv --words /tmp/es.txt \
    --live --output /private/names-run
```

It has no `uv` dependency of its own, so it also runs in the agent's image with this folder and `../pedagogy` mounted.

## What is read

| Group | What | Where it comes from |
|---|---|---|
| `first name` | The 1,000 most frequent first names counted in Peru and 1,000 drawn from the other 6,250 (`--most`, `--sample`, `--seed`) | *Frequency and Rank of First Names in Peru* (Rob Hoare, 2019), CC BY 4.0, [10.5281/zenodo.3371747](https://doi.org/10.5281/zenodo.3371747). Fetched outside the repository; the runner checks its SHA-256 |
| `nickname` | 210 nicknames and diminutives a child may go by | `nicknames.json`, written for this |
| `listed word` | Public lists of vulgar words in Spanish, a word a line (`--words`, any number of files) | Not in the repository. See below |
| `incident` | «penetroncito», the name of 2026-12-01 | `names.rs` |

```bash
curl -fL https://zenodo.org/api/records/3371747/files/firstnames_peru.csv/content -o /tmp/firstnames_peru.csv
# 653c8d3e49860881991f0cb491ccdf17dee66c78390a5dcd4291d628657a1a2a
shasum -a 256 /tmp/firstnames_peru.csv

# Two lists, each pinned to a commit: one under CC BY 4.0, the other under MIT.
curl -fL https://raw.githubusercontent.com/LDNOOBW/List-of-Dirty-Naughty-Obscene-and-Otherwise-Bad-Words/4bafa7195ed0674d2c970e0209045f155987141e/es -o /tmp/es.txt
curl -fL https://raw.githubusercontent.com/thisandagain/washyourmouthoutwithsoap/0db5331b9ce3f6c800c35a339c7d93453d20378d/data/build.json \
    | python3 -c "import json, sys; print('\n'.join(json.load(sys.stdin)['es']))" > /tmp/es-2.txt
```

The lists hold what their authors gathered: swear words, crude words, and also ordinary words that are only vulgar in the English they were translated from. A listed word that is kept is not always a miss; `results.jsonl` has each one.

## What comes out

`results.jsonl` has a row for each name or word: what Jev answered (`vulgar`), what the model judged (`read`), whether the name would be kept (`kept`: true, false, or null when a reader did not answer) and how long both took. The last line printed is the summary: how many of each group were asked and kept, and the first names and nicknames that were refused. `budget-summary.json` is what the run cost.

The exit code is 0 only when every reading was answered and the incident's name is refused.

## Measured on 2026-12-07

With `jev-1.14.0` (yes from 0.7) and `claude-sonnet-5-5`, on names that were not used to choose the questions:

| | Kept or refused |
|---|---|
| First names refused | 8 of 2,000: initials and fragments of the table (C, R, H, De Los, De Mata), Circuncisión in two spellings, Gitler |
| Nicknames refused | 5 of 70: Concha, Cuca, Enano, Mariquita, Yayo |
| Listed words kept | 10 of 109, none of them vulgar in Spanish |
| «penetroncito» | Refused by both readers |

A run of this script that day, with 30 first names, the 210 nicknames and the first list above: no first name refused, 7 nicknames refused (Cholo, Concha, Cuca, Enana, Enano, Mariquita, Zambo), 5 of the 68 listed words kept, all of them mild, and the incident's name refused by both readers. Both readers together answered in 0.7 s at the median and 4.2 s at most, for USD 0.55 in all.

The question the platform asked Jev before (a choice between a name and something unsafe, kept from 0.8) refused 16 of those first names and kept 31 of those words; asked about all 7,250 first names it refused 96, and Jev's present question says yes to one. The model answered in 0.8 s at the median and 4.2 s at the 99th percentile.

Not measured: how much the model's answers change from one run to the next, family names, and names in other languages of Peru beyond a few in Quechua.
