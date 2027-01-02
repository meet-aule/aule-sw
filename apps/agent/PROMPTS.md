# Model instructions

Author instructions in English. Choose the output language separately from the
language of the instructions. Keep student/family data, quoted exercises and
fixed spoken replies in their original language. Translating those would change
what the student said or what the engine intends to say.

## Inventory

Each row names a separate model task. The agent picks the policy for the current turn.
Model names below are source defaults; environment overrides can change routing.

| Function | Source | Default model | Output contract |
|---|---|---|---|
| Spoken tutor | [prompts.py](src/aule_agent/prompts.py), assembled by [tutor.py](src/aule_agent/tutor.py) | Haiku 5.5, thinking disabled (Sonnet 5.5 is also set up) | Final language rule: Peruvian Spanish (`es`) or English (`en`), including screen text; language-practice examples may use the language being learned |
| Guided skill practice | [understand.rs](../platform/src/engine/lesson/understand.rs) and [practice_help.py](src/aule_agent/practice_help.py) | Jev 1.14.0 and Haiku | A gated, unresolved utterance and the stage can request a pause, clarification or help, and choose which of the answers named in it is the final one, or of the options on the screen when it names none. The platform grades that answer. A single tool-free response can reflect the student's words, rephrase the visible example or use the current released clue. The check admits no generated hints. |
| Indirect requests in practice | [practice_help.py](src/aule_agent/practice_help.py) | Jev 1.14.0 | One request with three probabilities can guide a single reply to explain a step, invite a question or give the student time to try |
| Rapport follow-ups and interview asides | [interview.py](src/aule_agent/interview.py) | Same voice model | One brief aside or one conversational follow-up under the selected interview policy. The script owns the assessment and its questions. |
| Session plan | [supervisor::plan](../platform/src/supervisor.rs) | Haiku 5.5, low effort | Structured JSON; internal prose in English |
| Live guidance | [supervisor::watch](../platform/src/supervisor.rs) | Haiku 5.5 | Structured JSON; internal prose in English |
| Session review | [supervisor::review](../platform/src/supervisor.rs) | Haiku 5.5, high effort | Structured JSON; parent summary in the profile language, memories in the language spoken, internal next step in English |
| Tutor reply second reading | [opinion.QUESTION](src/aule_agent/opinion.py) | Haiku 5.5 | Exactly `SAFE` or `UNSAFE` |
| Student input second reading | [opinion.HEARD_QUESTION](src/aule_agent/opinion.py) | Haiku 5.5 | Exactly `ORDINARY` or `CONCERN` |
| Harm told, in words the physical-safety gate would stop or its filter marks, or that moderation takes for talk of abuse | [opinion.TOLD_QUESTION](src/aule_agent/opinion.py) | Haiku 5.5 | Exactly `TOLD` or `OTHER`; unsure is `OTHER` |
| Everyday words moderation took for talk of abuse | [opinion.MISREAD_QUESTION](src/aule_agent/opinion.py) | Haiku 5.5 | Exactly `ORDINARY` or `CONCERN`; unsure is `CONCERN` |

There are also two English structured questions for [physical safety](src/aule_agent/physical_safety.py)
sent to TypeSafe Jev in one request, the gate's own and the filter that marks a turn for a
reading (`TOLD_FILTER`), and two English experiment prompts: the
[pedagogy judge](evals/pedagogy/evaluate.py) and [candidate proposer](evals/pedagogy/autonomous.py).
OpenAI moderation uses a classifier endpoint, without an authored system prompt.
Do not translate classifier labels, JSON keys, enums or tool identifiers.

## Guided first meeting

A meeting uses the same script transport as a lesson. In a meeting,
`converse` selects the local policy for one turn. `rapport` and `t1` answer
a student's aside with `end_session` as their only tool; they never correct
the student or explain a fact. A program that has its own line for a curious
question (`curiosidad`) grants neither; that line is said once in a meeting,
and what a later question tells is read as an answer. `rapport_followup` asks
one question grounded in a story the student just told, or in the one thing
they named in a word or two, and uses no tools. It sees
the question that story answers, and a reply about something only the prompt's
examples name, one that asks for a place of the student's, or one that asks
again what the tutor asked before in the meeting, is not said. The engine
grants at most three in a meeting, and two more while the student is ahead of
the rapport's clock, never for an answer with a disclosure or near what the
family asked to be careful with, and holds its next question until the student
answers. It logs
why a requested follow-up was not granted, by reason only. Its reply ends
with the program's own question marked `reword`, which is said when the
model's is late, rejected or not one question. The worker logs each outcome
(`model`, `late`, `gated`, `failed` or `unusable`), never the words. An
unknown key ends the meeting with a fixed line. `rapport_bridge` words one
acknowledgement, of at most ten in the rapport and eight in the T1, that names
something the student just told about themselves, never a claim of theirs
about the world or Math. It is given what they told without their questions,
has 2.5 seconds including the output gate, uses no tools and must repeat a
word of theirs and none of its examples'; otherwise the program's
acknowledgement, marked `reword`, is said. So it is for a sentence that says a put-down back; the prompt asks for no gendered word and nothing about another person. The worker logs the same outcomes, never the words. Assessment and stage
transitions use scripted lines.

When an answer denies something or speaks of someone else, the engine asks
Jev, with the question it answers, which of the values it names the student
affirms as their own. Without a reading, the program's words decide, and they
skip a value denied or told of someone else.

The model sees only this turn's words, after both input gates (and, for
`rapport_bridge`, the question they answer), plus the
interview policy and the output language. The follow-up has a four-second
deadline including the output gate. The teaching prompt, student profile,
earlier answers, camera and supervisor notes stay outside the request.
[Delivery tests](tests/test_interview.py) inspect both languages, both
placements of the language rule and a simulated voice session.

## Tutor composition

One canonical English policy is shared by both languages. The applicable blocks,
in order, are:

1. Teaching, speech, camera and instruction/data boundaries.
2. Screen rules only with `show`; break rules only with managed breaks; checking
   rules only with `pose_exercise` and `check_answer`.
3. Student context and the initial or late supervisor plan. In free conversation, a learner's
   explicit choice of schoolwork takes precedence over an earlier exercise or plan. In a
   session zero (a child's first session, asked for nothing) the platform adds after them how
   the tutor leads it ([supervisor::SESSION_ZERO](../platform/src/supervisor.rs)): what the
   child asks for at once; otherwise what they like, followed up once, and their school, then
   their level, with no activities to choose from and no time to fill.
   Under each planned skill, when the content package has one, comes what MINEDU's teacher
   guides say of its likely doubts and how to explain them (`supervisor::EXPLANATION_LABEL`),
   quoted in Spanish as guidance to teach with, not to read out (AUL-15). It is per-session
   text, so it travels with the plan and leaves blocks 1–2 unchanged.
   The school's way (AUL-19) is told in the same places. Block 1 has one rule, the same for
   every student: what they told or showed of how their class does a thing comes first, then
   the plan's "How their school teaches" lines; with neither, the tutor asks how their class
   does it, or to see their notebook, before it shows how to do something, and follows that;
   it uses the class's words and offers another way only as a check after theirs. What is one
   student's comes from the platform with this block: their profile names the method their
   guardian chose from a list, with its summary and the words of its classes, and under each
   planned skill comes that method's guide for it (`supervisor::SCHOOL_LABEL`: how to teach
   it, what to draw on the board, what to avoid), before the teacher guides' explanation. For
   the catalog skill the family's topic is, when the plan works on other skills, the same
   comes first (`supervisor::TOPIC_LABEL`). Where nothing is curated the plan says nothing,
   and the rule has the tutor ask. A session the engine runs has no plan to follow, and its
   tutor is still told the method with the profile.
4. Tutor name and family tone preferences, quoted as data; preset tone in English.
5. The latest supervisor guidance, replacing the previous guidance. Like the plan, it does not
   say who wrote it: what the tutor's model reads, it may say to the student.
6. Current [session engine rules](../../engine/crates/aule-core/src/conversacion.rs),
   when the engine permits conversation. Those restrictions govern the current
   stage: for example, screening permits vocabulary clarification but no solving
   hints, and the engine owns its exercise and grading. After them, and only from
   the moment a caring line was said in the session (to a child who may be hurting
   themselves, or telling that someone harms them): one note that something serious
   was said and answered outside this conversation, and that the tutor does not ask
   about it, laugh about it or call it a joke (`safety.AFTER_A_CARING_LINE`). It
   stays until the session ends.
7. When the session requests the progressive board, the screen policy permits one visual step per
   learner turn. The current turn's notes describe the screen's acknowledged
   drawing, tutor mark and selected part. Diagram notes include validated
   geometry and tutor-authored labels previously moderated and confirmed in this room.
   A drawing step may group related objects before the next learner question.
   In free practice, `show(kind=count_objects)` takes one icon and quantity.
   After a capable screen confirms the picture, its localized title is also
   the question that goes through the speech gate.
   Tapping a part makes no model request. Generic
   questions about the selected part get a short, gated explanation derived
   directly from the drawing. In unrestricted practice, fraction drawings include their exact
   reduced values so the tutor can recognize equivalent answers. When one whole is visible and
   the tutor asked what fraction is shaded, a brief equivalent answer can be confirmed by code
   through the same speech gate. The session engine limits this to identification
   during screening or while the engine supplies the hints and turns it off
   during breaks and closing.
8. In a session over the student's exam, one line of where it is (`review.Review.line`):
   the question at hand, whether its right answer has been said, the next one, or that
   none is left. Code follows it: it reads the student's words against the sheet's key,
   and so what the model has checked as their answer, before the checker, which calls no
   answer of the sheet wrong (`Review.passed`),
   takes the checker's word for the one more like it, and goes on when they ask for
   another question or say it was asked already. An exercise that the tutor sets by itself
   once the question is answered comes first: what is written waits until it says that they
   have it, or offers to go on. A reply that asks about another question
   by itself takes it there too (`Review.taken_up`): one made of numbers has them in its own
   operation or order, since a step of the one at hand may have the same. An answer said with
   a doubt counts once the reply takes it («sí, la moda es 14») and says it of what was asked,
   not of a step of it, or says that they are right and puts a later question, which then gives
   way to what comes next. Of two sums with neither chosen code asks which one, and decides
   nothing. Worked out aloud, it is the last value they try and confirm, after a fixed line too.
   Before any reply is said the board has the question at hand, or no drawing when it has none to
   send. A sum or a problem with no
   number of the question is another one's: the line says so and asks the question again in
   that reply. When a right answer is what moves it on, the line asks first for a sentence
   that says so. Words it does not read are never called wrong: an option that ends in a
   letter is read by it («la A»), and any other «a» is the word. An answer such as
   "4n + 2", "4 × 6" or "−6" is read whole ([expressions.py](src/aule_agent/expressions.py)),
   typed or said («cuatro ene más dos», «menos seis»): one that only comes to the same, or an
   option chosen by its place («la B»), is left to the tutor. The number of the key without its
   sign is asked about once («¿6 o menos 6?»). «Nunca», «ninguno» and «nada» are answers when
   they are the key or an option. Of a turn that tries several values, the last one counts.
   So are other words for the same: «3/5 es más grande» where the question asks which is
   greater, «cuatro y medio», «10 mil 500», or «una de cada 5» and «4 a 5» for a fraction.
   Inside a sentence it counts too: with its reason, before a question of theirs or a
   «dale la siguiente», or chosen, «ya cambio a la B». Where the question asks which is
   greater, a long reason is read in clauses ([greater.py](src/aule_agent/greater.py)): the
   option that it says wins is the answer, unless it says so of two or takes it back. A
   value that the clue before it asked for is no wrong answer to the question.
   The line never has the
   key of a question of the sheet. The tutor cannot put a later question, in words or drawn, in the turn that answers
   the one at hand (`Review.skips_ahead`), nor end the session in it unless they asked to
   stop; with that one still open it is told so once in the turn. A reply that goes on about
   a question just answered is not said (`Review.goes_over`): it is asked again once with
   `Review.go_on` among its notes, and then a fixed line is said.
   What is written for a question ([written.py](src/aule_agent/written.py)) is said by code,
   word for word and past the output gate, without asking the model (`Review.follows`): the
   hint for a plainly wrong answer or for "no sé", once each; after the right answer, one
   more like it; after that one, unless the end is near, a mistake for the student to
   correct, and what is right in two of their turns at most. The board has each step before
   its first word, and no drawing still owed for the one before goes up after it. A right
   answer is told right once: code does not say it again when the tutor already has.
   The mistake is wrong on purpose: no check reads it or their answer to it.
   The next question is asked by code too, once they agree to it or ask which it is.
   The line then says only that what comes next is said for the tutor, and has the hints
   given, the one more like it with its answer, or the mistake, and the drawing that is up
   (`Review.beside`), as the platform's notes have those of the sheet. A tap on «Actualizar
   pizarra» leaves the drawing of the step. A reply with a right answer
   they have not said gives way to the hint (`Review.gives_away`), or is asked again once,
   and then a fixed line is said. When they name a question that the session has not got
   («me falta la 9»), and only in that turn, the line says whether they had it right in the
   exam (`review.NOT_IN_IT`). Asked for those they missed with none left, in this session or
   for another, code says so with their numbers (`review.NONE_LEFT`). A card that says it is a
   question of the exam, and is none of the session's, is not drawn (`Review.made_up`).
9. In the reply asked for by «Actualizar pizarra», one note (`board_refresh.NOTE`): put what
   was asked last on the board, or leave it if it is there, and ask the same question again.
   It is asked only when code could not put it up, at most once every 12 seconds, with no
   message of the student's, and in it `check_answer` and `pose_exercise` do nothing.
10. One final output-language rule, on creation and after every update.

An answer the student gives to an open exercise is checked in code once their
turn has passed every input gate. The check is not a block of the prompt: it
joins the conversation after the student's message as the model's own
`check_answer` call and its output, so the language rule stays the last
instruction.

With no exercise open, or while the tutor is off the one that is, what the
student states of their own arithmetic is verified in code the same way
([claims.py](src/aule_agent/claims.py)) and joins the conversation as the same
`check_answer` pair: which of their results are right and which are wrong,
never a result they did not give, never one they put right in the same
turn ("son 54, no, 56"), and never a number they only passed over in a count: the 27 of
«9, 18, 27, 36. son 36, es 3 x 9» is right for 3 × 9 and is not their answer
(`claims._passed_over`). With the exercise open, the platform's verdict is of the
answer alone, and a wrong step of theirs is told after it, in the same output.
Said with the exercise and its working («8 y 8 y 8, 24 fichas. es 3 x 8»), the one result
they give goes to the platform alone, right or wrong (`claims.result_beside_its_working`);
with two results, or a count that ends in another number, nothing is sent for them.
That verdict counts only while the exercise open is the one the tutor asked last
([board_refresh.py](src/aule_agent/board_refresh.py), `left_behind`): once it has asked
another aloud, without posing it, the model's own check reads what code verified of the turn,
or that nothing could check it. Nor is the right result of a step it had just asked sent as
an answer to the whole. A check that could not be made says so, and
that it is no verdict. No sentence of the policy was added for either.

Right sums can still end in a wrong answer: 12 added six times, for 5 rows of 12. When the
tutor asked a plain product or equal groups that code can read
([equal_groups.py](src/aule_agent/equal_groups.py)), the same pair says that the last result
is not what that comes to, without the right one, and no reply may approve it.

Steps joined with one equals sign after another ("6 x 13 = 6 x 10 = 60 y 6 x 3 = 18, 60 + 18
= 78") are read as steps: the first link is never told as a false sum. When they stop before
the result of the whole, the pair says that the last one is not it yet.

A number the student reads off a chart of bars on the board
([bars.py](src/aule_agent/bars.py)), for a bar they name or the one the tutor
just asked about, joins the conversation as the same `check_answer` pair:
right or wrong, and the bar's own number. It is no try at an exercise that is
open. A reply that gives a bar a number it does not have is asked again
(`backing`, `bar_values`). Neither is done once the talk leaves the chart as
drawn (`bars.as_drawn`): after an amount the bars do not explain, or a question
that asks for anything else than a bar's value, until a question names the bar
again. The number they answer with is read however they say it («ah, 7», «llega al 7
jaja»), and it is of the bar asked for: a name after it, in a sentence or a question of
its own, opens the next one («7. ¿y el miércoles?»). «El miércoles 7» and «7 el
miércoles» are Wednesday's. A bar told whole, by its day, its group and its number, is
read after any question about it («¿qué día es esa barra y cuánto marca?», «¿cómo lo
sabes?»), and the group may be the one the tutor just named; not after a story, nor when
another amount was asked («¿cuántas conserva?»). A number alone after «esa barra» is of
no bar. Neither is done while the screen has yet to take a drawing
or to clear one: the question may be about the next chart. No sentence of the policy was
added.

Nor is a bar they misread granted ([granted.py](src/aule_agent/granted.py),
`backing`'s `granted`): told that the 9 is Wednesday's, they say «no, el 9 es del
martes», and a reply with «tienes razón, me equivoqué» is asked again once, with
what the chart has under that name, to look at that bar together and not to answer
a plain no. Given again, only that sentence is left out, and when nothing is left a fixed
line (`look_at_that_bar`) asks what number that bar reaches. In doubt it is said: they
were right, they do not see all of the chart, the name or the number may have been
heard wrong, one bar of the pair has it, or it is about something else.
Their turn is read sentence by sentence, so the sums that follow do not hide it. A
number told as one of the chart's own («el 9 es del martes») is held to the chart
though the talk has left it (`bars.of_the_chart`), unless other bars were imagined or
that bar was given another amount since. In their next turn, and only in that one, when
the tutor asked what that bar reaches (`bars.asks_again`), «esa barra» is the one they
misread, and what comes after their number does not silence it. Not when they had misread
two.

When the tutor asks what a bar would come to with some more or less («si el
Salón A leyera 2 libros más, ¿cuántos leería en total?»), one of the numbers is
only on the board, so no exercise is registered. Code works the sum out from
the bar (`bars.asked_computation`) and the answer joins the conversation as the
same `check_answer` pair, as their own arithmetic does. A question that may ask
for more than that bar is left to the model.

So does the right total of several bars said alone («¿cuánto suman las cinco barras
naranjas, de lunes a viernes?», «son treinta y dos»), by the bars the question names
(`bars.sought`). «De lunes a jueves» takes both ends and all between, and so does
«entre» when it covers the whole chart or the question says how many bars there are.
«Entre el lunes y el jueves» has more readings (with the ends, without them, the ends
alone): a number that is one of those totals is told with the numbers it adds up, as a
right sum that may not answer, and the model knows which it meant. A number that is no
such total is left to the model, and so is a question that asks how much they rose, or
about some of the bars without saying which. One that names two sides («¿por cuánto ganó
el Equipo A al Equipo B?») compares them and is worth no total, whatever its verb. When
no group is named, every word has to be known: «¿cuántas juntó el ganador el jueves?» is
of one of them. «Sumando los dos grupos» and "if you add both groups" are known, and add
them all.

And so does the right difference between two bars («¿cuántas latas más juntó el Equipo A
que el Equipo B el jueves?», «siete latas más»), when the question says «más», «menos» or
«la diferencia» and it is plain which two they are. What they say has to agree with it:
«el Equipo B juntó 7 más» is left to the model, and so is a question that says that the
lower bar has more. Around a total or a difference they may say what they may around the
number of one bar (`bars.comes_to`): «32 jaja», «32. ¿y el otro equipo?».

An answer that code found right has to be told right. Outside a session over
the exam, which has its own rule, a reply that does not say so
(`claims.takes`) is asked again once, with one note before the language rule
(`tutor.SAY_IT_IS_RIGHT`); if the second does not either, a fixed line says it.
A long reply said short (`brief`) keeps the sentence that says whether they were
right, wherever it stands and whoever judged the answer. No sentence of the
policy was added.

A reply that asks nothing gets one short line after it, in code and with no second call
([next_step.py](src/aule_agent/next_step.py)): the next step of where the session is,
never the same twice running, and whether to stop five turns after it was last offered.
Not after a goodbye or comfort, nor to who asks for time, only says thanks or tells
something of their own.

What the model itself said in its last reply is taken out of the next one
([said_again.py](src/aule_agent/said_again.py)), but what it asks and the numbers of it, how
an answer went, what they ask to hear again, and all of it after they told of something else.
With nothing else in it the reply is asked again once (`tutor.SAY_IT_ANEW`), and so is one
that gives who is stuck at the exam's question nothing they have not heard; if the second does
not either, a line of ours asks it in another way (`written.SMALLER`).

What is left of a reply once sentences were taken out of it, by any of these rules, has to
stand by itself ([standing.py](src/aule_agent/standing.py)): one left pointing at what went
(«dime cuál de estos temas quieres retomar») is asked again once (`tutor.SAY_IT_WHOLE`), and
then gives way to the line that goes on. Who says yes to one more exercise, or asks for it, gets
one: a reply that closes instead, or asks what to work on, is asked again with
`tutor.ANOTHER_ONE`. With a question of the exam left and nothing of it to come, a reply that
goes back to that question is asked again for that first, and the line is the one that takes up
what they want. It is one retry in the turn, whichever of these it was for.

A sentence that tells what our check says, or explains the work in the language
that is not the session's, is not said (`unsaid.without_our_notes`). When nothing
else of use is left, the reply is asked again once with `tutor.SAY_IT_TO_THEM`,
and then the fixed line is said. No sentence of the policy was added.

An answer the student gives on the board (`board_answers`), sent with
«Listo» or read with the board at a turn, is checked in code the same way
and joins the conversation as the same `check_answer` pair: what they did
on the drawing and whether it is right, never the answer when it is not.
The `show` tool's description has one sentence on `respond` and `answer`
(`visuals.ANSWER_HELP`), and only with the progressive board. No sentence
of the policy was added.

A sheet of homework the student accepted on their screen
([homework_states](src/aule_agent/homework_states.py)) joins the conversation
as a message of theirs: a fixed line, then the page as a model copied it from
their photo (`homework_sheet.turn_of`), with the photo once, as for «Mira mi
trabajo.». The model that copies has a question of its own
(`homework_sheet.QUESTION`, Haiku 5.5, a fixed JSON shape), and what it wrote
reaches the tutor's model only after the gates read it, as a typed message
does. No sentence of the policy was added, and no note: while a sheet waits
for the student, the tutor's model is told nothing of it.

A computation a reply asks plainly (`answers.asked_computation`: "¿Cuánto es
siete por seis?", not one it proposes or works out itself), or the plainest
story of equal groups (`equal_groups.told_alone`: "Hay 4 mesas con 3 vasos en
cada una. ¿Cuántos vasos hay en total?" is 4 × 3, and no other story is), or how
many are drawn in equal groups (`drawn_groups.asked`: the same question under 6
rows of 3 dots is 6 × 3), or what two prices come to (`prices.asked`: what two
things cost together, or the change of a payment), or the mean of the numbers
told (`means.asked`), or the term asked for of a sequence (`sequences.asked`), with nothing open, no pose of the model's in that step
and no problem of the student's own at hand, is registered in code once the
reply is over, and joins the conversation as the model's own `pose_exercise` call and its
output. The student's answer is then checked in code like any other. No
sentence of the policy was added for it either.

In free talk, what a reply says is held to what the session holds
([backing.py](src/aule_agent/backing.py)): a table of claims, each found by
pattern in Spanish and English and each with the state it needs. A request to
look at, observe or point to something needs a matching drawing on the screen
(a clock for the clock's hands); a fraction told of needs its value drawn,
unless it is the whole or a part its clause speaks of as such («cada parte es un
quinto» over three fifths), always when its clause says it is shaded or eaten,
and what the drawing leaves unshaded or shows when its clause says it is left or
missing («queda un cuarto» and «quedan tres cuartos» over three fourths), the
first alone when it says it is not shaded; an object counted, in
a question of how many there are, are seen or are counted («¿cuántas pelotas
hay?», never a word problem's «¿cuántas necesitas?») or a sentence that tells
the screen, on a screen that pictures objects needs counters that picture it, or
plain ones; a bar told apart by a look («la barra blanca», "the shaded ones") needs a
chart whose bars have it, and none on the board does: the `show` tool's result says how
they are told apart (`depiction.bars`), with the colour the page paints each group in
([colours.py](src/aule_agent/colours.py): a group named after a colour has it, and no other
does); a scale, its marks or grid lines to read a chart
by, told of or asked about («mira la escala», «¿cuánto vale una marca del eje?», «¿de cuánto
en cuánto va?», "each line counts one") need a chart that has them, and a `bar_chart`
writes each number at its bar's end instead, which that result says too, unless the reply
says they are not there, tells what a scale is or speaks of a graph of the student's own;
a division told whole in one sentence, with what each one gets, what was shared out and what
is left over, has to add up ([sharing.py](src/aule_agent/sharing.py)), and its note gives the
numbers that do;
a result of the student's that code found wrong (`claims.slips`), as the first step of «sumé
7+9+12+14 y me salió 34, y 34 entre 2 es 17», is not told to be right in that turn nor while
that work is at hand, by its number, as their sum or with a yes alone, and its note names the
step and never what it comes to. «Menos 6» told after their 6 is another number. Nor is
plain praise said in front of its correction ([praise.py](src/aule_agent/praise.py)): «Muy
bien, Sara: 32 menos 9 es 23, no 21» is said as «Sara, 32 menos 9 es 23, no 21», with no
other request, when code, the platform or the reply itself tells that the number they just
gave is wrong. So is a yes, «Sí, Sara, 2/3 es igual a 8/12, no 6/12» to who said 6/12,
unless it may answer something else they asked. Praise of something of its own stays («muy
bien pensado lo de restar primero»), and praise with no correction after it is asked again
like that yes alone;
a goodbye, the day summed
up or the session said to be over needs the clock to have said the end is near.
The checks stay on after the tutor's own line said while a tool works ("Let me
see.") and when the student asks or says what something looks like: neither
shows work to the camera. Fixed lines say
the goodbyes of the student, the clock and inactivity, and nothing here
touches them. An
unbacked claim is resolved one way for all: when the reply stands without its
sentences and still asks something, they are left out; otherwise the reply is
not said and its step is asked again, with one note before the language rule
(what to draw, with `show` chosen, or that the session goes on). After that,
what is written is said without the unbacked sentences. Once a learner turn,
so never in a loop. The same is said in three sentences of the policy: draw
what they are asked to look at, with its values (screen rules); an interest
names an example's objects and never replaces the topic's own; only the
student or the clock ends the session. No sentence of the policy was added for
the fractions or the objects counted.

What the student asks to see ([depiction.py](src/aule_agent/depiction.py): one
amount as they said it, «dos cuartos», or one object to count on a screen that
pictures objects) is read in code once their turn has passed every input gate,
and only in the clause a request governs («¿y si nos comemos dos tercios?», "now
make them balloons"; never an answer, «¿son tres cuartos?», «tres cuartos, ¿me
explicas?», «no quiero ver dos tercios, ¿ok?»), an object only as the bare noun
phrase that ends the clause of a verb that shows, draws, changes or counts it
(«muéstrame pelotas»; never the student's own, «mis estrellas», nor «las
estrellas del cielo»). Of a drawing already up, only one
of fractions shows an amount, by its value. With a drawing of its kind up, the
turn's first step is asked with `show` chosen, as for a drawing asked for by
name. A drawing made for the request is refused once a turn when it is of
fractions and shows another amount, or does not picture the object, with a tool
output that says so in numbers, kinds and icons; of any other kind it may show
the amount its own way. A reply that speaks of it while the turn can still draw
is asked again once, with a note before the language rule, and is never cut for
it. No sentence of the policy was added.

A chart is held to the days or months its request names in the same way
([groups.py](src/aule_agent/groups.py)): asked for «de lunes a viernes», "from January to
April" or «lunes, martes y jueves», one with a single name under it, or with some of them and
not the rest, is refused with a tool output that names them and what is missing, by the same
once a turn, and the next one goes up as it is. Only a request for a chart is read, and nothing
in doubt: a day named apart or taken out, one or another, the total of them all, a week told of
something else, or more of them than a chart holds.

A table does not take the place of the chart of bars that the student reads
([chart_tables.py](src/aule_agent/chart_tables.py)). «La tabla», said over a chart, is the
chart, and the reply is not asked again to draw one. A table with nothing but the chart's own
numbers is refused, by the same once a turn, with a tool output that says why; it is drawn when
the student asks for one or takes the tutor's offer, and so is one with a gap to fill or with
anything that the chart does not have. The reply after a refusal is said with the chart up, and
is not held for a table again. When the student brought the problem, from homework, a photo or
their own words with a table's numbers, «la tabla» may be theirs, and none of this applies.

Once a table made of the chart's bars is up, the tutor may ask for one that only the chart has.
Code puts that same chart back, with no call to the model, as the reply that asks ends, and
when the student is not writing on the table. A cell the table has, one more row for it, or a
story of the same day leave the table up, and nothing but the model puts a table back.

A student ends a session by asking. A goodbye or a request to stop that is all
of a turn is read by rule ([farewell.py](src/aule_agent/farewell.py)) and
answered with the fixed farewell, with no model. So is one that asks whether they
may leave, «ya me cansé, ¿puedo irme?». With something else beside it, or when they
ask whether they can stop, code asks at once whether they want to stop for today,
before the exam and the model. Any other goodbye inside a longer turn goes
to the model, which has `end_session` for it: a tool with no argument, since
what backs an end is read in code from the student's turn, never told by the
model. Their words say goodbye or ask to stop: the fixed farewell, and the
session closes. They do not: nothing closes, and a fixed line asks
whether they want to stop for today; a yes, read in code too, backs the next
call and no later one. Words that it has just asked them to repeat, read or say
(`next_step.says_back`) are not their goodbye, for code either. One with why they want to is plain, and so is one to the
model's own question when it asked only that. One that is not is asked about
once more, never twice running, and no break is offered until they answer. Either way the call's result joins the conversation
and asks for no reply, so the fixed line is all that is heard, with no line
said while the tool works, and nothing the platform sends is said after it. They are not asked while questions of their exam
are left, in answer to what the tutor asked, with a number or in words (`next_step.answers_it`; «no quiero leer» is no answer),
to their work or to whether it was right, in the turn that asks for one more first («otro y
paramos»), nor once they said no, unless their own words bring it up, as a no to going on does
(`next_step.answer_to_another`), or, with
no question left, the clock said the end is near: the model reads what is
due, and answers them. After an answer it reads `tutor.THEY_ANSWERED`, and with nothing
left of its reply a fixed line goes on, which never says that they were right unless code
knows it. When it does they hear that first, whoever asked and whatever is open: also the right
total of groups that nobody said have as many each («2 cajas con 6 lápices, ¿cuántos hay?»,
`equal_groups.as_of_each`) and what is right of a drawing of the tutor's own over a question
still open (`review.Review.over_its_own`). Of any other answer to either code says nothing.
To a student who brings up leaving, a reply that says that they cannot, or none, gives way to that question. A goodbye the model writes instead, or that the
session or its summary is closed, over or sent already, or an offer to end in words
of its own, is an unbacked claim, asked again with a note that names the tool.
One sentence of the policy says when to call it, the break rule no longer
tells the tutor to answer a request to stop with understanding alone, and in
the turn whose words may say they are leaving, and in that turn alone, one
note before the language rule says so (`tutor.MAY_BE_LEAVING`).

A model that only asks for the end keeps nobody where they are. Who was wrong or at a loss
more than once at the exam's question, with no right step since, hears at once the offer to
leave it, in place of an end called or said (`review.Review.way_out`); and after
`review.STUCK_AFTER` such turns in a row, whatever the model does, they hear a hint they
have not heard, to go by parts, that offer, and then the next question. What answers a
problem that the tutor made up, with other numbers, is no such turn
(`review.Review.answers_another`), and only a right step that the tutor tells as one starts
the count again. Nor is asking to hear the question again, or what its chart gives: code says
it in its own words, after all the data for who asks for them or cannot see them
(`said_again.what_to_hear`, `review.Review.puts_it_again`), and so it does in place of a reply
that gives the answer away to who was neither wrong nor at a loss. After a no to the offer each reply to who is still stuck brings something
new: a hint they have not heard, or what one note of that turn asks for (`tutor.BRINGS`), a
drawing first and then a smaller step; and with `review.OFFER_AGAIN_AFTER` turns gone by, the
offer once more. Who plainly asks to leave the question, or for another one while it is still to
be answered, leaves it in that turn, offered or not (`review.Review._asks_to_leave`). From then
on, and after a yes to the offer, one sentence of the exam's note says which ones they left and to go back only if they ask (`review.Review.unwanted`),
and a reply that goes back, or offers to, is asked again, also once the next ones were solved
(`review.NOT_THAT_ONE`). With nothing of the exam left, the note asks for what they want to
practice (`review.LEFT_TOO`), and a model that insists gives way to a line that takes it up, or,
once they are at it, to one that goes on with what is at hand (`review.Review.practicing`).
A yes to what the tutor's last line offered to do with them, as an example or a drawing
(`next_step.takes_the_offer`), is none to the exam's next question: the exam stays where it was, and that turn's note says to give them that first
(`review.THEY_SAID_YES`). Outside the exam,
the second turn in a row with an end refused ends with a choice between a drawing and other
work (`next_step.WAYS_OUT`), in place of the goodbye. What they choose is done: `show` is
chosen for the first step, or one note of that turn asks for other work, or for more of the
same when they stay with it (`tutor.CHOSEN`), whoever worded the choice, a fixed line or the
model. A model that still ends gives way to what they want to practice, or to a line that
goes on with the same work, and who has chosen is not given the choice again in the next turn.

The engine's [platform adapter](../platform/src/engine/mod.rs) separates its
state/statement as JSON data from its English rules. Its fixed spoken lines are
not model instructions and remain localized. Tone preferences do not gain
authority from their position; the policy explicitly keeps them subordinate.
Quoting data helps distinguish it, but is not a guarantee against prompt injection.

For the prompt cache, the model's client sends the composition in three parts
(`providers.layout`; see the [agent README](README.md)): blocks 1–2 and blocks 3–4
as two marked system blocks, the same byte for byte on every turn and tool step
(3–4 change once, with a late plan), then blocks 5–7, which change between turns,
unmarked: at the end of the system prompt, or with `AULE_NOTES_AFTER_HISTORY` as a
system message after the conversation. Nothing follows them, so the language rule
stays the last instruction. The tutor holds the whole composition as its
instructions, updated on every change, and asks each reply with it as it is then.

## Validation

[test_prompt_delivery.py](tests/test_prompt_delivery.py) runs the real AgentSession,
LiveKit Anthropic plugin and Anthropic SDK with an intercepted HTTP transport.
Sixteen language/screen/checker/break combinations each make five requests:
initial, guidance, late plan, replaced guidance plus engine restrictions, and
cleared engine restrictions. It checks the complete outgoing system text, final
language block, optional tools and preservation/removal of the right rules. In
both languages it also checks that a check made in code reaches the provider as
an assistant `tool_use` and a user `tool_result` after the student's message,
with the system text unchanged.
[test_prompt_prefix.py](tests/test_prompt_prefix.py) repeats those sessions with the
changing blocks in either place and checks that the tools, the rules and the
student's part are sent byte for byte the same while every update arrives with the
language rule last.

The 5,200-character limit of [test_prompt_budget.py](tests/test_prompt_budget.py)
covers the complete static tutor policy, every optional block and the language rule
included; profile, plan, persona, guidance, engine rules, the note after a caring line
and conversation are additional dynamic context, not covered by that limit. Provider context limits and actual
token usage are distinct from this local size guard.

The school's-way rule (AUL-19) has a number of its own on top of that limit,
`SCHOOL_WAY_BUDGET`: 360 characters, for a rule of 355 and its line break.
[test_school_way.py](tests/test_school_way.py) checks that every session carries the rule
once, among the teaching rules and with the language rule still last, that the rules are
byte for byte the same for two students, and that a student's method and plan are in the
student's part, after them.

Supervisor tests inspect each request's system text, tier and final language
contract; engine tests cover screening, simulation, hints, breaks and closure.
Second-reading tests check the exact prompt and fail-closed label parsing, for the
readings of harm told and of a misreading too. The physical-safety question and
thresholds are unchanged, and pinned apart from the filter's.
[test_tutor.py](tests/test_tutor.py) checks that the note after a caring line joins
the notes before the language rule, in both languages, leaves the cached rules and
student part byte for byte, stays for the rest of the session and is in no other one.
[test_backing.py](tests/test_backing.py) checks the table of claims with invented replies,
and that the tutor asks such a reply again once (with `show` chosen for a look, a value or
an object counted that the board does not show), or leaves its unbacked sentences out, with
the line that points to the drawing when nothing is left after one, while the fixed lines of
the student's goodbye and of the clock still play.
[test_depiction.py](tests/test_depiction.py) checks what the student asks to see: the
requests and the answers that are none, the first step asked with `show` chosen, a drawing
refused once a turn, and nothing read with an exercise open, after a stop or with the engine.
[test_groups_asked_for.py](tests/test_groups_asked_for.py) checks the days and months read in
a request, the words that ask for none, and a chart with one of them refused once a turn.
[test_a_misread_bar_is_not_granted.py](tests/test_a_misread_bar_is_not_granted.py) checks
which replies grant a bar the student misread, the doubts in which none is held, and that
the tutor asks such a reply again once and then leaves that sentence out.
[test_a_bar_told_whole.py](tests/test_a_bar_told_whole.py) checks a bar told by its day, its
group and its number after questions that ask for more than its value, and the stories, the
other amounts and the doubts in which none is read.
[test_end_session.py](tests/test_end_session.py) checks `end_session` alone and on whole
sessions through the worker: words that say goodbye close the session with the farewell and
nothing else heard, any other call asks and closes nothing, only a yes to that question
backs a second call, and after a no the model answers them; and that the note of a turn that may be leaving joins that
turn's notes before the language rule and leaves the cached rules and student part as they are.

Passing delivery tests proves which instructions were sent. Real-model synthetic
evaluations are still needed to measure obedience, language, correct tool use and
mathematics. Neither proves learning gains or correctness for every child.

### Experiments

[experiments.py](src/aule_agent/experiments.py) holds scripts that only the team's accounts can
open. Each has fixed first words, one fixed card on the board (the participant attribute
`aule.card`, a visual of `contracts/visuals`) and its own rules in place of `INSTRUCTIONS`, with the
final language rule after them. The model gets no lesson tools, plan or profile, and what it says is
not held to a session (`backing`), since in one of them it is wrong on purpose. In the others, code
verifies the sums the student says (`claims`) and tells the model of a wrong one, for that reply
alone. The call keeps the microphone open: a pause ends each turn, with no button. The input and
output gates judge every turn. The platform writes no plan, advice or review for these sessions.

### Checking the student's own arithmetic word problem

After both input checks, an explicit final numeric answer can trigger the homework verifier.
It receives the question and language. The student's proposed answer stays with the tutor.
Its model is Haiku 5.5 with adaptive thinking at medium effort (`providers.HOMEWORK_MATH_*`), and
a photo of the homework is read by Haiku 5.5 the same way (`homework.py`).
The verifier returns a calculation, a numerical cross-check and a first-step hint.
The platform evaluates the expression using exact rational arithmetic. Disagreement between
the calculation and cross-check leaves the result unresolved. The tutor asks for clarification.
Before a rejection, the tutor requests a fresh reading of the original problem and checks that
both readings give exactly the same value. A disagreement asks the student to clarify the problem.
This check gives no practice credit and is suppressed during diagnostic probes and scripted lessons.

A proposal is the student's own remainder («creo que me quedan 5») or one for the
person in a problem they read out («yo creo que le quedan 5/8», "I think she has
5/8 left"): with «creo que» or "I think", or a closing check («¿verdad?»), and
only for a story of theirs whose two clauses give quantities of the thing
counted. Said as a fact, doubted, or with a second candidate, it stays with the
tutor. After a turn a gate stopped, only a problem whole in the turn is a
proposal: nothing said before that turn is joined to it.
