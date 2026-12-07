# Lessons

Mistakes that reached production or nearly did, and what now stops each one
from happening again. A lesson without a check is a hope: each row names the
test, the CI step or the script that fails if the mistake comes back. Add a row
when something goes wrong, in the same pull request as its check, and see
the check fail once on purpose (a draft pull request that brings the mistake
back, closed afterwards): a check never seen failing may not work. Each check
below was seen failing on 3 December 2026 (#435).

| When | What happened | Why | What stops it now |
|---|---|---|---|
| 4 to 7 Dec 2026 | A pupil's board said dinosaurs while the drawing and the tutor's voice said balls (AUL-7, fixed in #457). The next day the bank moved to aule-content, and nothing checked that package any more. | This repository's tests read a frozen copy of the bank (`scripts/prepare-test-content.sh`), and aule-content had no CI. | `contenido::validar`, and so `aule-platform check-content`, rejects an exercise with contexts whose picture draws a fixed icon (test `un_ejercicio_con_contextos_no_dibuja_un_icono_fijo` brings the mistake back and sees it fail). aule-content's CI runs that check and the bank's speech tests on its own package. |
| 2 to 3 Dec 2026 | The worker ran the day before's build for a day: alerts and mails without the move to `time`, the age check or the new dependencies. | Only `platform` was deployed; the worker runs the same image and was left as it was. | `infra/server/aule-compose.sh` refuses to start the platform or the worker alone (`test_compose.py`); the server's watch mails when the worker runs another image than the platform, or when a commit of `main` has gone undeployed for more than 24 hours (`infra/watch`). |
| 3 Dec 2026 | Moving from chrono to `time` could have changed the text of every date the playground, the console, the agent and the stored rows read, and nothing would have failed. | SeaORM's `with-json` turns on `time`'s own serde, whose text differs from chrono's, so a date in a `json!` compiles either way. | `src/when.rs` and `aule_core::fecha` write chrono's text, with tests pinned on chrono's real output; `check-dates.sh`, in CI, builds without `time`'s serde for dates, so a date that skips them fails. |
| 3 Dec 2026 | chrono, unmaintained, stays in `Cargo.lock` after it left the code. | Cargo locks optional dependencies named by weak features (`chrono?/serde` in SeaORM, arrow, serde_with) even when none is built. | The audit ignores RUSTSEC-2026-0543 only while CI finds chrono absent from `cargo tree` (`quality.yml`); remove the exception when SeaORM drops those features. |
| 3 Dec 2026 | A pull request said chrono came into the lockfile through `with-json` alone; regenerating the lockfile showed three paths. | An explanation was written before it was tested. | `AGENTS.md`: test a claim about a tool before writing it, or say it is a guess. |
| 2 Dec 2026 | The platform took children from 3 to 19 while the impact assessment and the system card say 6 to 16, and the landing offered preschool. | Each place was written on its own, and nothing compared them. | `families::school_age` and its test; the store's tests compare its pages with the same range. |
| 2 Dec 2026 | GitHub Actions did not start CI for new pull requests during an outage. | `pull_request` events were not delivered. Our own runner (`aule-quality` on aule-server, `infra/runner`) would not have helped: it runs only `quality.yml`, and GitHub hands it its jobs too. | Not a check: start CI by hand with `gh workflow run ci.yml --ref <branch>`, and wait for every check before merging. Editing a pull request's text runs its title check again. |
| 2 Dec 2026 | A pin-project-lite version in the lockfile was yanked by its author after a soundness fix. | Yanked versions keep building from a lockfile. | Code scanning (`cargo audit`) flags it; Dependabot proposes updates weekly with a seven-day cooldown. A maintainer's own security fix may skip the cooldown, said so in the pull request. |

The store's lessons (deploys, the trust center's pages, legal texts' dates)
are in its own `docs/lessons.md`.
