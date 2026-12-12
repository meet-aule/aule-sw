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

`notation` says what a comma and a point mean in `said`, as far as that is
known. It only matters for one mark followed by exactly three digits: 1.250 is
a thousand two hundred and fifty or one and a quarter. Every other number
reads the same in any notation.

| `notation` | A comma | A point | Who writes that way |
| --- | --- | --- | --- |
| `comma` | decimals | thousands | School books in Peru: 1 250,5 or 1.250,5 |
| `point` | thousands | decimals | Prices in Peru (S/ 1,250.50), and the hearing in English |
| `spanish-speech` | decimals | either | The hearing in Spanish |
| none | either | either | Typed text |

Where a mark may be either, the number has two readings and the verdict is
`ambiguous` whenever only one of them is right. Three zeros are the exception:
nobody says or writes a whole number with three zeros for decimals, so 12.000
is twelve thousand.

The hearing in Spanish writes the mark that was said: "uno coma doscientos
cincuenta" comes as `1,250` and "uno punto doscientos cincuenta" as `1.250`.
It also puts a point between thousands, nearly always in numbers of five
digits or more ("doce mil quinientos" comes as `12.500`; smaller ones come as
`1250` or in words), which is why its point may be either. Asking it not to
format its turns does not change how it writes numbers.

The `id` of a case starts with where it came from: `platform-`, `core-` and
`agent-` for the tests each checker already had, `perseus-` for Khan Academy's
numeric input, `solve-`, `stack-` and `numbas-` for rules taken from those
projects' documentation, and `peru-`, `words-`, `notation-` and `help-` for
cases written here.

The `hearing-` cases are what the agent's hearing wrote when a synthetic voice
said a number: 111 phrases (94 in Spanish, 17 in English) said by the voice
provider's library voices and played through `apps/agent/evals/hearing` on
2026-12-07, with AssemblyAI as production sets it. `answer` is the number that
was said, and `said` what was written for it, one case for each different
transcript. `apps/agent/evals/hearing/say.py` makes the clips again.

`known` records a verdict a checker gives today that is not the right one, so
the cases document current behaviour and a change in it fails a test:

| Checker | Test |
| --- | --- |
| `aule-core` (`correccion::corregir`), which the platform no longer calls for a number | `engine/crates/aule-core/tests/math_answers.rs` |
| `math-check` (`judge`) | `engine/crates/math-check/tests/math_answers.rs` |
| `platform-es` and `platform-en` (`exercise::check`: the tutor's exercises, judged by `math-check` in the notation of a session in Spanish or in English) | `apps/platform/tests/math_answers.rs` |
| `platform-engine` (`engine::grade`: the session engine's exercises, read by `math-check` and held to the form the bank asks for) | `apps/platform/src/engine/tests.rs` |

The platform judges a case in the language whose hearing writes numbers in its
notation: `spanish-speech` and `comma` in Spanish, `point` in English, and a
case with no notation in both. Spanish reads a point as either mark, so where
`comma` says a point groups thousands the platform asks which was meant. The
tutor states no exercise in the `improper` or `integer` form, so those cases
are `unsupported` there.

The session engine runs in Spanish: it grades a `spanish-speech` case as said
and a case with no notation as typed, and the other notations are not its
own. Its grading has no verdict for a request for help, which the engine
takes before it grades, or for a number with two readings, which it asks for
again: `dont_know` and `ambiguous` are `unreadable` to it. A form is the
bank's own rule, which takes a mixed number whose part is not simplified and a
whole number where an improper fraction is asked.

`unsupported` means the checker cannot take the exercise's answer or form. When
a test fails it prints the line to write in `known`, or `remove` when the checker
now gives the right verdict. A fix removes the entry; it never edits `verdict` to
match a checker.

Not every turn in these cases reached the two checkers above before: the agent
sent them only an answer written in digits or a plain request for help, and left
the rest to the model. The cases say what the verdict should be once one checker
reads the whole turn.

## Expressions

`expressions.json` holds the same kind of cases for an expression or an
equation typed on the board's keypad, judged as Khan Academy's Perseus
expression widget judges it: each case gives the exercise's answer forms
(`value`, and `form`, `simplify`, `considered` and `message` when they are
not the default), the letters the keypad offers (`keys`), whether a comma
marks decimals in what was typed (`comma`), what was typed and the right
verdict. Besides the verdicts above, `ungraded` means it counts neither way:
it matched a form marked so, or it uses a letter the exercise does not, which
`reason` names (`letter_case`, `other_letter`). `wrong_form` says why too:
`other_form` for the right value not written as the form asks, and
`not_simplified` for one not fully expanded and simplified.

The `perseus-` cases are the tests of Perseus's `scoreExpression`, `kas-`
those of KAS's comparison, and `school-` and `peru-` cases are written here.
`engine/crates/math-check/tests/expressions.rs` runs them.
