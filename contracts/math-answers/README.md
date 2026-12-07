# Math answers

How a student's answer to a primary-school number exercise should be judged,
as cases every answer checker in this repository runs against. Each case has
the exercise's answer, the form it asks for (`any`, `simplified`, `mixed`,
`improper`, `integer`), what the student said and the right verdict.

| Verdict | What it means for the student |
| --- | --- |
| `correct` | Right. |
| `wrong_form` | The right value, not the way the exercise asks for it: not simplified, a decimal where it asks for a fraction, or a decimal that cuts short a fraction with no end (0,33 for 1/3). It does not count as a try. |
| `incorrect` | Wrong. |
| `unreadable` | No answer can be made out: no number, two numbers with nothing to say which, a claim denied, digits that are not a number. The tutor asks again and it does not count. |
| `dont_know` | A plain request for help with the exercise, and nothing else. |
| `ambiguous` | The number has two readings and only one is right. The tutor asks which was meant and it does not count. |

`notation` says what a comma and a point mean in `said` when that is known:
`comma` for a decimal comma, as school books in Peru write (1 250,5 or
1.250,5), and `point` for a decimal point, as prices do (S/ 1,250.50). Most
numbers read the same either way. One mark followed by exactly three digits
does not: 1.250 is a thousand two hundred and fifty in one and one and a
quarter in the other. Without `notation` such a number is `ambiguous` whenever
one of its readings is right.

The `id` of a case starts with where it came from: `platform-`, `core-` and
`agent-` for the tests each checker already had, `perseus-` for Khan Academy's
numeric input, `solve-`, `stack-` and `numbas-` for rules taken from those
projects' documentation, and `peru-`, `words-`, `notation-` and `help-` for
cases written here.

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

Not every turn in these cases reached the two checkers above before: the agent
sent them only an answer written in digits or a plain request for help, and left
the rest to the model. The cases say what the verdict should be once one checker
reads the whole turn.
