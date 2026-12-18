# First-meeting follow-ups

The evaluator builds 10,000 unique fictional utterances in Spanish and
English. `pilot` and `sample` pick evenly spaced subsets. `curated` uses
handwritten examples about stories, troubleshooting and homework. No session
records, recordings, audio providers or student data are used.

Run from `apps/agent` with the configured Claude API credential.

```bash
prompt="$(uv run python -c 'from aule_agent.interview import _FOLLOWUP; print(_FOLLOWUP)')"
uv run python evals/rapport/evaluate.py sample "$prompt" > rapport-sample.jsonl
```

The evaluator records the raw response, whether it has the expected question
shape, latency and a usage-based estimate. Its upper bound is printed before
any calls go out. The shape check cannot tell whether a question is grounded
or holds a child's interest. Review examples directly. The runtime uses the
shortened reply only after the output gate.

The platform's 10,000-case replay covers long answers, short answers, silence,
skips, explicit stops and reconnects. It exercises the real meeting engine and
content without asking a provider for text.

```bash
AULE_RAPPORT_TEST_PACKAGE=/path/to/aule-content/packages/pe-mathematics \
  cargo test --locked --manifest-path apps/platform/Cargo.toml --lib \
  ten_thousand_rapport_sessions -- --ignored --nocapture
```
