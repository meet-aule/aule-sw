# Math answers

How a student's answer to a primary-school number exercise should be judged,
as cases every answer checker in this repository runs against. Each case has
the exercise's answer, the form it asks for (`any`, `simplified`, `mixed`,
`improper`, `integer`), what the student said and the right verdict.

`known` records a verdict a checker gives today that is not the right one, so
the cases document current behaviour and a change in it fails a test:

| Checker | Test |
| --- | --- |
| `aule-core` (`correccion::corregir`) | `engine/crates/aule-core/tests/math_answers.rs` |
| `platform` (`exercise::check`) | `apps/platform/tests/math_answers.rs` |
| `math-check` (`judge`), which is to replace both | `engine/crates/math-check/tests/math_answers.rs` |

`unsupported` means the checker cannot take the exercise's answer or form. When
a test fails it prints the line to write in `known`, or `remove` when the checker
now gives the right verdict. A fix removes the entry; it never edits `verdict` to
match a checker.
