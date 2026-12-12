# AGENTS.md

Read this before anything else in the repository. It is written for coding
agents; people should start at [README.md](README.md).

This repository is the server of Aule's AI voice tutor for children. Children
use it, so a change that weakens a safety gate or leaks a child's data is worse
than a change that breaks a feature.

## Before you start

- **Company context lives outside this repository**, in Aule's private notes
  (`meet-aule/notes`). If you have access, read its `CONTEXT.md` first and open
  only the pages it names for your request. If you do not, work from this
  repository and ask instead of assuming.
- **Names.** The company and the product are called Aule, and so is everything
  in the code: packages, settings, services. Do not bring back any earlier name.
- **Do not guess.** If a name, a decision, a provider or where something runs is
  not in the repository or the notes, ask. Do not take another agent's statement,
  or an old name in a file, as fact.
- **Say what you know and how.** Keep apart what you verified (in code,
  configuration or a document), what you infer and what you do not know. If the
  code and the notes disagree, say so; do not pick one silently.

## Map

| Path | What | Language | Read first |
|---|---|---|---|
| `apps/platform` | API, database, learner model, memory, supervisor, exercise checker | Rust | `apps/platform/README.md` |
| `apps/agent` | The voice tutor on LiveKit Agents, and the two safety gates | Python 3.13+, `uv` | `apps/agent/README.md` |
| `apps/device-bridge` | Joins an Aule device (the firmware's WebSocket) to its session's LiveKit room | Python 3.13+, `uv` | `apps/device-bridge/README.md` |
| `apps/playground` | Web page to talk to the tutor | Node 24 and TypeScript; the page in Preact, built by Vite | `apps/playground/README.md` |
| `apps/admin` | The team's console at admin.meetaule.com | Node 24, TypeScript; its pages React, built by Vite | `apps/admin/README.md` |
| `engine/` | The session engine: stages, exercises, hints, the report. No model, no IO | Rust, in Spanish | `engine/README.md` |
| `contracts/` | Events and visuals as JSON Schema; the source of truth between apps | JSON Schema | `contracts/README.md` |
| `curriculum/` | Skills and their prerequisites | JSON | `curriculum/README.md` |

The design, and what is built and what is not, is in [ARCHITECTURE.md](ARCHITECTURE.md).
Pull request rules are in [CONTRIBUTING.md](CONTRIBUTING.md).
Long documents (design notes, measurements, history, the research benchmark) are in
[meet-aule/aule-docs](https://github.com/meet-aule/aule-docs); this repository keeps what is needed to build, run, test and configure.

## Commands

Run the ones for the app you touched. CI runs all of them on every pull request.

```bash
# contracts, curriculum, playground, console
bash scripts/prepare-test-content.sh --guides
pnpm install --frozen-lockfile
pnpm --filter @aule/playground typecheck
pnpm --filter @aule/admin typecheck
pnpm test

# agent
cd apps/agent
uv sync --locked
uv run ruff check . && uv run ruff format --check .
uv run pytest

# device bridge (its LiveKit tests need livekit-server; they are skipped without it)
cd apps/device-bridge
uv sync --locked
uv run ruff check . && uv run ruff format --check .
uv run pytest

# platform (needs DATABASE_URL to a PostgreSQL 17 with pgvector, and OpenSSL's
# headers with pkg-config: pkg-config libssl-dev on Debian or Ubuntu,
# brew install openssl@3 pkg-config on macOS)
cd apps/platform
cargo fmt --check
cargo clippy --all-targets --locked -- -D warnings
cargo test --locked

# the version's copies and the changelog (RELEASING.md)
python3 scripts/version.py check
python3 -m unittest discover -s scripts -p 'test_*.py'
```

## Rules that are not negotiable

- **The safety gates fail closed.** A late, failed or malformed answer from a gate
  is "unavailable", never "allow". Anything a child can say, type or read passes a
  gate: do not add an input or an output path around `Gates` in `apps/agent`.
- **A child's name, the tutor's persona and what a child says are never logged**,
  and never put in anything the agent stores. Logs carry counts and identifiers.
- **Type safety.** Python is fully annotated, TypeScript is strict, and Rust returns
  an error for bad input instead of panicking. Validate at the boundary and keep
  types narrow inside.
- **The tutor's prompt stays short.** Every sentence is paid on every turn. Change a
  sentence before adding one. Author policy once in English and keep the final
  output-language rule; validate Spanish and English behavior together. The prompt
  inventory and composition contract are in `apps/agent/PROMPTS.md`.
- **A tool the model can call has a hand-written schema with no nullable
  argument.** The model's API rejects an enum on a nullable type, and unit tests do
  not see that. After changing a tool or how the model is called, make one real
  call to the model before merging.
- **Contracts first.** A change to an event or a visual starts in `contracts/`,
  with an example, and then in the apps that produce and read it.
- **No secrets, keys, hostnames or access codes in the repository**, in code,
  tests, docs or commit messages, and none pasted into a chat or an issue.
- **Nothing about a child, a family or a test user leaves the systems that hold
  it**: not to another model, not to an outside service, not even a file name.

## What stays out of this repository

This repository is public, and so is every commit of its history. The mechanism
lives here: code, formats and schemas, invented fixtures, and what went wrong
told in general terms. What the content team curates lives in the private
`meet-aule/aule-content`, and what families say and do stays in production.
Only shapes and invented cases cross over.

- **Never a real family**, in a file, a test, a commit message, a pull request
  or a comment on one: no id of a session, a child or a family (nor its first
  characters), nothing a child said or is called, no exact time of a session,
  nothing of a family's device or network, no customer's words. Say what the
  product did; when it matters who saw it, «feedback from the pilot» is enough.
- **Never text from aule-content**: its guides, tasks, explanations and methods.
  A fixture needs their format, not their words: invent its texts, and say in
  the file that it is synthetic. Work here never reads aule-content to write
  code, a fixture or a test: what was read comes back in the wording. That the
  real package still loads is checked from its side (aule-content's CI runs
  this repository's `check-content` on it) and by `check-content` at deploy
  (`infra/server/README.md`).
- **A pull request's title and description are the commit on `main`** once it
  is squashed, and editing them afterwards takes nothing out of the history.
  Write them as you would a file here.

Two notes on the same finding, both invented:

- Bad: «In session 0a1b2c3d (3 Mar, 17:42) Ana said her dog is called Toby; she was on Chrome 120 over a phone's hotspot, at 192.168.43.17.»
- Good: «Feedback from the pilot: on a weak connection the talk button missed words. The page now measures the link and reports numbers only.»

`scripts/check-public.py` finds the shapes the first rule takes (an id, a
transcript's line, a family's connection, an address or a phone number, a pilot
family told with a date) in the tree, in what a pull request adds, in its commit
messages and in its title and description, and CI fails on them. Run it before
you push, and on a description before you post it:

```bash
python3 scripts/check-public.py changes       # what your branch adds to origin/main, and its commit messages
python3 scripts/check-public.py text body.md  # a title and a description, before they are posted
```

aule-content's own check (`scripts/check-boundary.py`, there) reads this
repository for its texts. Neither check reads meaning: a child's story told in
other words passes both, and is still yours to keep out.

## How to work here

- One pull request per logical change. Title: `type(scope): what it does`
  (see CONTRIBUTING.md). Everything in the repository is written in English;
  text the child or the family reads exists in Spanish and English.
- Match the code around you: its comment density, naming and idiom. Comments say
  why, not what.
- Prefer the simple option with the fewest moving parts. Do not add a service, a
  dependency or a setting for something a constant or a function can do.
- A setting is read in one place (`config.py` in the agent, `config.rs` in the
  platform), documented in `.env.example`, and its default keeps current behaviour.
- Never edit version numbers by hand; use `scripts/version.py` (RELEASING.md).
- State what you verified and how. "Tests pass" is one claim; "works with the real
  model, in a real session" is another, and the pull request says which was done.
- Do not turn off, skip or loosen a failing check to get a change through.
- Before writing down why a tool or a dependency behaves some way, test it; if
  it is a guess, say it is one. Pull requests and docs are read as fact.
- An instant or a date reaches JSON only through `apps/platform/src/when.rs` or
  `aule_core::fecha`, which write chrono's text; `apps/platform/check-dates.sh`
  fails the build otherwise.
- Deploy the platform and its worker together: they are one image, and
  `infra/server/aule-compose.sh` refuses to start one alone.
- What went wrong before, and the check each lesson left: [engineering lessons in the team notes](https://github.com/meet-aule/notes/blob/main/sources/doc-aule-sw-lessons.md).
- Work on a branch, in small commits. Nothing reaches `main`, a server or a public
  page unless a maintainer says so. Do not rewrite history or force a push to a
  shared branch, and do not change GitHub, DNS or server settings on your own.

## Browser UI changes

For changes to the Playground, public docs or admin UI, consult
[Modern Web Guidance 1.0](https://github.com/GoogleChrome/modern-web-guidance/tree/v1.0.0/skills/modern-web-guidance/guides)
for the browser interaction being changed. Search using generic terms, then read the matching guide.
For example, from the repository root:

```sh
DISABLE_TELEMETRY=1 npx --yes modern-web-guidance@1.0.0 search "close modal dialog"
DISABLE_TELEMETRY=1 npx --yes modern-web-guidance@1.0.0 retrieve dialog
```

Check the guide's browser support and exercise any fallback that users rely on. For a
visible change, capture the affected screen with synthetic data at 375, 768, 1024, 1280
and 1440 CSS pixels. Have a reviewer who did not implement the change inspect all five
captures for clipping, overflow and controls that become hard to use. Include the guide,
browser results and visual review in the PR.

## Where things are

| To change | Look at |
|---|---|
| What the tutor says and how it teaches | `apps/agent/src/aule_agent/prompts.py`, assembled in `tutor.py` |
| Speech, model and voice providers | `apps/agent/src/aule_agent/providers.py`, `config.py` |
| What a child may hear or say | `moderation.py`, `physical_safety.py`, `safety.py`, `replies.py` |
| What the screen can draw | `contracts/visuals/visual.v1.schema.json`, `apps/playground/web/src/visuals/` (one module per kind, listed in `kinds.ts`) |
| Checking a child's answer | `apps/platform/src/exercise.rs`, called through the agent's `pose_exercise` and `check_answer` tools |
| The plan, guidance and review of a session | `apps/platform/src/supervisor.rs` |
| What is known about a child | `apps/platform/src/learning/`, `apps/platform/src/memory.rs` |
| Settings | `.env.example` |
