# Contributing

Long documents (design notes, measurements, history) are in
[meet-aule/aule-docs](https://github.com/meet-aule/aule-docs); a change to one goes there.

## Pull requests

Use a pull request for changes to `main`. The branch must include the latest base
commit, all required checks must pass, and review conversations must be resolved.
The rules apply to administrators too. There is no automatic merge.

GitHub does not require a second reviewer's approval, so a sole maintainer can
merge their own PR after reviewing it. Agents still follow the workspace's human
approval requirements.

## Titles and merge history

Use `type(scope): concrete action and result`; the scope is optional.
Supported types are `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`,
`ci`, `chore`, `style`, and `revert`. Use `!` for a breaking change.

Examples:

- `fix(agent): preserve queued events during reconnect`
- `fix(display): restore the wake hint after reconnecting`
- `ci(actions): update checkout and artifact actions`

The title check enforces the format, a 120-character limit, and rejects obvious
placeholders. The author and reviewer must still verify that the title describes
the actual diff. Editing a title or a description reruns only that workflow, without
rebuilding the application or firmware. It reads the event as JSON, never through a
shell command, and runs one script of the repository on it, `scripts/check-public.py`,
with a read-only token and no secrets.

PRs are squash-merged. The default commit subject is the PR title, and its body is
the PR description. Keep that description focused on the final change and evidence.
Once merged it is public for good, and editing the PR does not change the commit:
[AGENTS.md](AGENTS.md#what-stays-out-of-this-repository) says what must never be in it.

## Releases

The titles decide the next version and what the changelog says about it.
[RELEASING.md](RELEASING.md) says how a release is cut. Never edit a version number
by hand; `scripts/version.py` writes them all.

## Required checks

- `Software CI`: Node contracts/playground/console/curriculum tests, Python tests, Rust
  formatting and tests against PostgreSQL 17 with pgvector, the device bridge against
  LiveKit's server, all five Docker builds,
  the version's copies and the changelog with the tests of `scripts/version.py`,
  and `Public boundary`: no real session in the tree, in what the PR adds or in its
  commit messages (`scripts/check-public.py`).
- `Ruff`: Python lint and formatting.
- `Clippy and RustSec`: Rust lint and the dependency audit.
- `Workflows, shell scripts and Dockerfiles`: actionlint, ShellCheck and Hadolint.
- `PR title`: title format and obvious placeholders, and no real session in the title
  or the description (`scripts/check-public.py text`).

The build gate fails if any prerequisite fails, is cancelled, or is skipped.
Required workflows run on every PR, including documentation and Dependabot changes;
there are no path filters that can leave required checks pending indefinitely.
The manual runner smoke test is not a merge requirement.
PR code runs on GitHub-hosted runners. The shared Aule runner remains limited to
the approved default-branch workflows.

Tests check behaviour, not the code's wording: a refactor that keeps what the code
does must keep them green. A test reads source text only to guard a privacy, safety
or legal rule that running the code cannot show, and says which in a comment
(`apps/playground/README.md`, «How the tests are written»).

A `fix` pull request describes the regression and the check that covers it. Unless
it only changes docs, wording or server infrastructure, include a test that fails
without the fix and names the PR in a comment above it (`Regression: #409, ...`).
Maintainers keep the [regression record](https://github.com/meet-aule/notes/blob/main/sources/doc-aule-sw-regressions.md) in the team notes.

## Dependencies

Actions are pinned to a commit and images to a digest, each with its version in
a comment; Dependabot proposes the updates. Nothing new comes in until it is a
week old: Dependabot waits seven days (`cooldown`), and pnpm will not install a
version younger than that (`minimumReleaseAge`), nor one that lost the
provenance its earlier versions had, nor a dependency from outside the registry.

## GitHub configuration

`.github/ruleset.json` records the intended branch rules, and
`.github/repository-settings.json` records the merge settings. These files are
review material; workflows do not apply administrative settings.

When renaming required checks, update the ruleset at the same time. Apply the
rules only after the checks have run successfully, and verify the active rules
through GitHub's API. Existing PRs must update their base to receive new checks.
