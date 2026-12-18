# Aule

Use the [repository map](README.md#repository-layout) and the affected component's tests.
For company decisions, follow [team notes](https://github.com/meet-aule/notes/blob/main/CONTEXT.md).
Flag conflicts with the code. See [contributing](CONTRIBUTING.md) for checks and review.
For behavior changes, use the [verification guide](CONTRIBUTING.md#verifying-changes).

## What stays out of this repository

Public files, issues, PRs and commits must exclude credentials, private hosts, real user
or session details, and curated content. Keep family data in its original system.
Label synthetic fixtures and build them from public schemas. Validate private
content in `aule-content`.

Run `python3 scripts/check-public.py changes` before pushing. Check the proposed title
and body with `python3 scripts/check-public.py text -`. Check for identifying paraphrases too.

## Product rules

- Pass all child input and output through `Gates`. Errors, timeouts and malformed
  results mean unavailable. The voice agent never logs or stores names, personas
  or speech.
- Keep [prompt policy](apps/agent/PROMPTS.md) brief, in English, with the final
  language rule intact. Test Spanish and English. Use handwritten tool schemas
  without nullable arguments. Test tool or model-call changes live before merging.
- Define events and visuals in [contracts](contracts/README.md) with examples first.
  Validate inputs. Keep Python typed, TypeScript strict and Rust errors recoverable.
- Document settings in `.env.example` and preserve defaults. Write repository text
  in English and family-facing text in Spanish and English.
