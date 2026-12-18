# Contributing

## Pull requests

One branch and squash PR per change. Use [conventional titles](.github/workflows/pr-title.yml)
of at most 120 characters. The title and body become [public history](AGENTS.md#what-stays-out-of-this-repository).
Describe behavior, checks and gaps. Distinguish simulations, live calls and device tests.

Include the latest base, resolve review threads and check the current head. Maintainers
may self-review. Agents follow workspace approvals. Never bypass protections, rewrite
shared history or enable auto-merge. Merging publishes images after CI. Deployment
requires separate authorization.

## Required checks

Every PR needs `Software CI`, `Ruff`, `Clippy and RustSec`,
`Workflows, shell scripts and Dockerfiles` and `PR title`. See [CI](.github/workflows/ci.yml)
and [quality](.github/workflows/quality.yml) for commands. If CI never starts, trigger
it for the PR branch. Wait for all required checks to pass on that commit.
The manual runner smoke test is optional.

Test behavior. Explain any source inspection required for privacy, safety or legal checks.
For fixes, describe the regression and add a test that fails without the fix, citing
the PR above it. Docs, wording and server infrastructure are exempt from that test.
Maintainers update the [regression record](https://github.com/meet-aule/notes/blob/main/sources/doc-aule-sw-regressions.md).

## Verifying changes

- For a regression, start with the smallest synthetic input that fails on the base.
  Keep the existing expectations and run the same regression on the fix. For a
  migration or refactor, compare the old and new paths on the same inputs. Review
  each expected difference explicitly. Record a red-to-green command or result in
  the PR.
- When a provider can vary its answer, feed both paths the same scripted reply
  and compare stable facts such as a quota decision and its reason or the events
  a tutor turn emits. Include the failure paths involved in the change, such as a
  timeout, a malformed reply or a retry. Check live integration separately when
  it matters to the change.
- Review the fix through the normal entry point. Check that the test would catch
  a shortcut that only works on the fixture and that assertions still cover the
  behavior the caller relies on.
- After an authorized rollout, verify the running revision and the behavior the
  change targets. A health check covers availability. For changes to a decision,
  check both expected outcomes where they can be exercised safely, using
  synthetic accounts or the two sides of a fixture. For a production issue,
  group observations by the failing step, error code and revision. Use aggregate
  counts and the [repository's data boundary](AGENTS.md#what-stays-out-of-this-repository).
- When review or an incident uncovers a repeatable failure, record the cause and
  the check that caught it in the existing regression record. Put a focused
  regression in the closest test suite when the same mistake can recur. Put
  general guidance where future contributors will look for it.

These practices adapt Anthropic's local reproduction, review and deployment
verification, along with what it learned about catching failures that health
checks missed. [Messages API migration](https://www.anthropic.com/research/migrating-api-to-rust) ·
[Infrastructure postmortem](https://www.anthropic.com/research/a-postmortem-of-three-recent-issues)

## Browser UI changes

Consult [Modern Web Guidance 1.0](https://github.com/GoogleChrome/modern-web-guidance/tree/v1.0.0/skills/modern-web-guidance/guides)
using generic terms. Test browser support and fallbacks. Capture visible changes with
synthetic data at 375, 768, 1024, 1280 and 1440 CSS pixels. A reviewer other than
the implementer checks each width for clipping, overflow and usable controls.
Include the guide, results, captures and review in the PR.

## Engineering lessons

| Change | Check |
|---|---|
| Exercises | Test typed and spoken answers through [recognition and grading](apps/platform/src/engine/bank_answers.rs) together. Match speech, words and drawings in each context. Validate the package with `check-content`. |
| Names or ages | Test disagreement between [name readers](apps/platform/src/names.rs). Align [school_age](apps/platform/src/families.rs) and store limits. |
| Dates | Serialize through `when.rs` or `aule_core::fecha`. Run [check-dates](apps/platform/check-dates.sh). |
| Dependencies | Verify compiled dependencies with `cargo tree` before explaining lockfile entries or audit exceptions. |
| Flaky tests | Isolate randomness and timing. [Repeat tests](.github/workflows/flaky.yml) before changing assertions. |
| Operations | Deploy platform and worker together. Require two successful image reads before comparing them in [smoke tests](infra/server/test_smoke.py) and [monitoring](infra/watch/test_watch.py). |

See [incident history](https://github.com/meet-aule/notes/blob/main/sources/doc-aule-sw-lessons.md)
and [design documents](https://github.com/meet-aule/aule-docs) for background.

## Releases and configuration

Use `scripts/version.py` for [versions and the changelog](RELEASING.md). Pin actions
by commit and images by digest with version comments. Respect the seven-day
dependency cooldown and pnpm provenance and registry checks.

Use GitHub-hosted runners for PRs. Keep shared runners on approved default-branch
workflows. Update [rules](.github/ruleset.json) when renaming checks. Apply
[settings](.github/repository-settings.json) only with authorization after CI passes.
Verify live rules through GitHub's API.
