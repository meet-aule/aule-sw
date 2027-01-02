"""Where a session that goes over the student's exam stands, kept in code.

Such a session has up to three questions of a finished sheet, one at a time:
the student reaches the right answer, solves one more like it, and the next
question comes. Kept in the model's head, that order was lost: a right answer
was asked for again in other words, a stray «hola» took the tutor back to an
earlier step, and a student who said "you already asked me that" was asked
something else already asked.

So code reads each turn of the student (``Review.heard``) and each answer the
checker found right (``Review.solved``), and tells the model one short line of
where the session is (``Review.line``). It moves on when the answer was
reached and one more was solved, and when the student asks for another question
or says it was asked before. A right sum of another problem is told as that,
and never as the question's answer (``verified``, ``told``), and a reply that
goes on about a question just answered is not said (``goes_over``). The tutor
may go to another question by itself: its reply is read for that too
(``taken_up``), so that the board goes with it.

The right answer is read strictly (``says``): only from words that give it and
say nothing else. A turn this does not read is no wrong answer: nothing is
told of it, and the tutor judges it as before. The line never carries the key
of a question of the sheet, which the tutor's notes have.

What is written for a question (``written``) is said by code, word for word,
in the turn that asks for it (``Review.follows``): a hint, one more like it,
and a mistake for the student to correct. The session is then at that step of
the question (``Review.step``), with its own drawing and its own answer. The
model answers the turns that code does not read, and its reply never has a
right answer that the student has not said (``Review.gives_away``).

Pure: no IO, and nothing here logs.
"""

import json
import re
from collections.abc import Mapping, Sequence, Set
from dataclasses import dataclass, field, replace
from fractions import Fraction
from itertools import chain, pairwise, permutations
from typing import Literal

from . import (
    answers,
    bars,
    board,
    claims,
    expressions,
    greater,
    next_step,
    powers,
    praise,
    said_again,
    visuals,
)
from . import written as texts
from .asking import asks
from .closing import SENTENCE, plain
from .greater import IS_LESS, IS_MORE, TAKES_IT_BACK
from .working import BEGINS, SMALL, Word, comes_to, in_words, numbers_of, went_wrong
from .written import Written, written_from

# The most questions the platform puts in a session, with room to grow.
MAX_QUESTIONS = 10
# After how many turns in a row wrong or at a loss, with no right step, code takes the
# student on: to go by parts, and then to another question (``Review.stuck``).
STUCK_AFTER = 5
# And after how many since they said no to that one they are offered to leave it once more.
OFFER_AGAIN_AFTER = 3


_HAS_A_SIGN = re.compile(r"(?<![\w)] )(?<![\w)])[-−–] ?\d")


@dataclass(frozen=True)
class Question:
    """A question of the sheet: its number there, its words, the options it
    had, if any, its right answer as the sheet writes it and its drawing."""

    number: int
    text: str
    right: str
    options: tuple[str, ...] = ()
    show: Mapping[str, object] | None = None
    # Other ways to say its right answer.
    accepts: tuple[str, ...] = ()
    # What is written for going over it, if anything is.
    written: Written | None = None
    # Whether they answered it in the exam, or said they did not know it.
    answered: bool = True

    @property
    def numbers(self) -> frozenset[str]:
        """Every number of it, its options, its key and its drawing."""
        drawn = json.dumps(self.show, ensure_ascii=False) if self.show else ""
        return _digits(" ; ".join((self.text, *self.options, *self.keys, drawn)), "es")

    @property
    def keys(self) -> tuple[str, ...]:
        return self.right, *self.accepts

    @property
    def names(self) -> tuple[str, ...]:
        """What there is to choose from, as far as it says: its options, its
        key and the bars of its chart."""
        return (*self.options, *self.keys, *(bar.label for bar in bars.of(self.show)))

    @property
    def expression(self) -> expressions.Expression | None:
        """Its right answer, when it is one such as "4n + 2" or "−6"."""
        return self.as_expression(self.right)

    def as_expression(self, answer: str) -> expressions.Expression | None:
        # Beside a number with a sign, one without it is read as strictly.
        signed = any(map(_HAS_A_SIGN.search, (*self.keys, *self.options)))
        return expressions.key(answer, self.text, signed=signed)

    def expressions_in(self, said: str, language: str) -> expressions.Said:
        """Those of a text, with the letters of its key and its options."""
        read = map(self.as_expression, (*self.keys, *self.options))
        letters = frozenset[str]().union(*(one.letters for one in read if one is not None))
        return expressions.read(said, letters, language)


@dataclass(frozen=True)
class Rest:
    """The questions of the sheet that the session has not got, by their
    numbers: those right in the exam, those missed that a session went over
    before, and those left for another one. ``later`` is None when the platform
    does not say: then nobody knows whether any is left."""

    solved: frozenset[int] = frozenset()
    before: frozenset[int] = frozenset()
    later: frozenset[int] | None = None


def rest_from(value: object) -> Rest:
    if not isinstance(value, dict):
        return Rest()
    solved, before, later = (
        frozenset(n for n in numbers if type(n) is int) if isinstance(numbers, list) else None
        for numbers in (value.get("solved"), value.get("before"), value.get("later"))
    )
    return Rest(solved or frozenset(), before or frozenset(), later)


def questions_from(value: object) -> tuple[Question, ...]:
    """The questions the platform sent, in order. None at all when one of them
    is malformed, or from a platform that sends none: the order would be
    wrong, and the tutor's notes have them all the same."""
    if not isinstance(value, list) or len(value) > MAX_QUESTIONS:
        return ()
    read = []
    for item in value:
        if not isinstance(item, dict):
            return ()
        number, text, right = (item.get(key) for key in ("question", "text", "right"))
        options = item.get("options") or []
        if (
            type(number) is not int
            or not isinstance(text, str)
            or not isinstance(right, str)
            or not right.strip()
            or not isinstance(options, list)
            or not all(isinstance(option, str) for option in options)
        ):
            return ()
        show = item.get("show")
        drawn = show if isinstance(show, dict) and not visuals.problems(show) else None
        read.append(
            Question(
                number,
                text,
                right,
                tuple(options),
                drawn,
                written=written_from(item.get("written")),
                answered=item.get("answered") is not False,
            )
        )
    return tuple(read)


# What the turn at hand brought: the right answer, the next question, a sum or
# a problem that is not the question's, or a greeting and nothing else.
News = Literal["", "reached", "next", "aside", "greeting"]
# Where a question is: itself, the one more like it, the mistake the student is
# to correct, and what is right, already said.
Step = Literal["question", "alike", "teach", "truth"]
# What the sheet says of its right answer when the model has it checked: they end on it,
# whatever they worked out before («right»); they say it with another option in play, or
# deny it («either»); or neither is plain, and the checker may only confirm it («unsure»).
Passed = Literal["right", "either", "unsure"]

GREETED = (
    "They only greeted you: greet them in a word and ask again just what you asked last, "
    "nothing from before it."
)
JUST_SOLVED = (
    "They have just solved the one more like it: first say in one short sentence that it is right. "
)
OVER = (
    "The exam questions of this session are over, and any other they missed comes in another "
    "one: never ask which it was, nor ask these again. Unless they want something else, say in "
    "one short line what they can do now and call end_session."
)
# And with none that they missed left for another session.
ALL_OVER = (
    "The exam questions are over, and there is no other that they missed: never offer one, nor "
    "ask these again. Unless they want something else, say in one short line what they can do now "
    "and call end_session."
)
# They said yes to an example, a drawing or the like, before what comes next.
THEY_SAID_YES = (
    " They said yes to what you have just offered them: give them that first, and then go on."
)
# A reply that goes back by itself to a question they left is asked again with this.
NOT_THAT_ONE = (
    "Not that one: they left it, and it comes back only if they ask. Go on with what they asked "
    "for, or with what you were doing, and say nothing of it."
)
# And of the one they left, with nothing of the exam still to come.
LEFT_TOO = " Nor offer the one they left: give them what they want to practice."
MADE_UP = (
    "Not drawn: it says it is a question of the exam, and it is none that you have. Never make one "
    "up. {}"
)
# Said to a student who asks for what they missed, when all of it was gone over.
NONE_LEFT = {
    "es": ("Ya vimos la que fallaste: la {}.", "Ya vimos todas las que fallaste: {}."),
    "en": ("We went over the one you missed: question {}.", "We went over all you missed: {}."),
}
# Two sums of theirs, and neither chosen: «14 por 2 es 28?? o son 16 sumando».
WHICH_OF_THEM = {
    "es": "Me diste dos respuestas. ¿Con cuál te quedas?",
    "en": "You gave me two answers. Which one do you choose?",
}
WHAT_NOW = {"es": "¿Qué quieres practicar ahora?", "en": "What do you want to practice now?"}
# They name a question that the session does not have.
NOT_IN_IT = (
    " They name question {}, which {}: tell them so and {}. You do not have it: never guess what "
    "it says, nor ask them for it."
)
PUT_AGAIN = (
    "Not drawn: this is exam question {}, which is over. Do not ask it again. For what they ask "
    "now, draw one of your own, with other numbers. Only if they asked to see that one again, "
    "send it again as it is."
)
OTHER_NUMBERS = (
    "Not drawn: exam question {} is still open, and these are not its numbers. Send it as it is "
    "in the exam. Only if this is an example of your own, send it again and say that it is one."
)
# Said before asking whether to stop when the last one was just solved: what the
# model writes beside its call to end_session is never said.
SOLVED = {"es": "¡Muy bien, es correcto!", "en": "Well done, that is right!"}
_SAY_SO = (
    "say only that, in one short sentence that has the answer. What comes next is said for you."
)
# Said in place of a reply that went over an answered question twice.
SETTLED = {
    "es": "¡Eso es, esa es la respuesta correcta! ¿Vamos con una parecida?",
    "en": "Yes, that is the right answer! Shall we do one more like it?",
}


@dataclass(frozen=True)
class Review:
    """Where the session is: the question at hand, whether its right answer
    has been said, and what the turn at hand brought."""

    questions: tuple[Question, ...]
    at: int = 0
    reached: bool = False
    news: News = ""
    # What moved it on was an answer found right, which is still to be said.
    right: bool = False
    # The next question was put on the board by code, as the turn asks for it.
    up: bool = False
    # And code asks it too: it comes after a mistake that code said.
    put: bool = False
    # The student was asked whether to stop: what follows is no longer this.
    closed: bool = False
    # The turn at hand asks something, or for help: what answers it may be said.
    wonders: bool = False
    # It has the right answer in it, though code did not read it as given.
    named: bool = False
    # Or something else that may be it, in words code does not read («dos docenas»).
    tried: bool = False
    # Numbers the student worked out from the question's own, and those of
    # another problem they spoke of.
    derived: frozenset[str] = frozenset()
    strays: frozenset[str] = frozenset()
    step: Step = "question"
    # What the turn at hand is, of what is written for the question: a wrong
    # answer (``option``, when it is one of its options), one to the mistake, or
    # that they do not know.
    read: Literal["wrong"] | texts.Answer = ""
    option: str = ""
    # The number of the key, said without its sign: the hearing may have lost it.
    unsigned: str = ""
    # The turn at hand answers it as it was put, or what code said of it, and
    # no step that the tutor asked since (``begun``: it has had a turn).
    fresh: bool = False
    begun: bool = False
    # The turn at hand asks for a reason or for help: a question that only asks
    # whether they are right is answered by saying it.
    doubts: bool = False
    # The question it names, when it is none of these.
    elsewhere: int = 0
    # What it is told when it asks for those they missed, and none is left.
    none_left: str = ""
    # What it is asked when it works out two answers and chooses neither.
    torn: str = ""
    # The hints said, and whether they have said the right answer, in any words.
    given: tuple[str, ...] = ()
    uttered: bool = False
    # How many times they were only asked to go by parts, whether they were ever asked to
    # leave the question, and whether that was the last thing they were asked.
    parts: int = 0
    offered: bool = False
    leaving: bool = False
    # Their turns in a row that answer the question wrong or say that they do not know,
    # with no right step between them, and whether the turn at hand is one. And the wrong
    # answers they gave: one said again to a step that the tutor asked is one more.
    missed: int = 0
    misses: bool = False
    wrongs: frozenset[str] = frozenset()
    # Their turns since they said no to the offer, that one too: 0 when they have not, and
    # fewer after a right step. What the reply to the turn at hand has to bring them then, as
    # they have not heard it, and whether a drawing was ever asked for so.
    stayed: int = 0
    brings: Literal["", "drawing", "step"] = ""
    pictured: bool = False
    # Whether the turn at hand answers a problem that the tutor made up, with other numbers
    # or over a drawing of its own, and whether it is over one.
    answers_another: bool = False
    over_its_own: bool = False
    # Whether the turn at hand says yes to what the tutor had just offered to do with them
    # before it goes on, as an example (``next_step.takes_the_offer``): that comes first.
    takes_offer: bool = False
    # What it only asks to hear again (``said_again.what_to_hear``): the question, with what its
    # chart gives or not, is code's to say, and what was said since, the model's ("it"). And
    # how many times code has said the question again.
    hears: said_again.Hears = ""
    reread: int = 0
    # Whether the tutor has told them that it is right.
    praised: bool = False
    # Their turns after the mistake, and whether one said that it is wrong.
    tries: int = 0
    noticed: bool = False
    # What is right, for the tutor to say before anything else.
    owed: str = ""
    # The tutor asked something of its own since the question was answered, and has
    # not told them that they have it right: what is written waits.
    own: bool = False
    # The questions of the sheet that are not here.
    rest: Rest = Rest()
    # Past the last question, whether they are at what they said they want to do: the tutor
    # has asked them something of it.
    practicing: bool = False
    # The tutor's last words were code's, and how the session was before them.
    coded: bool = False
    before: "Review | None" = field(default=None, compare=False, repr=False)
    # Where the tutor left a question still open to go ahead by itself: it may come back. Not
    # one that they left (``unwanted``), until they ask for it.
    left: "Review | None" = field(default=None, compare=False, repr=False)
    unwanted: bool = False

    @property
    def done(self) -> bool:
        """Whether nothing of the exam is still to come: past its last question, or
        after the turn that gave its right answer with nothing written to follow. The
        one more like it is then the tutor's own, as any other practice is."""
        last = self.reached and self.step == "question" and self.at + 1 == len(self.questions)
        return self._past or (last and self.news != "reached" and not self._goes_on_in_code)

    @property
    def _past(self) -> bool:
        """Past the last question, with nothing more to tell the model of it."""
        return self.closed or self.at >= len(self.questions)

    @property
    def being_answered(self) -> bool:
        """Whether what the turn at hand answers is the exam's: its question, the one like
        it that is written, or the mistake to correct. Not with nothing of it still to come
        (``done``), nor while something the tutor asked of its own waits (``own``). In
        doubt it is: a turn that goes on to the next may have answered the one before, and
        one that was ``left`` open may be back."""
        if self.news == "next":
            return True
        back = self.left is not None and not self.unwanted
        return not (self._past or (not back and (self.done or self.own)))

    @property
    def asked(self) -> Question:
        """What they are to answer: the question at hand, or the one like it."""
        question, alike = self.questions[self.at], self._alike
        if self.step != "alike" or alike is None:
            return question
        return Question(
            question.number, alike.text, alike.right, show=alike.show, accepts=alike.accepts
        )

    @property
    def shown(self) -> tuple[int, Step]:
        """What the board is to have, to tell one drawing's turn from another's."""
        return self.at, self.step

    @property
    def show(self) -> Mapping[str, object] | None:
        """The drawing of the step at hand."""
        teach = self._teach
        if teach is not None and self.step in ("teach", "truth"):
            return teach.show if self.step == "teach" else teach.show_truth
        return self.asked.show

    @property
    def _written(self) -> Written | None:
        return None if self._past else self.questions[self.at].written

    @property
    def _alike(self) -> texts.Alike | None:
        return self._written.alike if self._written else None

    @property
    def _teach(self) -> texts.Teach | None:
        return self._written.teach if self._written else None

    @property
    def _goes_on_in_code(self) -> bool:
        """Whether what comes after its right answer is said by code."""
        return self._alike is not None and self.step != "truth"

    @property
    def _here(self) -> str:
        here = f"exam question {self.questions[self.at].number}"
        return f"the one more like {here}" if self.step == "alike" else here

    def again(self) -> "Review":
        """As a new turn finds it."""
        return replace(
            self,
            news="",
            right=False,
            up=False,
            put=False,
            wonders=False,
            named=False,
            tried=False,
            read="",
            option="",
            unsigned="",
            misses=False,
            brings="",
            answers_another=False,
            over_its_own=False,
            takes_offer=False,
            hears="",
            fresh=False,
            doubts=False,
            elsewhere=0,
            none_left="",
            torn="",
            owed="",
            leaving=False,
            coded=False,
            before=None,
        )

    def heard(
        self,
        words: str,
        since: str,
        language: str,
        *,
        drawn: Mapping[str, object] | None = None,
        to_a_line: bool = False,
        problem: str = "",
        posed: bool = False,
    ) -> "Review":
        """After a turn of the student (``_heard``), with what it asks of the
        questions that the session has not got. ``posed``: the tutor registered
        an exercise since their turn before."""
        words = self._less_the_request(words, language)
        now = replace(self, own=self._asks_its_own(since, language, posed=posed))._heard(
            words, since, language, drawn=drawn, to_a_line=to_a_line, problem=problem
        )
        if now.own and (not now.reached or now.news == "reached"):
            # A step of the question, still open until this turn.
            now = replace(now, own=False)
        if not now.news and now.hears in ("", "it") and next_step.takes_the_offer(words, since):
            # That is what the reply brings them, and nothing else.
            now = replace(now, takes_offer=True, brings="", pictured=self.pictured)
        if now.answers_another:
            # No turn of theirs at the question.
            now = replace(now, stayed=min(now.stayed, self.stayed))
        if self.done and now.done:
            goes_on = now.practicing and not next_step.asks_what_now(since)
            now = replace(now, practicing=goes_on or next_step.gives_work(since))
        if number := now._names_another(words, language):
            return replace(now, elsewhere=number, hears="")
        still_open = not (now.done or now.reached or now.news == "next" or to_a_line)
        if still_open and now.step in ("question", "alike"):
            if _torn_between_sums(words, now.asked, language):
                return replace(now, torn=WHICH_OF_THEM[language])
        # Not over the last one, while it is not answered: that one is left.
        seen = self.done or self.reached or self.step != "question"
        if seen and now._no_other and asks_for_missed(words):
            return replace(now, none_left=now._all_seen(language))
        return now

    def pressed(self, since: str, language: str, *, posed: bool = False) -> "Review":
        """As a turn with no words finds it, an answer sent from the board: only
        whether it is to something the tutor asked of its own (``heard``)."""
        own = self.reached and self._asks_its_own(since, language, posed=posed)
        return replace(self.again(), own=own)

    def _asks_its_own(self, since: str, language: str, *, posed: bool) -> bool:
        """Whether an exercise of the tutor's own still waits for its answer:
        code went on to what is written over a wrong one, and even told it right.
        It does until the tutor says that they have it, or offers to go on."""
        if self.coded or self.step == "teach":
            return False
        asked = [sentence for sentence in SENTENCE.findall(since) if asks(sentence)]
        after = self.questions[self.at + 1 :]
        if asked and after:
            if _names(_tokens(asked[-1], language), after[0].number, next_one=True):
                return False
        offers = [_OFFERS_TO_GO_ON.search(plain(sentence)) is not None for sentence in asked]
        if posed or any(
            _ASKS_ABOUT.search(plain(sentence)) and not _ASKS_WHY.search(_bare(sentence))
            for sentence, offer in zip(asked, offers, strict=True)
            if not offer
        ):
            return True
        return self.own and not _tells_right(since, language) and not any(offers[-1:])

    def puts_its_own(self, said: str, language: str) -> bool:
        """Whether what the tutor has just asked, in the reply ``said``, is an exercise of
        its own, and its answer not the exam's (``being_answered``). The session is where
        that reply left it. Over a question still open it is a step of it."""
        own = self.reached and self._asks_its_own(said, language, posed=False)
        return not replace(self, own=own).being_answered

    @property
    def _no_other(self) -> bool:
        """Whether every question they missed was gone over, here or before."""
        return self.done and self.rest.later is not None and not self.rest.later

    def _all_seen(self, language: str) -> str:
        seen = {question.number for question in self.questions} | self.rest.before
        numbers = [str(number) for number in sorted(seen - self.rest.solved)]
        if not numbers:
            return ""
        one, all_of_them = NONE_LEFT[language]
        if len(numbers) == 1:
            return f"{one.format(numbers[0])} {WHAT_NOW[language]}"
        if language == "es":
            numbers = [f"la {number}" for number in numbers]
        joined = f"{', '.join(numbers[:-1])} {'y' if language == 'es' else 'and'} {numbers[-1]}"
        return f"{all_of_them.format(joined)} {WHAT_NOW[language]}"

    def _names_another(self, words: str, language: str) -> int:
        named = _NAMES_ONE.finditer(" ".join(_tokens(words, language)))
        own = {question.number for question in self.questions}
        # «La 9» may be what they answer.
        answers_it = frozenset[str]() if self.done else _digits(" ; ".join(self.asked.names), "es")
        others = (one[1] or one[2] for one in named)
        return next((int(n) for n in others if int(n) not in own and n not in answers_it), 0)

    def _heard(
        self,
        words: str,
        since: str,
        language: str,
        *,
        drawn: Mapping[str, object] | None = None,
        to_a_line: bool = False,
        problem: str = "",
    ) -> "Review":
        """After a turn of the student. ``since`` is what the tutor said and
        showed after their turn before, and ``drawn`` the drawing up: it may
        have gone on to the next question by itself. ``to_a_line``: the turn
        may answer a fixed line, so no answer to the question is read in it but
        one worked out from its numbers.
        ``problem``: one the turn tells whole."""
        if self.before is not None and not since.strip():
            # They spoke before any of what code had to say: it is still to say.
            return self.before._heard(
                words, since, language, drawn=drawn, to_a_line=to_a_line, problem=problem
            )
        said = _bare(words)
        # To an example that the tutor offered, it is no yes to the next question.
        offered = next_step.takes_the_offer(words, since)
        agreed = not said.startswith("no ") and said != "no" and not _NOT_ANOTHER.search(said)
        agreed = agreed and not offered
        if not self.done and self.step in ("teach", "truth"):
            return self._heard_of_the_mistake(
                words, said, language, agreed, to_a_line, offered=offered
            )
        now = self.again()
        if not self.coded:
            now = now.taken_up(since, language, drawn, proposed=agreed)
        for one in now._left_behind:
            if _asks_back(words, one.asked, language):
                now = replace(now, left=one, unwanted=False)
                break
        if now._past:
            return now
        question = now.asked
        # What the tutor praised as it put this question was the answer before it.
        just_put = self.coded or self.news == "next" or now.at != self.at
        if not (now.reached or just_put) and (
            _confirmed(since, question, language)
            or (
                self.named
                and (
                    _takes_it(since, question, language)
                    or _says_yes_to_it(since, question, language)
                )
            )
        ):
            now = replace(now, reached=True)
        if now.reached and claims.takes(since, question.right, language):
            now = replace(now, praised=True)
        now = replace(now, stayed=now.stayed and now.stayed + 1)
        if not (self.coded or self.misses) and _tells_right(since, language):
            # They had a step of it: praise for a wrong answer is none.
            now = now.has_a_step()
        put_again = self.news == "greeting" and self.fresh
        now = replace(now, fresh=just_put or not self.begun or put_again, begun=True)
        if _GREETING.fullmatch(said):
            return replace(now, news="greeting")
        doubts = _WONDERS.search(said) is not None
        now = replace(now, wonders=doubts, doubts=doubts)
        # «24, otra porfa»: they have answered it, and go on.
        given = not now.reached and any(
            _gives_it(text, question, language)
            for text in (words, _without_another(words, language))
        )
        if given and (not to_a_line or _works_on(words, question, language)):
            return replace(now, reached=True, news="reached")
        if not (now.done or given) and now._asks_to_leave(words, since, language):
            # Not past the one they were just asked whether to go to.
            on_it = self.coded or now.at == self.again().taken_up(since, language, drawn).at
            to_it = replace(now, news="next", put=language == "es", unwanted=True)
            after = now._left(language) if on_it else to_it
            # As after the offer, unless it is what they were just asked.
            owed = texts.LEFT if language == "es" and not self.leaving else ""
            return replace(after, owed=owed, before=replace(self, before=None))
        if self.leaving and not to_a_line and self._takes_leave(words, language):
            return replace(now._left(), before=replace(self, before=None))
        if self.leaving and (_STAYS_ON_IT.match(said) or next_step.stays_with_it(words)):
            now = replace(now, missed=0, stayed=1)
        named = not now.reached and _has_the_key(words, question, language)
        # «Ya te dije que 5 × 6 es 30, entonces…»: they tell it again to go on with it.
        still_open = now.step == "question" and not now.reached
        tells = (
            not now.reached
            and _TOLD_ALREADY.search(said)
            and not _wants_another(said, still_open=still_open)
        )
        # «Ya te dije 3/8»: the same wrong answer, and not that they want to go on.
        again = tells and _TOLD_A_NUMBER.search(said) is not None
        again = again or (
            tells and any(_has_the_key(words, one, language) for one in _others(question))
        )
        again = again or (tells and _another_value(words, question, language) != "")
        again = again or (tells and (named or _sums(words, language)))
        goes_on = asks_to_go_on(said, asking="?" in words, still_open=still_open)
        # «Otra», of the hint that the tutor offers: no other question.
        of_it = still_open and _is_of_an_offer(words, since, language)
        if goes_on and not (offered or again or of_it):
            # Not past the one they were just asked whether to go to.
            return replace(now, news="next") if now.at > self.at else now._next()
        if now.reached and now._goes_on_in_code and not to_a_line and _refuses(said):
            # They were asked whether they want one more like it.
            return now._next()
        now = replace(
            now,
            wonders=now.wonders or "?" in words,
            named=named,
            tried=_may_answer(words, question, language),
            uttered=now.uttered or named or _means_the_key(words, question, language),
        )
        if not now.reached:
            for other in (problem, answers.asked_computation(words, language) or ""):
                if now._stray(other, since, language):
                    return now._aside(other, language)
            # Code's own words are of the question, whatever numbers they have.
            over = not self.coded and now.is_over_its_own(drawn, since, language)
            told = _told_as_it_asked(since, language)
            another = not self.coded and now._is_another(told, language)
            # What code says is written in Spanish only, as the exam is.
            if language == "es":
                put = now.fresh and not (to_a_line or self.leaving)
                if hears := now._asks_to_hear(words, since, put=put):
                    # No try of theirs, however many times they ask. Of something that the
                    # tutor made up since, the model says it.
                    own = (over or another) and not just_put
                    now = replace(now, answers_another=own, over_its_own=own and over)
                    # A no to the offer is one, with it too.
                    stayed = min(now.stayed, self.stayed or 1)
                    return replace(now, hears="it" if own else hears, stayed=stayed)
            if to_a_line:
                return now
            if over:
                return replace(now, answers_another=True, over_its_own=True)
            # What is said to who is stuck is written in Spanish only, as the exam is.
            if language == "es":
                return now._counted(words, since, language, another=another)
            if now._written is not None:
                return now._misread(words, since, language, another=another)
        return now

    def _less_the_request(self, words: str, language: str) -> str:
        """The turn without what asks to hear it again beside an answer: «es 24» is what
        «es 24, ¿me repites la pregunta?» is read as."""
        rest = said_again.without_the_request(words)
        answers_it = answers.mentions_quantity(rest, language) or (
            not self.done and _stems(rest) & _stems(" ; ".join(self.asked.names))
        )
        # «2 a la 8» names no question.
        bare = _bare(powers.written(rest))
        names_one = said_again.names_the_question(rest) or _ONE_BEFORE.search(bare)
        answers_it = answers_it or _A_LETTER.search(bare) is not None
        return rest if answers_it and not names_one else words

    def _asks_to_hear(self, words: str, since: str, *, put: bool) -> said_again.Hears:
        """What a turn that only asks to hear it again wants to hear (``said_again``). "" for
        one that has anything of an answer in it, says that they do not know or asks for
        help, or names another question. With no name it is what the tutor said last: the
        question when it was just ``put``, and not a hint."""
        hears, rest = said_again.what_to_hear(words, since)
        number = self.asked.number
        # «La pregunta 4», «los números de los gatos»: what they ask for, and no answer.
        its_own = rf"; (?:(?:numero )?{number}|(?:de (?:el|l[ao]s?)|del?) [^\W\d]+)\b"
        rest = re.sub(its_own, ";", answers.in_digits(rest, "es")[0])
        if (
            not hears
            or answers.mentions_quantity(rest, "es")
            or any(
                one.search(rest) for one in (_AT_A_LOSS, _WONDERS, _ONE_BEFORE, _THINKS, _A_LETTER)
            )
            or _stems(rest) & _stems(" ; ".join(self.asked.names))
        ):
            return ""
        if hears == "data" and said_again.data_of(self.asked.show) is None:
            # What only the model can tell, but for the question.
            return "question" if said_again.names_the_question(words) else "it"
        hint = any(hint in since for hint in self.given)
        return "question" if hears == "it" and put and not hint else hears

    def _counted(self, words: str, since: str, language: str, *, another: bool) -> "Review":
        """With what of the question the turn gets wrong (``_misread``), counted among
        those in a row. Once they were offered to leave it, another answer than theirs
        before is one more try, and does not count. Nor does what answers a problem that the
        tutor made up (``another``), unless it is the same as before."""
        now = self._misread(words, since, language, another=another)
        told = _told_as_it_asked(since, language)
        answer, lost = now.option or now.unsigned, False
        if now.read == "wrong":
            answer = answer or _another_value(words, self.asked, language)
        elif not now.read:
            # «3/8, no entiendo», and not «no sé, ¿4?», which may be the step asked.
            clauses = _CLAUSE.split(words)
            kept = [one for one in clauses if not _AT_A_LOSS.fullmatch(_bare(one))]
            lost = kept != clauses
            rest = ", ".join(kept).strip(" ,") if lost else words
            # To «¿cuántas tajadas hay?», the same «3/8» as before. Not what answers it: to
            # «¿cuánto es 4 + 6?», the 10 they had got.
            said = self._misread(rest, "", language).option
            value = "" if said else _another_value(rest, self.asked, language)
            if (another or value) and _may_come_of(said or value, told):
                said = value = ""
            said = said or value
            answer = said if lost or said in self.wrongs else ""
            lost = lost and not (rest and answers.mentions_quantity(rest, language))
        again = not answer or answer in self.wrongs
        misses = bool(now.read or answer or lost) and (again or not self.offered)
        wrongs = self.wrongs | {answer} if answer else self.wrongs
        now = replace(now, answers_another=another and not misses)
        now = replace(now, misses=misses, missed=self.missed + misses, wrongs=wrongs)
        if not now._is_to_hear_more or now._unheard[1]:
            return now
        return replace(now, brings="step" if now.pictured else "drawing", pictured=True)

    def has_a_step(self) -> "Review":
        """After a right step, told as such: they are not stuck at the question."""
        return replace(self, missed=0, stayed=min(self.stayed, 2))

    @property
    def _is_to_hear_more(self) -> bool:
        """Whether the turn at hand is of who said no to leaving the question and is as
        stuck as before, or says that no: what they hear next is something new."""
        stuck = self.misses or self.stayed == 1
        return self.stayed > 0 and stuck and not (self.reached or self.answers_another)

    def _is_another(self, told: frozenset[str], language: str) -> bool:
        """Whether what the tutor asked last, with the numbers ``told``, is a problem of its
        own: some are not of the question. «Vamos con otra parecida: 3 cajas con 2 lápices.
        ¿Cuántos hay?». Not the question told again, with all that it gives, nor what they
        had answered."""
        question, gives = self.asked, _digits(self.asked.text, language)
        known = question.numbers | self.derived | _digits(" ; ".join(self.wrongs), language)
        again = not question.numbers or (gives and gives <= told)
        return not again and not told <= known | {"1"}

    def is_over_its_own(
        self, drawn: Mapping[str, object] | None, since: str, language: str
    ) -> bool:
        """Whether what the tutor asked last is of ``drawn``, the drawing up, and that one is
        of a problem of its own: neither the question's nor one that helps with it. Its
        numbers may all be the question's too, so what was said does not tell it. Not when
        the tutor goes back to the question with that drawing still up."""
        if drawn is None:
            return False
        sheets = self.questions[self.at]
        if dict(drawn) in _written_drawings(sheets) or any(
            _is_put_by(drawn, question, language) or self._helps(drawn, question, language)
            for question in (self.asked, sheets)
        ):
            return False
        over = Question(0, visuals.text_of(dict(drawn)), "")
        return not _goes_back_to(since, self.asked, over, language, next_one=False)

    def _helps(self, drawn: Mapping[str, object], question: Question, language: str) -> bool:
        """Whether a drawing that is not the question's helps with it: some bars of its
        chart, or its numbers put in another way. A chart, a table or a card that is mostly
        about other things does not, and any other kind is taken as a help."""
        own, up = bars.of(question.show), bars.of(drawn)
        if own and up:
            return all(any(_is_the_bar(bar, one, language) for one in own) for bar in up)
        if drawn.get("kind") in _TELLS:
            about = " ; ".join((question.text, *question.names))
            words, known = (
                {answers.stem(word) for word in _of_its_own(_tokens(text, language))}
                for text in (visuals.text_of(dict(drawn)), about)
            )
            if 2 * len(words & known) < len(words):
                return False
        elif drawn.get("kind") not in _GROUPS or (
            # The «6/8» that is the «3/4» of the question.
            board.fractions_up({"lines": [question.text]}, language)
            & board.fractions_up(drawn, language)
        ):
            return True
        return not self._is_another(frozenset(board.numbers_up(drawn, language)), language)

    def _misread(self, words: str, since: str, language: str, *, another: bool = False) -> "Review":
        """With the wrong answer the turn plainly gives, or that it says they
        do not know. A number that answers a step the tutor asked is neither."""
        question = self.asked
        lost = answers.to_check(words, "", language).kind == "help"
        if lost or _AT_A_LOSS.fullmatch(_bare(words)):
            return replace(self, read="unknown")
        step = another or _asks_a_step(since, question, language)
        if step:
            return self
        unsigned = _without_its_sign(words, question, language)
        reasoned = _reasoned(words, question, language)
        for option in question.options:
            wrong = replace(question, right=option, accepts=())
            if option in question.keys or not says(words, wrong, language):
                continue
            if reasoned is None or reasoned.leaves(wrong):
                return replace(self, read="wrong", option=option, unsigned=unsigned)
        if reasoned and reasoned.concludes and reasoned.option not in question.keys:
            chosen = reasoned.option if reasoned.option in question.options else ""
            return replace(self, read="wrong", option=chosen)
        if unsigned:
            return replace(self, read="wrong", unsigned=unsigned)
        # Of two to compare, another number that wins is of the reason: «el 15 gana».
        said = _tokens(words, language)
        reasons = reasoned is not None and not (IS_MORE | IS_LESS).isdisjoint(said)
        value = "" if reasons else _another_value(words, question, language)
        if value and (self.fresh or step is False):
            return replace(self, read="wrong")
        return self

    def _heard_of_the_mistake(
        self,
        words: str,
        said: str,
        language: str,
        agreed: bool,
        to_a_line: bool,
        *,
        offered: bool = False,
    ) -> "Review":
        """After a turn of the student with the mistake, or what is right, said."""
        now, teach = self.again(), self._teach
        if teach is None or _GREETING.fullmatch(said):
            return replace(now, news="greeting")
        now = replace(now, wonders="?" in words or _WONDERS.search(said) is not None)
        after = replace(now._next(), put=True, before=replace(self, before=None))
        another = _wants_another(said) and not offered
        if another or _leaves_this_one(words, self.asked, language):
            return replace(after, owed=teach.truth if self.step == "teach" else "")
        if self.step == "truth":
            # Whatever they say to «¿vamos con la pregunta 5?», but a no, a doubt or what
            # answers something else that the tutor asked or offered.
            goes = agreed and not now.wonders and not self.own
            goes = goes or (not after.done and _asks_which(words, after.asked.number, language))
            goes = goes and (after.done or not self._names_another(words, language))
            return after if goes and not to_a_line else now
        if to_a_line or offered:
            return now
        rights = (teach.right, *teach.accepts)
        # The one it has wrong may be the letter: it is a capital where it is written.
        capital = _CAPITAL_A.search(f"{teach.says} {teach.truth}")
        names = (*rights, *(("A",) if capital else ()))
        says, truth, tokens = (
            _tokens(_lettered(text, names, language), language)
            for text in (teach.says, teach.truth, words)
        )
        about = Question(0, "", teach.right, (teach.says,), accepts=teach.accepts)
        # «Una», alone, is how many.
        named = [_name_of(right, rights, language) or ["1"] for right in rights]
        for number in dict.fromkeys(_numbers([*chain(*named), *says])):
            # «2 de 11», «cuatro y medio»
            line = " ".join(token.replace(" ", "_") for token in tokens)
            tokens = _in_one(line, [number], about)
        mistake = texts.Mistake.of(says, truth, named)
        if (tag := _TAG.search(" ".join(tokens))) and re.search(r"\bno\b", tag["tag"]):
            # «Sí, está bien, ¿no?» denies nothing.
            tokens = _untagged(tokens)
            said = " ".join(token for token in tokens if token not in _MARKS)
        orders = [texts.by_its_order(tokens, says, right) for right in named]
        orders = [order for order in orders if order is not None]
        read = orders[0] if orders else texts.answer_to(said, tokens, mistake)
        if read == "corrects" and (below := _only_below_zero(words, about, language)):
            # «Menos 5» is no 5.
            wrong = below <= _worths(teach.says, about, language)
            read = "agrees" if wrong else "denies"
        if given := _expression_given(words, about, language):
            # Two of them may have the same numbers and letters: 4n + 2, 4(n + 2).
            if given[0].form in {one.form for one in map(about.as_expression, rights) if one}:
                read = "corrects"
            elif given[0].form in expressions.forms(about.expressions_in(teach.says, language)):
                read = "agrees"
            elif read == "corrects":
                read = "denies"
        return replace(now, tries=self.tries + 1, read=read)

    def follows(self, *, hurry: bool, stepping: bool = False) -> tuple["Review", str]:
        """What code says to the turn, from what is written for the question,
        and where the session is once it is said. "" leaves the turn to the
        model. ``hurry``: little time is left, and no mistake is begun.
        ``stepping``: the turn answers a step that the tutor asked."""
        alike, teach = self._alike, self._teach
        if self.none_left and not self.right:
            return self._after_code(self), f"{self.owed} {self.none_left}".strip()
        if self.torn:
            return self._after_code(self), self.torn
        if self.put and not self.done:
            # Worded by the model it came late, in other words, or not that day.
            return replace(self._after_code(self), before=self.before), self._puts_it
        if self.hears:
            return self.puts_it_again() if self.hears != "it" else (self, "")
        if self.takes_offer:
            return self, ""
        if self._is_to_hear_more and not hurry:
            hinted, hint = self._unheard
            if not hint and self.stayed > OFFER_AGAIN_AFTER + 1 and self.missed > 1:
                return self._offers_to_leave()
            return (hinted, hint) if hint else (self, "")
        if self.misses and self.missed >= STUCK_AFTER and not hurry:
            hinted, hint = self.hinted()
            return (hinted, hint) if hint else self.stuck()
        if self.done or self._written is None or self.step == "truth":
            return self, ""
        if self.step == "teach":
            return self._corrected(teach) if teach is not None else (self, "")
        if self.reached:
            if alike is None or self.doubts or self.own or self.news == "greeting":
                return self, ""
            # Told once: a reply to a doubt, or a line of before, may have said it.
            right = () if self.praised else (self._varied(texts.RIGHT),)
            if self.step == "question":
                another = self._varied(texts.ANOTHER)
                return self._goes_to_step("alike"), " ".join((*right, another, alike.text))
            if teach is None or hurry:
                return replace(self._next(), right=not self.praised), ""
            teach_me = self._varied(texts.TEACH_ME)
            return self._goes_to_step("teach"), " ".join((*right, teach_me, teach.says))
        return self.hinted() if self.read and (self.fresh or not stepping) else (self, "")

    def puts_it_again(self) -> tuple["Review", str]:
        """With the question said again in its own words. Who asks for its data, or cannot see
        them, hears first all that its chart gives, and after it all its options. It counts
        for nothing else that code has to say."""
        question, whole = self.asked, self.hears == "data"
        words = [texts.AGAIN[self.reread % len(texts.AGAIN)].format(question.text.strip())]
        if whole and (data := said_again.data_of(question.show)):
            words.insert(0, texts.DATA.format(data))
        if whole and question.options:
            words.append(texts.OPTIONS.format("; ".join(question.options)))
        return self._after_code(replace(self, reread=self.reread + 1)), " ".join(words)

    @property
    def struggles(self) -> bool:
        """Whether they were wrong or at a loss at the question, or said no to leaving it."""
        return bool(self.missed or self.read or self.stayed)

    def hinted(self) -> tuple["Review", str]:
        """With the hint the turn calls for: the option's own, else the general
        one. "" once it was said, and for a question the turn only goes to."""
        written, alike = self._written, self._alike
        if written is None or self.reached or self.news == "next":
            return self, ""
        general = alike.hint if self.step == "alike" and alike is not None else written.hint
        hint = written.hints.get(self.option, general) if self.option else general
        if self.unsigned and (sign := texts.SIGN.format(self.unsigned)) not in self.given:
            hint = sign
        if not hint or hint in self.given:
            return self, ""
        return self._after_code(replace(self, given=(*self.given, hint))), hint

    @property
    def _unheard(self) -> tuple["Review", str]:
        """With a hint that they have not heard: of their answer, or of the question."""
        own = self.hinted()
        return own if own[1] else replace(self, option="", unsigned="").hinted()

    def stuck(self) -> tuple["Review", str]:
        """What is said to who was wrong or at a loss ``STUCK_AFTER`` turns in a row, or in
        place of a reply of theirs that gave the answer away twice, and where the session is: a
        hint they have not heard, to go by parts, an offer to leave the question, and then
        the next one. Who goes on with it, and is not at the same wrong answer nor at a
        loss, is asked to go by parts once more. Who said no to the offer is not taken off
        the question: they are asked about it in other ways (``texts.SMALLER``), and
        offered to leave it again after ``OFFER_AGAIN_AFTER`` turns."""
        follows, hint = replace(self, option="", unsigned="").hinted()
        if hint:
            return follows, hint
        once_more = self.offered and not self.stayed and self.parts == 1 and not self.read
        if not self.parts or once_more:
            return replace(self, parts=self.parts + 1), texts.IN_PARTS
        if self.stayed > OFFER_AGAIN_AFTER + 1:
            return self._offers_to_leave()
        if self.stayed:
            return self._asked_smaller()
        if not self.offered:
            return self.way_out()
        after, words = self._left().follows(hurry=False)
        return replace(after, before=self), f"{texts.LEFT} {words}"

    def anew(self) -> tuple["Review", str]:
        """What is said in place of a reply with nothing new for who is stuck: the same as
        ``stuck``, but nobody is taken off the question in a turn that is no miss, as a yes
        to what they were asked about it."""
        if self.misses or self.stayed or not self.offered:
            return self.stuck()
        follows, hint = replace(self, option="", unsigned="").hinted()
        return (follows, hint) if hint else self._asked_smaller()

    def _asked_smaller(self) -> tuple["Review", str]:
        """The question, asked about in another way than the last time."""
        smaller = texts.SMALLER[(self.parts - 1) % len(texts.SMALLER)]
        return replace(self, parts=self.parts + 1), smaller

    @property
    def going_nowhere(self) -> bool:
        """Whether they were wrong or at a loss more than once with no right step since: an
        end that only the model wants then gives way to ``way_out``. Not in a turn that
        answers something else, or asks to hear it again."""
        stuck = self.missed > 1 or (self.stayed > 1 and self.misses)
        return stuck and not (self.reached or self.answers_another or self.hears)

    @property
    def needs_news(self) -> bool:
        """Whether they are stuck at the question, so that nothing already said takes them on."""
        is_open = not (self.done or self.reached) and self.step in ("question", "alike")
        elsewhere = self.answers_another or self.hears
        return is_open and (self.missed > 1 or self.stayed > 0) and not elsewhere

    def way_out(self) -> tuple["Review", str]:
        """The offer to leave the question, ahead of any other line, and what follows it
        once it was made (``stuck``). The same again is then no try, and they go on."""
        return self.stuck() if self.offered else self._offers_to_leave()

    def _offers_to_leave(self) -> tuple["Review", str]:
        """The offer, in other words to who said no to it."""
        missed, parts = max(self.missed, STUCK_AFTER), max(self.parts, 1)
        now = replace(self._after_code(self), offered=True, leaving=True, stayed=0)
        after = self.questions[self.at + 1 :]
        then = f"la pregunta {after[0].number}" if after else "otra cosa"
        offer = texts.LEAVE_IT_NOW if self.stayed else texts.LEAVE_IT
        return replace(now, missed=missed, parts=parts), offer.format(then)

    def _takes_leave(self, words: str, language: str) -> bool:
        """Whether they agree to leave the question at hand, as they were just asked. A no
        with what they want in its place is none: «no, quiero seguir con esta»."""
        said, after = _bare(words), self.questions[self.at + 1 :]
        return (
            next_step.agrees(words)
            or _LEAVES_IT.search(said) is not None
            or asks_to_go_on(said, asking="?" in words, still_open=True)
            or bool(after and _asks_which(words, after[0].number, language))
        )

    def _asks_to_leave(self, words: str, since: str, language: str) -> bool:
        """Whether they ask to leave the question at hand, or for another one while it is
        still to be answered: not in a turn that may answer it, nor when the tutor asks whether
        to go on after saying that they have it."""
        if _is_of_an_offer(words, since, language):
            return False
        if _leaves_this_one(words, self.asked, language):
            return True
        if self.step != "question" or self.reached or _has_the_key(words, self.asked, language):
            return False
        if next_step.chooses(words, since, language) == "other":
            return True
        rest = _without_another(words, language)
        answers_it = answers.mentions_quantity(rest, language) or (
            _stems(rest) & _stems(" ; ".join(self.asked.names))
        )
        has_it = _tells_right(since, language) and _OFFERS_TO_GO_ON.search(plain(since))
        return rest != words and not (answers_it or has_it or _IS_AT_IT.search(_bare(words)))

    @property
    def _left_behind(self) -> tuple["Review", ...]:
        """The questions they left, the last one first: the tutor goes back to none."""
        behind, at = list[Review](), self
        while at.left is not None:
            if at.unwanted:
                behind.append(at.left)
            at = at.left
        return tuple(behind)

    def _left(self, language: str = "es") -> "Review":
        """Past the question at hand, left still open, with the next one for code to put, or
        what they want to do instead for it to ask. It is put in Spanish only, as the exam
        is: in English the model puts it."""
        after = self._next()
        if self.step == "question" and not self.reached:
            after = replace(after, left=self, unwanted=True)
        if after._past:
            return replace(after, none_left=WHAT_NOW[language])
        return replace(after, put=language == "es")

    def _corrected(self, teach: texts.Teach) -> tuple["Review", str]:
        """What answers their answer to the mistake: at their second one, or
        once it is corrected, what is right, whatever they said."""
        if self.tries > 1 or self.read == "corrects":
            # A reason that defends the mistake takes back their no.
            saw_it = self.read in ("corrects", "denies") or (self.noticed and self.read != "agrees")
            lead = self._varied(texts.THANKS) if saw_it else texts.MINE
            return self._goes_to_step("truth"), f"{lead} {self.owes_and_goes_on}"
        if self.read == "denies":
            return self._after_code(replace(self, noticed=True)), texts.WHY
        if self.read in ("agrees", "unknown"):
            return self._after_code(self), f"{texts.DOUBT} {teach.asks}"
        return self, ""

    @property
    def _puts_it(self) -> str:
        """The question at hand as code asks it: like the greeting the first
        one, with its words read when the board does not have them."""
        question = self.asked
        board = _bare(visuals.text_of(dict(question.show))) if question.show else ""
        look = texts.LOOK if question.show else texts.NOW
        read = "" if _bare(question.text) in board else question.text.strip()
        ask = texts.THOUGHT if question.answered else texts.START
        return " ".join(filter(None, (self.owed, look.format(question.number), read, ask)))

    def _varied(self, ways: tuple[str, ...]) -> str:
        """One of the ways to say it, another at the next step and question."""
        return ways[(self.at + (self.step == "alike")) % len(ways)]

    def _after_code(self, now: "Review") -> "Review":
        """``now`` as it is once code's words are said."""
        return replace(now.again(), begun=True, coded=True, before=self)

    def _goes_to_step(self, step: Step) -> "Review":
        now = replace(self._at(self.at), step=step, reached=step != "alike")
        return self._after_code(now)

    @property
    def owes(self) -> str:
        """What is right, while only the mistake was said. "" when nothing is due."""
        teach = self._teach
        return teach.truth if teach is not None and self.step == "teach" else ""

    @property
    def owes_and_goes_on(self) -> str:
        """The same, with the question that code asks after it. "" when nothing is due."""
        after = self.questions[self.at + 1 :]
        then = texts.GO_ON.format(after[0].number) if after else texts.CLEAR
        return f"{self.owes} {then}" if self.owes else ""

    def comes_next(
        self, said: str, language: str
    ) -> tuple[Literal["open", "alike", "next", "over"], int] | None:
        """What follows ``said``, a reply of the model's that asks nothing (``next_step``),
        with the number of the question it goes to. None where code asked them something
        else, as whether its mistake is right."""
        if self.news == "greeting" or self.step == "teach":
            return None
        if self.step == "truth" and self.at + 1 < len(self.questions):
            return "next", self.questions[self.at + 1].number
        if self.done or self.step == "truth":
            return "over", 0
        if self.reached:
            return "alike", 0
        if self.news == "next" and not self.goes_on_with_it(said, language):
            return "next", self.questions[self.at].number
        return "open", 0

    def without_mistakes(self, said: str) -> str:
        """A line of the tutor's, less the mistakes it said on purpose."""
        for question in self.questions:
            if question.written is not None and question.written.teach is not None:
                said = said.replace(question.written.teach.says, " ")
        return said

    @property
    def keep_it(self) -> str:
        """The note with which a reply that ``gives_away`` the answer is asked again."""
        return (
            f"Not yet: your reply says the answer of {self._here}, and they have not said it. "
            "Ask them for one smaller step, with no word of the answer."
        )

    def ended_too_soon(self) -> "Review":
        """After a fixed line was said in place of an end asked twice, with
        something still due: what is right, or that their answer is."""
        if self.owes:
            return self._goes_to_step("truth")
        return replace(self, reached=True) if self._goes_on_in_code else self

    def gives_away(self, reply: str, language: str) -> bool:
        """Whether the model's reply has the right answer, which the student
        has not said and the question does not give. Naming every option does
        not, nor does the number of a question, nor saying that what they
        tried is right. Only with something written for it, which can take its
        place."""
        if self._written is None or self.reached or self.uttered:
            return False
        if self.tried and not self.read and self.confirmed_by(reply, language) is not self:
            return False
        question = self.asked
        tokens, given = (
            _none(_tokens(_lettered(text, question.names, language), language))
            for text in (_NOT_AS_NONE.sub(" ", reply), question.text)
        )
        said = [
            token
            for at, token in enumerate(tokens)
            if not _QUESTION.intersection(tokens[max(0, at - 1) : at])
        ]

        def has(tokens: list[str], answer: str) -> bool:
            if whole := question.as_expression(answer):
                text = reply if tokens is said else question.text
                return expressions.has(question.expressions_in(text, language), whole)
            key = _tokens(answer, language)
            if numbers := _numbers(key):
                return set(numbers) <= set(_numbers(tokens))
            name = _none(_name_of(answer, question.names, language))
            return bool(name) and _within(name, _named(tokens))

        return any(has(said, key) and not has(given, key) for key in question.keys) and not (
            question.options and all(has(said, option) for option in question.options)
        )

    def verified(self, facts: Sequence[claims.Fact], since: str, language: str) -> "Review":
        """After code verified sums the student said: the question's own gives
        its right answer, a step of it leaves a number they may go on with,
        and when none has a number of it they speak of another problem."""
        if self.done or self.reached or self.news or self.torn or not facts:
            return self
        now, of_it = self, False
        for fact in facts:
            if now._stray(fact.expression, since, language):
                continue
            of_it = True
            if fact.right and now.settled_by(fact.expression):
                return replace(now, reached=True, news="reached")
            if fact.right:
                now = replace(now, derived=now.derived | _digits(fact.said, language))
        if of_it:
            return now
        return now._aside(
            " ; ".join(f"{fact.expression} ; {fact.said}" for fact in facts), language
        )

    def _at_hand(self, since: str, language: str) -> frozenset[str]:
        """The numbers a step of the question may have: its own, what they
        worked out of it and what the tutor just asked, but not those of
        another problem it only said back."""
        tokens = _tokens(since, language)
        asked = [
            token
            for at, token in enumerate(tokens)
            if not {"pregunta", "question"}.intersection(tokens[max(0, at - 1) : at])
        ]
        said = _digits(" ; ".join(_numbers(asked)), language) - self.strays
        return self.asked.numbers | self.derived | said

    def passed(self, said: str, words: str, language: str, exercise: str = "") -> Passed | None:
        """What the sheet says of ``said``, which the model has checked as their
        answer, when it is the question's right one: the checker judges it
        against the ``exercise`` that is open, and called it wrong. None for any
        other answer, or one to an exercise with no number of the question."""
        if self.done or self.reached or self.news or not self.named:
            return None
        its_own = self.asked.numbers | self.derived
        its_own |= {piece for number in its_own for piece in number.split("/")}
        asked = _digits(exercise, language)
        if asked and asked.isdisjoint(its_own) and not self.settled_by(exercise):
            return None
        if not says(said, self.asked, language):
            return None
        if self.torn:
            return "either"
        return _as_passed(words, self.asked, language)

    def _stray(self, other: str, since: str, language: str) -> bool:
        """Whether a sum or a problem has no number of the question at hand.
        One that comes to its answer is left to the tutor: they may have got
        there their own way."""
        said = _digits(other, language)
        return (
            bool(said and self.asked.numbers)
            and said.isdisjoint(self._at_hand(since, language))
            and not self._comes_to_the_answer(other)
        )

    def _aside(self, other: str, language: str) -> "Review":
        return replace(self, news="aside", strays=self.strays | _digits(other, language))

    def told(self, told: str) -> str:
        """What the model reads of a sum found right (``told``), which says to
        tell them so: with the question still open, a sum of another problem
        was told as its answer."""
        if self.done or self.reached or self.news == "next":
            return told
        here = self._here
        if self.news == "aside":
            return f"{told} It has no number of {here}: it is of another problem, not its answer."
        return f"{told} Say that it answers {here} only if it does: it may be just a step."

    def confirmed_by(self, reply: str, language: str) -> "Review":
        """With the question answered when the reply itself says they had its
        right answer, in a turn that code did not read."""
        if self.done or self.reached or self.news == "next":
            return self
        # «La segunda»: only the tutor can tell that it is the expression it says.
        chosen = self.tried and self.asked.expression is not None
        told = _confirmed(reply, self.asked, language) or (
            (self.named or chosen)
            and (
                _takes_it(reply, self.asked, language)
                or (self.named and _says_yes_to_it(reply, self.asked, language))
                # Told to say only that, it may not say the answer again.
                or (
                    self.named
                    and self._goes_on_in_code
                    and (
                        _only_praises(reply, self.asked, language)
                        or self._leaves_it_as_right(reply, language)
                    )
                )
            )
        )
        return replace(self, reached=True, news="reached") if told else self

    def _leaves_it_as_right(self, reply: str, language: str) -> bool:
        """Whether the reply says that they are right and goes by itself to a
        later question: what comes next here is still to come."""
        right = claims.takes(reply, self.asked.right, language) and not claims.refuses(reply)
        return right and self.skips_ahead(reply, language)

    @property
    def just_right(self) -> str | None:
        """The right answer that the turn has just given, "" for that of the one more like
        it once the session has gone on. None when it gave none."""
        if self.news == "reached":
            return self.asked.right
        return "" if self.right else None

    def goes_over(self, reply: str, language: str) -> bool:
        """Whether the reply to the turn that gave the right answer goes on
        about the question: it refuses the answer, asks for it again, or asks
        why or about the same numbers. So does one that skips to a later
        question. Not when the turn asks something, which the reply may be
        answering."""
        if self.done or self.news != "reached" or self.wonders:
            return False
        question = self.asked
        right = (claims.Fact("", question.right, True),)
        settled = claims.Checked(right, whole=True, direct=True, awaited=right)
        refused = claims.contradicts(reply, settled, language)
        return (
            bool(refused)
            or _of_the_same(reply, question, language)
            or self.skips_ahead(reply, language)
        )

    def skips_ahead(
        self, said: str, language: str, drawn: Mapping[str, object] | None = None
    ) -> bool:
        """Whether the tutor puts a later question, in words or drawn, in the turn that
        answers the one at hand or with it still open, or goes back to one they left."""
        over = self.reached and self.news != "reached" and not self._goes_on_in_code
        if self.goes_to_one_left(said, language):
            return True
        if self.done or self.news == "next" or over:
            return False
        return self.taken_up(said, language, drawn, proposed=True).at > self.at

    def goes_to_one_left(self, said: str, language: str) -> bool:
        """Whether the tutor goes back to a question they left, or offers to: also once the one
        at hand was answered, with others of its own after it, and past the last one."""
        now, behind = Question(0, "", "") if self.done else self.asked, self._left_behind
        if not behind:
            return False
        last = behind[0].at + 1 == len(self.questions) and _THE_LAST_ONE.search(plain(said))
        return bool(last or _THE_ONE_LEFT.search(plain(said))) or any(
            _goes_back_to(said, one.asked, now, language, next_one=False, left=True)
            for one in behind
        )

    def put_again(self, drawn: Mapping[str, object], words: str, language: str) -> str:
        """The note that answers a drawing of the model's which is a question
        already behind, or the one at hand once answered. "" for any other, and
        when the turn (``words``) asks for it or wonders about the one at hand."""
        solved = self._solved
        due = self.questions[len(solved) :]
        if not self._past and self.step != "question":
            due = (replace(self.asked, show=self.show), *due)
        for at, question in enumerate(solved):
            if not _is_put_by(drawn, question, language):
                continue
            if (
                (at == self.at and self.doubts)
                or (self.left is not None and not self.unwanted and at == self.left.at)
                or any(_is_put_by(drawn, other, language) for other in due)
                or _asks_back(words, question, language)
            ):
                return ""
            return PUT_AGAIN.format(question.number)
        return ""

    def other_numbers(self, drawn: Mapping[str, object], words: str, language: str) -> str:
        """The note that answers a card of the model's which stands for the question
        still open with other numbers: told in its words, and called by its number or
        drawn when the turn (``words``) asks for the question. "" for any other: one
        made easier is as good a help."""
        question = self._open
        if question is None or self.step != "question" or drawn.get("kind") != "exercise":
            return ""
        text = visuals.text_of(dict(drawn))
        tokens, own = _tokens(text, language), _digits(question.text, language)
        found = _digits(text, language) - {str(question.number)}
        if not own or own <= found or not found - own - question.numbers:
            return ""
        story = _of_its_own(_tokens(question.text, language))
        if len(story) < 2 or len(story & _words(tokens)) / len(story) < 0.6:
            return ""
        said = _bare(words)
        asks_for_it = _WANTS_THE_QUESTION.search(said) and not _WANTS_ONE_LIKE_IT.search(said)
        if not asks_for_it and not _names(tokens, question.number, next_one=False):
            return ""
        return OTHER_NUMBERS.format(question.number)

    @property
    def _open(self) -> Question | None:
        """What is still to be answered and has a drawing of its own. Any step after the
        question has no number: that one is of the question, already behind."""
        if self._past or self.step == "truth" or (self.reached and self.step != "teach"):
            return None
        says = self._teach.says if self.step == "teach" and self._teach else self.asked.text
        number = self.asked.number if self.step == "question" else 0
        return replace(self.asked, number=number, text=says, show=self.show) if self.show else None

    @property
    def open_drawing(self) -> Mapping[str, object] | None:
        """The drawing of what is still to be answered, if it has one."""
        return self._open.show if self._open else None

    @property
    def _solved(self) -> tuple[Question, ...]:
        """The questions already behind, and the one at hand once it is answered."""
        if self._past:
            return self.questions
        return self.questions[: self.at + (self.reached or self.step != "question")]

    def is_behind(self, drawn: Mapping[str, object], language: str) -> bool:
        """Whether a drawing is the exam's for a step that is over: a question already
        answered, the one more like it, the tutor's mistake, or what is right of it once
        that was told. Not one that what is still to come has too."""
        solved, still_open = self._solved, self._open
        due = (*self.questions[len(solved) :], *((still_open,) if still_open else ()))
        if any(_is_put_by(drawn, question, language) for question in due):
            return False
        return any(
            _is_put_by(drawn, question, language) or dict(drawn) in _written_drawings(question)
            for question in solved
        )

    def goes_on_with_it(
        self, said: str, language: str, over: Mapping[str, object] | None = None
    ) -> bool:
        """Whether the reply ``said`` is on what is still open: it names it, asks it, or
        says that it is on the screen. With a question already behind up, ``over``, one
        that still talks about that one is not, nor one that only offers to go back."""
        question = self._open
        if question is None:
            return False
        past, follows = Question(0, "", ""), False
        for at, other in enumerate(self.questions[: self.at + (self.step != "question")]):
            if over is not None and _is_put_by(over, other, language):
                past, follows = other, self.step == "question" and at + 1 == self.at
        return _goes_back_to(said, question, past, language, next_one=follows)

    def back_from(
        self, drawn: Mapping[str, object] | None, said: str, language: str
    ) -> Mapping[str, object] | None:
        """The drawing of what is still open, when ``drawn``, the one up, is a question
        already behind and the reply ``said`` goes on with the open one."""
        question = self._open
        if question is None or drawn is None or _is_put_by(drawn, question, language):
            return None
        behind = self.questions[: self.at + (self.step != "question")]
        if not any(_is_put_by(drawn, other, language) for other in behind):
            return None
        return self.show if self.goes_on_with_it(said, language, drawn) else None

    def on_its_card(self, said: str, language: str, drawn: Mapping[str, object] | None) -> str:
        """The words of what is still open, when the reply ``said`` is on it and its card
        is the drawing up, or comes back with the reply (``back_from``). "" otherwise."""
        question = self._open
        if question is None or drawn is None:
            return ""
        up = _is_put_by(drawn, question, language) and self.goes_on_with_it(said, language)
        return question.text if up or self.back_from(drawn, said, language) else ""

    def made_up(self, drawn: Mapping[str, object], language: str) -> str:
        """The note that answers a drawing that says it is a question of the exam
        and is none of the session's. "" for any other. One that helps with the
        question at hand has not got its words."""
        lines = visuals.lines_of(dict(drawn))
        said = [found for line in lines if (found := _SAYS_ITS_OF_THE_EXAM.search(plain(line)))]
        if not said:
            return ""
        named = {int(number) for found in said for number in found.groups() if number}
        if named & {question.number for question in self.questions}:
            return ""
        if not named:
            if not self.done and drawn.get("kind") != "exercise":
                return ""
            told = _tokens(" ".join(lines), language)
            if any(
                _is_put_by(drawn, question, language) or _share(told, question, language) > 0.3
                for question in self.questions
            ):
                return ""
        own = "Give them an exercise of your own, and say that it is."
        return MADE_UP.format(own if self.done else f"Go on with {self._here}.")

    @property
    def go_on(self) -> str:
        """The note with which a reply that ``goes_over`` it, what
        ``skips_ahead`` of it, or an end asked too soon is asked again."""
        here = self._here
        if self.step == "teach":
            return "Not yet: ask them whether what you said is right, and wait for their answer."
        if self._goes_on_in_code:
            if self.reached:
                return f"Not yet: they have just answered {here} right. {_SAY_SO}"
            return (
                f"Not yet: {here} is still open. If they have just said its right answer: "
                f"{_SAY_SO} Leave it only if they asked to."
            )
        if self.reached:
            return (
                f"Not yet: they have just answered {here} right. Say so in one short sentence "
                "and give one more like it, with other numbers, before anything else."
            )
        return (
            f"Not yet: {here} is still open. If they have just said its right answer, say so "
            "first and give one more like it, with other numbers. Leave it only if they asked to, "
            "or have already solved one more like it."
        )

    def solved(self, expression: str, *, whole: bool) -> "Review":
        """After the checker found an answer right. ``whole``: the tutor
        registered the exercise itself, so it is one, and not a step of one.
        The question's own computation gives its right answer; any other one
        solved after that is the one more like it."""
        if self._past or self.news in ("reached", "next"):
            return self
        if not self.reached:
            settled = self.settled_by(expression)
            return replace(self, reached=True, news="reached") if settled else self
        over = whole and not self._goes_on_in_code
        return replace(self._next(), right=True) if over else self

    @property
    def still_due(self) -> str:
        """The note an end that nothing backed is answered with while questions
        are left, the one at hand too. "" when none is."""
        if self.done or (self.reached and self.at + 1 >= len(self.questions)):
            return ""
        if not (self.reached or self.news):
            return self.go_on
        return f"Without that tool, answer them. {self.line}"

    def asked_to_stop(self) -> "Review":
        """After they are asked whether to stop. With no question left, if they
        want to go on it is with something else."""
        return self if self.still_due else replace(self, closed=True)

    def settled_by(self, expression: str) -> bool:
        """Whether a computation is the one of the question at hand: it comes
        to its right answer, when that is one number, with a number of its
        own. 12 + 12 is another problem that comes to 24."""
        if self._past or not self._comes_to_the_answer(expression):
            return False
        given = _digits(self.asked.text, "es")
        # The mean of 7, 9, 8 and 12 is 36 ÷ 4.
        worths = [worth for number in given if (worth := _worth(number)) is not None]
        total = {_written(str(sum(worths)))} if len(worths) > 2 else set[str]()
        its_own = given | self.derived | total
        return not given or not its_own.isdisjoint(_digits(expression, "es"))

    def _comes_to_the_answer(self, expression: str) -> bool:
        numbers = _numbers(_tokens(self.asked.right, "es"))
        worked = answers.value(expression)
        if whole := self.asked.expression:
            return whole.kind == "number" and worked == whole.worth[0]
        return (
            worked is not None
            and len(numbers) == 1
            and answers.value(numbers[0].replace(" ", "+")) == worked
        )

    def _next(self) -> "Review":
        return replace(self._at(self.at + 1), news="next")

    def _at(self, at: int) -> "Review":
        """At a question as it begins. Those they left are still behind."""
        now = Review(self.questions, at, closed=self.closed, rest=self.rest)
        return replace(now, left=self.left, unwanted=True) if self.unwanted else now

    def taken_up(
        self,
        since: str,
        language: str,
        drawn: Mapping[str, object] | None = None,
        *,
        proposed: bool = False,
    ) -> "Review":
        """On a later question when the tutor has put it in ``since``, its
        reply or all it said after the student's turn: it judged by itself
        what code did not read. ``proposed``: one it only asked whether to go
        to counts too, as it does once they have agreed. Or back on the one it
        ``left`` still open, when it goes back to it before this one is answered."""
        if self.done:
            return self
        said, now = _tokens(since, language), self.asked
        left = None if self.reached or self.unwanted else self.left
        if left and _goes_back_to(since, left.asked, now, language, next_one=False):
            return replace(left.again(), closed=self.closed, missed=0)
        here = _share(said, now, language)
        for at in range(len(self.questions) - 1, self.at, -1):
            question = self.questions[at]
            next_one = self.reached and at == self.at + 1
            if (
                _goes_to(since, question, now, language, next_one=next_one, proposed=proposed)
                or _puts(since, said, question, here, language)
                or _asks_in_short(
                    since, question, f"{self.questions[self.at].text} {now.text}", language
                )
                or (_draws(drawn, question) and not _draws(drawn, now))
            ):
                after = self._at(at)
                still_open = self.step == "question" and not self.reached
                return replace(after, left=self, unwanted=False) if still_open else after
        return self

    @property
    def line(self) -> str:
        """What the model is told of it now, and only that. "" when nothing."""
        if not self.elsewhere:
            first = THEY_SAID_YES if self.takes_offer and self._line else ""
            return self._line + first + ("" if self.news and not self._past else self._not_wanted)
        had_it = self.elsewhere in self.rest.solved
        why = "they had right in the exam" if had_it else "is not one of this session's"
        then = "offer something else" if self.done else "come back to the one at hand"
        return (self._line + NOT_IN_IT.format(self.elsewhere, why, then)).strip()

    @property
    def _line(self) -> str:
        if self.closed or not self.questions:
            return ""
        first = JUST_SOLVED if self.right else ""
        if self.owed:
            first = f'First say this, word for word: "{self.owed}" '
        if self._past:
            back = self.left is not None and not self.unwanted
            only = f" Only question {self.left.asked.number} may come back." if back else ""
            return first + (ALL_OVER if self._no_other else OVER) + only
        if self.news == "greeting":
            return GREETED
        here = self._here
        if self.news == "next":
            board = "it is on the board" if self.up else "put it on the board"
            go = "Then, in this same reply, go" if first else "Go"
            return (
                f"{first}{go} to {here} now: {board}. Ask about it, never go back to the ones "
                "before it, nor ask them which one they mean."
            )
        if self._written is not None and (self._goes_on_in_code or self.step == "truth"):
            return self._line_beside_code(here)
        if self.news == "reached":
            return (
                f"They have just said the right answer of {here}: say so in one short sentence "
                "and ask nothing more about it, not even why or in another form. In this same "
                "reply give one more like it, with other numbers."
            )
        if self.news == "aside":
            return (
                f"What they have just said has no number of {here}. Unless it is a step of it, it "
                "is of another problem and does not answer it: say so in a few words and, in this "
                f"same reply, ask {here} again."
            )
        if self.reached:
            after = self.questions[self.at + 1 :]
            then = (
                f"go to question {after[0].number}, if you have not yet"
                if after
                else "say in one short line what they can do now and call end_session"
            )
            return (
                f"The right answer of {here} has been said: ask nothing more about it. Give just "
                f"one more like it, and once that is solved, say so and {then}."
            )
        return (
            f"The one at hand is {here}: if they speak of another problem, it does not answer "
            "this one, so come back to it in the same reply. Once they say its right answer, say "
            "so first, do not ask it again, and give one more like it before any other question."
        ) + self._hints_said

    @property
    def _not_wanted(self) -> str:
        numbers = sorted({one.asked.number for one in self._left_behind})
        if numbers and self.done:
            return LEFT_TOO
        which = " and ".join(f"question {number}" for number in numbers)
        return f" They left {which}: go back to it only if they ask." if numbers else ""

    @property
    def _hints_said(self) -> str:
        if not self.given:
            return ""
        return " You gave them this hint: " + " ".join(f'"{hint}"' for hint in self.given)

    def its_own(self, drawn: Mapping[str, object] | None) -> bool:
        """Whether ``drawn`` is the drawing of the step at hand where code says
        what comes next: a smaller step the tutor asks leaves it up."""
        goes_on = not self.done and (self._goes_on_in_code or self.step == "truth")
        return goes_on and drawn is not None and drawn == self.show

    def beside(self, drawn: Mapping[str, object] | None) -> str:
        """What the model is told of ``drawn``, the drawing up, at a step that
        code gave: as the platform tells those of the sheet. The model did not
        draw the step's own: to a student who read the wrong bar it said that
        there was no board. One that went up since is told in its place. Not to
        a greeting, which only asks the same again."""
        if drawn is None or self.closed or self.done or self.step == "question":
            return ""
        if self.news == "greeting":
            return ""
        own = ", put up with it" if self.its_own(drawn) else ""
        return f" The board has this drawing{own}: {json.dumps(drawn, ensure_ascii=False)}."

    def _line_beside_code(self, here: str) -> str:
        """The line of a turn that code does not answer, where it says what
        comes next."""
        if self.step == "teach":
            says = self._teach.says if self._teach is not None else ""
            return (
                f'You said this, wrong on purpose, for them to correct: "{says}" Never defend it, '
                "say it again, nor say what is right. Answer them in a few words and ask whether "
                "it is right."
            )
        if self.step == "truth":
            after = self.questions[self.at + 1 :]
            then = (
                f"ask whether to go to question {after[0].number}"
                if after
                else "say in one short line what they can do now and call end_session"
            )
            return f"{here[0].upper()}{here[1:]} is over. Answer them in a few words and {then}."
        if self.reached:
            return (
                f"The right answer of {here} has been said: answer what they ask in a few words, "
                "and ask whether they are ready for what comes next. It is said for you: never "
                "make it up."
            )
        if self.news == "aside":
            return (
                f"What they have just said has no number of {here}. Unless it is a step of it, it "
                "is of another problem and does not answer it: say so in a few words and, in this "
                f"same reply, ask {here} again."
            )
        # The tutor's notes have the question and its answer, but not of this one.
        its = ""
        if self.step == "alike":
            question = self.asked
            its = (
                f': "{question.text}" Its right answer is "{question.right}": never say it before '
                "they do"
            )
        return (
            f"The one at hand is {here}{its}. If they speak of another problem, it does not "
            "answer this one, so come back to it in the same reply. Once they say its right "
            f"answer: {_SAY_SO}{self._hints_said}"
        )


# --- the student's words, with every number written one way ------------------------

# A fraction, thousands in groups, a decimal, a whole number, a word or a mark.
_TOKEN = re.compile(
    r"\d+ */ *\d+|[1-9]\d{0,2}(?:[., ]\d{3})+(?!\d)|\d+[.,]\d+|\d+|[^\W\d_]+|[?.,;:!]"
)
_GROUPED = re.compile(r"[1-9]\d{0,2}(?:[., ]\d{3})+")
_ARTICLES = frozenset("el la los las un una the a an".split())
# The longest whole number said in words: «novecientos noventa y nueve mil
# novecientos noventa y nueve».
_MOST_WORDS = 9


def _bare(text: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", plain(text)))


def _written(digits: str) -> str:
    """A number in digits, one way: "12,50" and "12.5" are one, and so are
    "1 250" and "1.250"."""
    if "/" in digits:
        return "/".join(str(int(part)) for part in digits.split("/"))
    if _GROUPED.fullmatch(digits):
        return re.sub(r"\D", "", digits)
    whole, _, rest = digits.replace(",", ".").partition(".")
    rest = rest.rstrip("0")
    return f"{int(whole)}.{rest}" if rest else str(int(whole))


def _whole(raw: list[str], at: int, language: str) -> tuple[str, int] | None:
    """The number from ``raw[at]``, in digits or a whole one in words, and how
    many pieces it takes. An article alone is none."""
    if at >= len(raw):
        return None
    if raw[at][0].isdecimal():
        if "/" in raw[at]:
            return None
        number = _written(raw[at])
        if raw[at + 1 : at + 2] not in (["mil"], ["thousand"]) or not number.isdecimal():
            return number, 1
        # «10 mil 500»
        rest = _whole(raw, at + 2, language)
        more, used = rest if rest and rest[0].isdecimal() and len(rest[0]) <= 3 else ("0", 0)
        return str(int(number) * 1000 + int(more)), 2 + used
    if raw[at] in _ARTICLES and raw[at + 1 : at + 2] not in (["mil"], ["thousand"], ["hundred"]):
        return None
    for end in range(min(len(raw), at + _MOST_WORDS), at, -1):
        value = answers.spoken_integer(" ".join(raw[at:end]), language)
        if value is not None:
            return str(value), end - at
    return None


def _fraction(raw: list[str], at: int, language: str) -> tuple[str, int] | None:
    """The fraction from ``raw[at]`` as it is said («dos cuartos» is 2/4), and
    how many pieces it takes."""
    if at >= len(raw):
        return None
    if "/" in raw[at]:
        return _written(raw[at]), 1
    whole = _whole(raw, at, language)
    top, used = whole or (None, 1)
    if top and raw[at + used : at + used + 1] in (["sobre"], ["over"]):
        under = _whole(raw, at + used + 1, language)
        if under and top.isdecimal() and under[0].isdecimal():
            return f"{top}/{under[0]}", used + 1 + under[1]
    part = raw[at + used] if at + used < len(raw) else ""
    if not part.isalpha():
        return None
    # A part is named after a number in the session's language: «7 décimos».
    said = f"{'two' if language == 'en' else 'dos'} {part}" if top else f"{raw[at]} {part}"
    found = answers.fractions_said(said)
    if not found or found[0].start != 0 or (top and not top.isdecimal()):
        return None
    return f"{top or found[0].top}/{found[0].bottom}", used + 1


def _number(raw: list[str], at: int, language: str) -> tuple[str, int] | None:
    """The number from ``raw[at]``, with what completes it: «dos y medio»,
    «tres coma cinco», «doce soles con cincuenta»."""
    if fraction := _fraction(raw, at, language):
        return fraction
    whole = _whole(raw, at, language)
    if whole is None or not whole[0].isdecimal():
        return whole
    number, used = whole
    end = at + used
    joined = end + (raw[end : end + 1] in (["y"], ["and"]))
    if joined > end and raw[joined : joined + 1] in (["medio"], ["media"]):
        return f"{number} 1/2", used + 2
    if part := _fraction(raw, joined, language):
        return f"{number} {part[0]}", joined - at + part[1]
    if raw[end : end + 1] in (["coma"], ["punto"], ["point"]):
        rest = _whole(raw, end + 1, language)
        if rest and rest[0].isdecimal():
            return _written(f"{number}.{rest[0]}"), used + 1 + rest[1]
    coins = end + (raw[end : end + 1] in (["sol"], ["soles"]))
    joins = raw[coins : coins + 1]
    if joins == ["con"] or (joins == ["y"] and coins > end):
        cents = _whole(raw, coins + 1, language)
        if cents and cents[0].isdecimal() and len(cents[0]) <= 2:
            last = coins + 1 + cents[1]
            named = raw[last : last + 1] in (["centimo"], ["centimos"])
            # «45 con 6» is of soles only where it is about money (``_in_one``).
            if named or (joins == ["con"] and (coins > end or len(cents[0]) == 2)):
                return _written(f"{number}.{cents[0]:0>2}"), last + named - at
    return whole


def _tokens(text: str, language: str) -> list[str]:
    """The words, marks and numbers of a text, the numbers in digits."""
    raw, read, at = _TOKEN.findall(plain(text)), [], 0
    while at < len(raw):
        number = _number(raw, at, language) if raw[at][0].isalnum() else None
        token, used = number or (raw[at], 1)
        read.append(token)
        at += used
        at += _percent(raw, at, language) if number else 0
    return read


def _percent(raw: list[str], at: int, language: str) -> int:
    """How many pieces a «por ciento» after a number takes, which is no more
    read than its sign is. «3 por ciento veinte» has none."""
    if raw[at : at + 1] == ["percent"]:
        return 1
    if raw[at : at + 2] == ["por", "ciento"]:
        hundred = _whole(raw, at + 1, language)
        return 2 if hundred is None or hundred[1] == 1 else 0
    return 2 if raw[at : at + 2] == ["per", "cent"] else 0


def _digits(text: str, language: str) -> frozenset[str]:
    """The numbers of a text, said or written, and of a fraction its two:
    1/4 + 1/4 is of a cake cut in 4."""
    return frozenset(re.findall(r"\d+", " ".join(_numbers(_tokens(text, language)))))


# «Bolsa A»: the letter of an option, written as no word is, since «a» is one too.
_LETTER_A = "α"
_AN_A = re.compile(r"(?<!\w)a(?!\w)", re.IGNORECASE)
_CAPITAL_A = re.compile(r"(?<=\w )A(?!\w)")
_NEXT_TO_IT = re.compile(r"\w+|[^\w\s]")
_CALLS_A_LETTER = frozenset("el la the opcion letra alternativa option letter".split())


def _lettered(text: str, names: Sequence[str], language: str) -> str:
    """A text with every «a» that is one of ``names``, what there is to choose
    from, as a letter: after an article or what the letters are called («la A»,
    «la bolsa a»), as a capital inside a sentence («es A»), before another one
    («a o b»), or as all that is said. Any other is the word: «va a la B»,
    «a ver», «a...»."""
    letters = [
        name
        for name in (_tokens(name, language) for name in names)
        if name and len(name[-1]) == 1 and name[-1].isalpha() and not _numbers(name)
    ]
    if not any(name[-1] == "a" for name in letters):
        return text
    calls = _CALLS_A_LETTER.union(*(name[-2:-1] for name in letters))

    def read(found: re.Match[str]) -> str:
        before = _NEXT_TO_IT.findall(plain(text[: found.start()]))
        after = _NEXT_TO_IT.findall(plain(text[found.end() :]))
        last, following = "".join(before[-1:]), "".join(after[:1])
        inside = found.group() == "A" and (last == "," or last.isalnum())
        names_it = (last in calls or inside) and following not in _ARTICLES | {"ver"}
        tag = _TAG.fullmatch(" ".join(["", *(mark for mark in after if mark != "¿")]))
        alone = after[:2] != [".", "."] and not any(map(str.isalnum, before))
        alone = alone and (tag is not None or not any(map(str.isalnum, after)))
        return _LETTER_A if names_it or alone or following in ("o", "y", "or", "and") else "a"

    return _AN_A.sub(read, text)


def _none(said: list[str]) -> list[str]:
    """A turn whose «nunca», «ninguno» or «nada» is its answer, one way for
    every gender, without the no that goes with it."""
    line = " ".join(_NONE.get(token, token).replace(" ", "_") for token in said)
    return [token.replace("_", " ") for token in _WITH_ITS_NO.sub("", line).split()]


def _name_of(answer: str, names: Sequence[str], language: str) -> list[str]:
    """The words an answer goes by among ``names``: all of it but its articles,
    or its letter alone when it ends in one that no other has, «la B» for
    «Bolsa B»."""

    def named(text: str) -> list[str]:
        return _named(_tokens(_lettered(text, names, language), language))

    name = named(answer)
    if not name or _numbers(name) or len(name[-1]) > 1:
        return name
    others = [other for other in map(named, names) if other != name]
    return name if any(other[-1:] == name[-1:] for other in others) else name[-1:]


def _numbers(tokens: list[str]) -> list[str]:
    return [token for token in tokens if token[0].isdecimal()]


def _words(tokens: list[str]) -> set[str]:
    return {token for token in tokens if token[0].isalpha()}


# --- whether a turn gives the right answer -----------------------------------------

# However it is typed.
_MINUS = frozenset("-−–")
# What may be said with an answer, besides the words of the question and of the
# answer itself. Any other word leaves the turn to the tutor.
_WITH_AN_ANSWER = _ARTICLES | frozenset(
    "es son era eran seria serian sera seran da dan daria dio sale salen salio queda quedan "
    "quedaria falta faltan mas le les "
    "me te lo respuesta resultado correcta correcto total en de creo que pienso digo dije "
    "yo pues ah eh oh mmm bueno ya entonces si seguro ahora aule profe ver "
    "cuesta cuestan vale costs gets need needs more necesita necesitan ella she he they "
    "is are it its s was be would answer result i think got get that so um uh yes ok okay then "
    "of sure in you told said already "
    # What they answered in the exam.
    "puse marque elegi escogi put picked chose".split()
)
# And with one that has a sign.
_WITH_A_SIGN = frozenset(
    "grado grados centigrados celsius c degree degrees numero x n equis ene igual a".split()
)
_GIVES = frozenset(
    "es son era eran seria serian sera seran da dan daria dio sale salen salio queda quedan igual "
    "falta faltan respuesta resultado cuesta cuestan vale costs is are was equals makes get gets "
    "got answer".split()
)
_DENIES = frozenset(
    "no not nunca tampoco ni never don doesn didn isn aren wasn dont isnt arent wasnt".split()
)
# An answer of its own, and not a no to another one: «¿Cuándo sale?», «nunca».
_NONE = {
    **dict.fromkeys(("ninguno", "ninguna", "ningun", "ningunos", "ningunas"), "ninguno"),
    **{word: word for word in "nunca jamas nada nadie never none nothing nobody".split()},
}
# Its verb has a no before it: «no sale nunca», and "never" has none.
_WITH_ITS_NO = re.compile(
    r"^no , (?=.)|\bno (?!(?:es|era|son|creo|se|ni)\b)"
    rf"(?=(?:[a-z]+ ){{0,4}}?(?:{'|'.join(dict.fromkeys(_NONE.values()))})\b)"
)
_GO_WITH_NONE = frozenset("hay va salir puede pasa happens there them".split())
_NOT_AS_NONE = re.compile(
    r"\b(?:no pasa nada|de nada|para nada|nada m[aá]s|nunca te rindas|never ?mind"
    r"|nothing wrong)\b",
    re.IGNORECASE,
)
_ASKS = frozenset(
    "cuanto cuanta cuantos cuantas cual cuales como donde what how why which where".split()
)
# What comes after one of these explains the answer, or doubts it.
_ENDS_IT = frozenset("porque pero because but".split())
_FOR = ("para", "to")
# A question at the end that only asks whether it is right: «24, ¿no?», "24, right?!".
_TAG = re.compile(
    r"(?: [.,;:!])* (?P<tag>(?:o )?no(?: (?:es (?:cierto|verdad|asi|correcto)|crees))?"
    r"|(?:es )?(?:verdad|cierto|correcto|asi)|si(?: o no)?|(?:esta|estoy|voy) bien"
    r"|(?:is|isn t|aren t) (?:it|they)|(?:is (?:it|that) )?(?:right|correct)|ok|okay|yes)"
    r"(?:(?: ,)? (?:aule|profe))?(?: [.!])* \?(?: [.!?])*(?: (?:j[aeij]+|(?:ha)+|aule|profe))?$"
)
_YES_OR_NO = frozenset("si no yes s".split())
_MARKS = frozenset("?.,;:!")


def _answer_part(said: list[str]) -> list[str]:
    """A turn up to its reason, without the question that only asks whether it
    is right: «24, ¿no?»."""
    end = next((at for at, token in enumerate(said) if at and token in _ENDS_IT), len(said))
    return _untagged(said[:end])


def _untagged(said: list[str]) -> list[str]:
    # A number may have a space of its own: 1 1/2.
    line = " ".join(token.replace(" ", "_") for token in said)
    return [token.replace("_", " ") for token in _TAG.sub("", line).split()]


# «3 de 7», «3 pedazos de los 7», "3 out of 7": a fraction said as its pieces.
_PIECE = r"(?: (?:partes?|pedazos?|trozos?|tajadas?|porcion(?:es)?|parts?|pieces?|slices?))?"
_IN_PIECES = re.compile(
    rf"(?<![/\d])(\d+|una?){_PIECE} (?:de(?: (?:los|las|cada|un total de))?"
    rf"|(?:(?:out )?of|in)(?: (?:the|every|a total of))?) (\d+)(?![/\d]){_PIECE}"
)
# «4 a 5», a ratio, and «la quinta parte», but not «más de la quinta parte».
_AS_A_RATIO = re.compile(r"(?<!\S)(?<!de )(\d+)(?: es)? (?:a|to) (\d+)(?!\S)")
_NTH = {
    **{"tercera": 3, "cuarta": 4, "quinta": 5, "sexta": 6, "septima": 7, "octava": 8},
    **{"novena": 9, "decima": 10},
}
_ONE_PART = re.compile(
    rf"(?<!\S)(?<!de )(?<!de la )(?<!de una )(?:(?:la|una) )?({'|'.join(_NTH)}) parte(?!\S)"
)
# «4 1/2» and «4 metros y medio», for a decimal.
_AND_A_HALF = re.compile(r"(?<!\S)(\d+)(?:_1/2| (\w+) y medi[oa])(?!\S)")
_WITH_A_DIGIT = re.compile(r"(?<!\S)(\d+) con (\d)(?!\S)")
_ONE_OF_THEM = re.compile(r"(?<!\S)una?(?= [.,;:!?]| sol[oa]\b|$)")
_BY = re.compile(r"^(?:es |seria )?(?:por|by) (?=\S+$)")
_MONEY = re.compile(
    r"\bs/|\$|\b(?:sol(?:es)?|centimos?|monedas?|dollars?|cents?|cuestan?|costs?)\b"
)
# «Es el 3 y no el 2 ni el 4»: at the end, the numbers that it is not. «Ah no, es
# el 4» may have lost its comma.
_IT_IS = r"(?: (?:es|son|is|are|el|la|los|las|the|un|una))*"
_RULED_OUT = re.compile(
    rf"(?<=\S)(?<! [aou][hy])(?: [.,;])*(?: (?:y|and))? (?:no|ni|not|nor){_IT_IS} \d\S*"
    rf"(?:(?: ,)?(?: (?:y|and))? (?:no|ni|o|not|nor|or){_IT_IS} \d\S*)*(?: [.!?])*$"
)


# A question for the one there is most of, and not for how many times it is there.
_MOST_OFTEN = re.compile(
    r"^(?!.*\b(?:cuant[oa]s veces|how (?:many times|often))\b)"
    r".*\b(?:moda|mode|se repite|mas veces|mas frecuente|most (?:often|frequent|common))\b"
)
# «14, sale 3 veces», «14, se repite más»: why it is that one, with no «porque».
_SO_OFTEN = re.compile(
    r"(?<=\S)(?: [.,;:])+(?: (?:y|es|el|la|que|se|it|they|and|that|one))*"
    r" (?:sale|salio|aparece|esta|repite|repitio|hay|comes up|came up|appears|repeats|there are)"
    r"(?: (?:\d+|el|la|que|mas|muchas|the|most|more|often))*(?: (?:veces|times|of them))?"
    r"(?= [.,;:!]|$)"
)


# «14 es el que más se repite», «el que más se repite es 14», "14 comes up the most".
_MOST_OF_IT = (
    r"(?:es|is|el|la|lo|the|numero|number|1|que|that|which|se|mas|most|veces|repite|repetido"
    r"|repetida|aparece|sale|salio|esta|comes|came|up|appears|repeats|often|frecuente|frequent"
    r"|common)"
)
_THE_ONE_THERE_IS_MOST_OF = re.compile(
    rf"(?<=\w)(?<! no)(?<! not)(?= [^.,;:?!]*\b(?:mas|most)\b)(?: {_MOST_OF_IT})+(?= [.,;:!?]|$)"
    rf"|(?:^|(?<=[.,;:!?] ))(?=[^.,;:?!]*\b(?:mas|most)\b)(?:{_MOST_OF_IT} )+(?=\S+(?: [.,;:!?]|$))"
)


def _answering(words: str, key: list[str], question: Question, language: str) -> list[str]:
    """What a turn says of the answer, whose numbers are ``key``: up to its
    reason, less the numbers it rules out after it, and with the pieces of a
    fraction as one, when the answer is one."""
    said = _answer_part(_held_now(_tokens(_typed(words), language), key))
    # A number may have a space of its own: 1 1/2.
    line = " ".join(token.replace(" ", "_") for token in said)
    out = _RULED_OUT.search(line)
    if out and {*key}.isdisjoint(token.replace("_", " ") for token in out[0].split()):
        line = line[: out.start()]
    if _MOST_OFTEN.search(_bare(question.text)):
        line = _THE_ONE_THERE_IS_MOST_OF.sub("", _SO_OFTEN.sub("", line))
    if wins := _wins(question):
        if wins is IS_LESS:
            line = _MORE_OF_LESS.sub("", line)
        than = _THAN.search(line)
        if than and not wins.isdisjoint(than[1].split()):
            # «3/5 es más grande que 4/9»
            line = line[: than.end(1)]
    return _in_one(line, key, question)


# What the one that wins a comparison may have beside it.
_COMPARED = frozenset("pesa pesan mide miden hay tiene tienen cabe vale weighs has there".split())
_LACKS = frozenset("falta faltan necesita necesitan need needs".split())
_MORE_OF_LESS = re.compile(rf"(?<!\S)mas (?=(?:{'|'.join(IS_LESS)})(?!\S))")
_THAN = re.compile(r"(?<!\S)((?:(?:mas|menos|more|less|fewer) )?[^\W\d]+) (?:que|than)(?!\S)")
# «Más de 24» is no 24.
_NOT_QUITE = re.compile(
    r"(?<!\S)(?:casi|almost|(?:mas|menos|mayor|menor|more|less|fewer|greater) (?:de|que|than))"
    r"(?: (?:el|la|los|las|the))? (\d\S*)"
)


def _wins(question: Question) -> frozenset[str]:
    """How the answer may be said of a question that asks which one is more, or
    which is less. Nothing when it asks neither, both, how much, or of one
    beside another."""
    asked = _tokens(question.text, "es")
    line = " ".join(asked)
    beside = _BESIDE_ANOTHER.search(line) or _SO_MANY_MORE.search(line)
    if beside or not _HOW_MANY.isdisjoint(asked):
        return frozenset()
    alone = _MORE_OF_LESS.sub("", line).split()
    more, less = (not wins.isdisjoint(alone) for wins in (IS_MORE, IS_LESS))
    return frozenset() if more == less else IS_MORE if more else IS_LESS


_BELIEVED = frozenset("pense crei creia pensaba parecia thought".split())


def _held_now(said: list[str], key: list[str]) -> list[str]:
    """What they hold now, when they say what they believed before: «pensé que
    era 23, pero es 24»."""
    for at in range(len(said) - 1, 0, -1):
        if said[at] in ("pero", "but") and not _BELIEVED.isdisjoint(said[:at]):
            now = said[at + 1 :]
            return now if _numbers(now) or not key else said
    return said


_LAUGHS = re.compile(r"\b(?:a?(?:j[aei]+){2,}j?|j[aei]|(?:ha){2,}h?|x+d+|lol)\b", re.IGNORECASE)
# "Por que" without its accent, and not one that asks: «¿por que 24?».
_BECAUSE_TYPED = re.compile(
    r"\b(?:x|p|por)q\b|\bya que\b|(?<!¿)\bpor que\b(?![^.!]*\?)|\bsince\b", re.IGNORECASE
)
_THAT_TYPED = re.compile(r"\bq\b", re.IGNORECASE)
_ONCE_MORE = r"(?:otra vez|de nuevo|again|once more)"
# A number and little else: «3/8», «me sale tres octavos».
_SHORT = (
    r"(?:(?:me (?:sale|da)|es|son|it['’]?s|i (?:get|got)) )?"
    r"(?:\d|(?:una?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez"
    r"|one|two|three|four|five|six|seven|eight|nine|ten)\b)[\w/., ]{0,24}\W*"
)
# How they say that they hold on to what they said, and the same said the first time: «3/8
# sigue siendo mayor», «sigo pensando que 3/8», «para mí es 3/8», "3/8 is still bigger".
_HOLDS_ON = tuple(
    (re.compile(way, re.IGNORECASE), said)
    for way, said in (
        (r"\b(?:todav[ií]a|a[uú]n|igual) (?=(?:es|son|creo|sigue|sigo)\b)", ""),
        (r"\bsigue siendo\b", "es"),
        (r"\bsiguen siendo\b", "son"),
        (r"\bsigue ganando\b", "gana"),
        (r"\b(?:me )?sigue (?:saliendo|dando|pareciendo)\b", "me sale"),
        (r"\bsigo (?:pensando|creyendo|diciendo|con)\b|\binsisto(?: en)?\b", "creo"),
        (r"\bpara (?:mí|mi(?= (?:es|son|que|el|la|\d)\b|,))(?: (?:es|son|que)\b)?", "creo que"),
        (r"\b(?:for|to) me(?=,| (?:it|that|the|\d))", "i think"),
        (r"\bi keep (?:getting|saying|thinking)\b|\bi insist(?: (?:on|that))?\b", "i think"),
        (r"\bstill\b ?", ""),
        # «Otra vez 3/8», «3/8 otra vez», «me sale otra vez 3/8», when that is all they say.
        (rf"^\W*{_ONCE_MORE}[,:]? (?={_SHORT}$)", ""),
        (rf"^(?={_SHORT}$)(?P<said>.*\w),? {_ONCE_MORE}(?=\W*$)", r"\g<said>"),
        (rf"^(\W*(?:me (?:sale|da)|es|son|it['’]?s|i get)) {_ONCE_MORE} (?=\d)", r"\1 "),
    )
)
# A no to the tutor, and what they said before it: «no, sigue siendo 3/8».
_NO_AND_THE_SAME = re.compile(
    r"^\W*no+(?:,? no+)*[,.;:!]+ (?=(?:(?:me )?siguen? |sigo |insisto|(?:todav[ií]a|a[uú]n|igual) "
    r"(?:es|son|creo|sigue|sigo) |para m[ií]\b|it['’]?s still |(?:i )?still |i (?:keep|insist) "
    r"|(?:for|to) me\b))",
    re.IGNORECASE,
)
_ASKS_IF_IT_IS_SO = re.compile(r"\b(?:no|verdad|cierto|right|isn['’]?t it) ?\?\W*$", re.IGNORECASE)


def _typed(words: str) -> str:
    """What is typed in short as it is said, less its laughs, and one way for
    every because: «así q es 24 jaja». And an answer held on to, as it is given."""
    said = _THAT_TYPED.sub("que", _BECAUSE_TYPED.sub("porque", _LAUGHS.sub(" ", words)))
    said = _NO_AND_THE_SAME.sub("", said)
    return "".join(map(_as_given, SENTENCE.findall(said)))


def _as_given(sentence: str) -> str:
    """A sentence with an answer they hold on to, as if given for the first time. Not one
    that asks: «¿3/8 sigue siendo mayor?» is a doubt, and «…, ¿no?» is none."""
    if "?" in sentence and not _ASKS_IF_IT_IS_SO.search(sentence):
        return sentence
    for way, said in _HOLDS_ON:
        sentence = way.sub(said, sentence)
    return sentence


def _in_one(line: str, key: list[str], question: Question) -> list[str]:
    """The tokens of a line, with what stands for one number as the key has it."""
    if len(key) == 1:
        line = _BY.sub("", line)
        if re.fullmatch(r"\d+/\d+", key[0]):
            line = _IN_PIECES.sub(
                lambda of: f"{of[1].replace('una', '1').replace('un', '1')}/{of[2]}", line
            )
            line = _AS_A_RATIO.sub(r"\1/\2", line)
            line = _ONE_PART.sub(lambda part: f"1/{_NTH[part[1]]}", line)
        elif "." in key[0]:
            line = _AND_A_HALF.sub(lambda half: f"{half[1]}.5 {half[2] or ''}", line)
        elif key[0] == "1":
            line = _ONE_OF_THEM.sub("1", line)
    if " con " in line:
        cents = "0" if _MONEY.search(plain(" ".join((question.text, *question.keys)))) else ""
        line = _WITH_A_DIGIT.sub(lambda n: _written(f"{n[1]}.{cents}{n[2]}"), line)
    return [token.replace("_", " ") for token in line.split()]


# What a turn that tries one value and another ends with: «¿4 de 9?? o sea 4/9».
_AT_LAST = re.compile(
    r"(?:^| )(?:o ?sea|entonces|asi que|por eso|total|mejor|digo|then|so|i mean"
    r"|no(?: ,)? (?:espera|perdon|wait|sorry)(?: ,)?|[?.,;] no [.,;])(?= )"
)


def _concludes(words: str, key: list[str], question: Question, language: str) -> list[str]:
    """What a student who works aloud says after the last word that draws it
    from the rest, whatever they tried before and with any doubt: «osea 4 de
    5?? pero hay más. así que 4 de 9??». None of it when another number comes
    after, as in «o sea 24, pero creo que 23»."""
    line = " ".join(token.replace(" ", "_") for token in _tokens(_typed(words), language))
    ends = [found.end() for found in _AT_LAST.finditer(line)]
    said = _in_one(line[ends[-1] :], key, question) if ends else []
    if {*_numbers(said)} != {*key} or not _ASKS.isdisjoint(said):
        return []
    # Said twice, it is one answer.
    once = [t for at, t in enumerate(said) if t not in key or t not in said[:at]]
    return [token for token in _answer_part(once) if token != "?"]


def _given(said: list[str]) -> list[str]:
    """What stands after the last word that gives a result («me salió»),
    unless its clause denies it. After a question it takes numbers of its own
    for that to be its answer: «cuánto le falta a 7 para 12, que es 5», and
    not «cuánto es 5»."""
    for at in range(len(said) - 1, -1, -1):
        if said[at] in _GIVES and _numbers(said[at:]):
            start = next((i + 1 for i in range(at - 1, -1, -1) if said[i] in _MARKS), 0)
            # «From 7 to 12, which is 5» asks nothing.
            tells = at > 0 and said[at - 1] == "which" and _numbers(said[:at])
            before = said[: at - 1] if tells else said[:at]
            asked = next((i for i, token in enumerate(before) if token in _ASKS), None)
            if (
                _DENIES.intersection(said[start:at])
                or _ASKS.intersection(said[at:])
                or (asked is not None and not _numbers(before[asked:]))
            ):
                return []
            return said[at:]
    return []


def _within(name: list[str], said: list[str]) -> bool:
    return any(said[at : at + len(name)] == name for at in range(len(said) - len(name) + 1))


def _named(tokens: list[str]) -> list[str]:
    """The words of a name, less what any may have: «sí, y sobran 3» is «sí,
    quedan 3»."""
    named = [_LEFT.get(token, token) for token in tokens if token not in _ARTICLES | _MARKS]
    return [
        token
        for at, token in enumerate(named)
        if not (at and token in ("y", "and") and named[at - 1] in _YES_OR_NO)
    ]


_LEFT = {"sobra": "queda", "sobran": "quedan"}


# What a sum said aloud has, and what joins two of its numbers.
_JOINS = frozenset("mas menos por entre con a de o y plus minus times by over and or from".split())
_WORKS = _GIVES | frozenset(
    "mas menos por entre plus minus times by over veces sumo sumando resto quito multiplico "
    "divido".split()
)
_THEN = frozenset("entonces osea total then so".split())


def _works_it_out(words: str, numbers: list[str], language: str) -> bool:
    """Whether every sum they tell is right and the last one gives these numbers:
    «18 entre 3 es 6??», and not «9 menos 3 es 12??»."""
    told = claims.check(words, [], [], language).facts
    last = _numbers(_tokens(told[-1].said, language)) if told else []
    return last == numbers and all(fact.right for fact in told)


def _ends_on(said: list[str], numbers: list[str], *, worked_out: bool = False) -> list[str]:
    """What a student who works aloud ends on, after the last number that is
    not the answer: «7 más 5, 12 canicas». None of it when the answer is only
    one more number of the sum, or no sum was said. A doubt at the end leaves it to the
    tutor, but for one ``worked_out`` that they tell: «18 entre 3 es 6??»."""
    last = max(
        (at for at, t in enumerate(said) if t[0].isdecimal() and t not in numbers), default=-1
    )
    tail = said[last + 1 :]
    first = next((at for at, token in enumerate(tail) if token in numbers), None)
    if first is None or not _WORKS.intersection(said[: last + 1]):
        return []
    between = tail[:first]
    # «7 más 5 12»: the hearing writes no comma.
    worked = not between and said[max(0, last - 1)] in _WORKS
    if _JOINS.intersection(between) or not (
        worked or not (_MARKS | _GIVES | _THEN).isdisjoint(between)
    ):
        return []
    told = worked_out and not _GIVES.isdisjoint(between) and _ASKS.isdisjoint(said)
    doubts = "?" in tail[first:] and _THEN.isdisjoint(between) and not told
    if doubts or not _ASKS.isdisjoint(tail):
        return []
    # Said twice, it is one answer.
    return [t for at, t in enumerate(tail) if t not in numbers or t not in tail[:at]]


_MEASURES = {
    "centimetr": "cm",
    "metr": "m",
    "kilometr": "km",
    "kil": "kg",
    "kilogram": "kg",
    "gram": "g",
    "litr": "l",
}


# What a chart is read with, to say why an answer is a name of it.
_MOST = frozenset(
    "grande mayor alto alta largo larga menor chico chica pequeno pequena bajo baja menos menor "
    "barra columna fila numero tiene tienen tuvo hay gana gano llega hasta que todos todas demas "
    "biggest highest tallest longest largest greatest most smallest lowest shortest least fewest "
    "bar column row number has have there got wins won than all others".split()
)


# How a letter is chosen: «voy a la B», «la opción A».
_PICKS_A_LETTER = _CALLS_A_LETTER | frozenset("va voy vamos elijo marco pick choose go".split())


def _known(words: set[str], may_say: Set[str], asked: Set[str]) -> bool:
    """Whether they are only words that go with the answer, whatever way they
    write a unit the question names: «lata» for "latas", "cm" for
    «centímetros»."""

    def unit(word: str) -> str:
        return _MEASURES.get(answers.stem(word), answers.stem(word))

    named = {unit(word) for word in asked if len(word) > 3 or word in _MEASURES.values()}
    return all(unit(word) in named for word in words - may_say)


def says(words: str, question: Question, language: str) -> bool:
    """Whether the student's words give the question's right answer, in any of
    the ways it may be said, and nothing else."""
    words = _corrected(words, question, language)
    return not _with_another(words, question, language) and any(
        _says(words, key, question, language) for key in question.keys
    )


# «3/8, porque el 8 no cambia, digo 3/16»: said over again after the reason.
_CORRECTS = re.compile(
    r"\b(?:porque|because)\b.*(?:\b(?:digo|quise decir|mejor|i mean|i meant)\b"
    r"|[.,;:!…]\s*(?:(?:ah|uy|oh|ay),? )?no(?:,|,? (?:espera|perd[oó]n|wait|sorry)\b))"
    r"[\s,:.…]*(?P<now>\w.*)",
    re.IGNORECASE | re.DOTALL,
)


def _corrected(words: str, question: Question, language: str) -> str:
    """A turn, or only what corrects it when that is no more than an answer: a
    number, or one of the options."""
    if (found := _CORRECTS.search(_typed(words))) is None:
        return words
    said = _tokens(_lettered(found["now"], question.names, language), language)
    left = [token for token in _named(said) if token not in _WITH_AN_ANSWER]
    # «24, porque 4 por 5, digo 6» corrects the reason.
    options = [_tokens(option, language) for option in (*question.keys, *question.options)]
    options += [_name_of(name, question.names, language) for name in question.names]
    known = left in options or (left == _numbers(left)[:1] and not question.options)
    return found["now"] if left and known else words


def _gives_it(words: str, question: Question, language: str) -> bool:
    """Whether a turn gives the right answer, as said or as what it reasons that
    is the greater one."""
    if _torn_between_sums(words, question, language) or _went_wrong(words, question, language):
        return False
    given = any(says(one, question, language) for one in (words, _signs_said(words)))
    reasoned = _reasoned(words, question, language)
    if reasoned is None or _with_another(words, question, language):
        return given
    return reasoned.option in question.keys or (given and reasoned.leaves(question))


def _went_wrong(words: str, question: Question, language: str) -> bool:
    """Whether they take their answer back for how they came to it, and give none after:
    «creo que 14, pero sumé el 8 dos veces»."""
    how = went_wrong(plain(_typed(words)))
    return bool(how) and not _has_the_key(how, question, language)


# «Es 14, pero 15 también»: no more one than the other.
_AND_ANOTHER = re.compile(
    r"\b(?:pero|but)\b(?=[^.!?]*\b(?:tambien|too|also|as well)\b)(?P<other>[^.!?]*)"
)


def _with_another(words: str, question: Question, language: str) -> bool:
    found = _AND_ANOTHER.search(plain(words))
    if found is None:
        return False
    others = any(_has_the_key(found["other"], one, language) for one in _others(question))
    numbers = _digits(" ; ".join(question.keys), language)
    return others or bool(numbers and _digits(found["other"], language) - numbers)


# Their «sí», which is no if once its accent is gone.
_A_YES = re.compile(r"\bsí\b|\bsi\b(?= *[,.;!])", re.IGNORECASE)
_MORE_SIGN = re.compile(r"(?<![-=<>])>(?![>=])")
_LESS_SIGN = re.compile(r"(?<![<=>])<(?![-<=>])")


@dataclass(frozen=True)
class _Reasoned:
    """The option that a turn says is the greater one, or the lesser if that is
    asked, whether as what it concludes, and those it does not end on: «3/4 es
    mayor… no, 2/5»."""

    option: str
    concludes: bool
    left: frozenset[str]

    def leaves(self, question: Question) -> bool:
        return question.right not in self.left


def _reasoned(words: str, question: Question, language: str) -> _Reasoned | None:
    """A turn about a question that asks which is greater (``greater``). None
    when the question asks something else, or its options are not told apart."""
    asked, names = _which(question), _rivals(question, language)
    # An option that is an expression has its own way to be read.
    if not asked or any(map(question.as_expression, (*question.options, question.right))):
        return None
    if len(names) < 2 or any(not name or len(_numbers([*name])) > 1 for name in names):
        return None
    places = {name: f"@{at}" for at, name in enumerate(names)}

    def placed(text: str) -> list[str]:
        tokens = _tokens(_lettered(text, question.names, language), language)
        rest = [_LEFT.get(token, token) for token in tokens if token not in _ARTICLES]
        read: list[str] = []
        while rest:
            here = (name for name in places if tuple(rest[: len(name)]) == name)
            name = max(here, key=len, default=None)
            read.append(places[name] if name else rest[0].replace(" ", "_"))
            rest = rest[len(name or "1") :]
        return read

    less = _wins(replace(question, text=asked)) is IS_LESS
    about = greater.asked(placed(asked), less=less, many=len(names))
    if about is None:
        return None
    said = _LESS_SIGN.sub(" es menor que ", _MORE_SIGN.sub(" es mayor que ", _typed(words)))
    turn = greater.Turn(placed(_A_YES.sub(" ", said)), about)
    one, concludes = turn.wins() or ("", False)
    option = next((names[name] for name, place in places.items() if place == one), "")
    left = (names[name] for name, place in places.items() if place != one)
    if not one:
        left = (names[name] for name, place in places.items() if not turn.leaves(place))
    return _Reasoned(option, concludes, frozenset(left))


def _rivals(question: Question, language: str) -> dict[tuple[str, ...], str]:
    """The options that a question compares, each by its number or its name.
    With no options, the numbers it asks about: «¿qué es mayor, 3/4 o 2/5?»."""
    numbers = tuple(dict.fromkeys(_numbers(_tokens(_which(question), language))))
    options = question.options or (numbers if question.right in numbers else ())
    names: dict[tuple[str, ...], str] = {}
    for option in options:
        tokens = _tokens(option, language)
        if greater.OF_NO_ONE.isdisjoint(tokens):
            name = _numbers(tokens) or _name_of(option, question.names, language)
            names[tuple(name)] = option
    return names


def _which(question: Question) -> str:
    """The sentence of a question that asks which one is more, or less."""
    sentences = [one[one.rfind("¿") + 1 :] for one in SENTENCE.findall(question.text)]
    asking = [one for one in sentences if "?" in one] or sentences
    ways = {one: ways for one in asking if (ways := _wins(replace(question, text=one)))}
    return next(iter(ways)) if len(set(ways.values())) == 1 else ""


def _expression_given(
    words: str, question: Question, language: str
) -> tuple[expressions.Expression, str] | None:
    """The expression that the words give as the answer, and the text with no
    more than it cut out. The question's own are not theirs to give, but for
    its options."""
    whole = question.expression
    if whole is None:
        return None
    ways = map(question.as_expression, (*question.keys, *question.options))
    of_it = {form for way in ways if way is not None for form in (way.form, *way.in_order)}
    asked = expressions.forms(question.expressions_in(question.text, language)) - of_it
    said = question.expressions_in(words, language)
    given = expressions.given(said, whole, asked)
    return given and (given, f"{said.text[: given.start]} {said.text[given.end :]}")


def _worths(text: str, question: Question, language: str) -> set[Fraction]:
    """The numbers of a text, with their signs."""
    found = question.expressions_in(text, language).found
    sides = (side for one in found for side in one.sides or (one,))
    return {side.worth[0] for side in sides if side.kind == "number"}


def _only_below_zero(words: str, question: Question, language: str) -> set[Fraction]:
    """The key's own number when they only say it with a minus that it has not."""
    if any(map(question.as_expression, question.keys)):
        return set()
    keys = [_numbers(_tokens(key, language)) for key in question.keys]
    values = {_worth(numbers[0]) for numbers in keys if len(numbers) == 1}
    given = _worths(words, question, language)
    return {-value for value in values if value and -value in given and value not in given}


def _only_with(beside: str, question: Question, language: str) -> bool:
    """Whether the words beside a number only go with an answer."""
    words = _words(_tokens(_typed(beside), language))
    asked = _words(_tokens(question.text, language))
    return _known(words, _may_say("", question) | _WITH_A_SIGN, asked)


def _without_its_sign(words: str, question: Question, language: str) -> str:
    """The number of the key, when they say it without its sign."""
    whole = question.expression
    if whole is None or whole.kind != "number" or whole.worth[0] >= 0:
        return ""
    said = question.expressions_in(words, language)
    given = expressions.given(said, whole)
    lost = given is not None and given.kind == "number" and given.worth[0] == -whole.worth[0]
    if not (lost and _only_with(expressions.beside(said, given), question, language)):
        return ""
    return said.text[given.start : given.end].strip()


# A number typed with its sign, and not one taken from another.
_BELOW_ZERO = re.compile(r"(?<![\w)])(?<![\d)] )(?<!\b[a-zA-Z] )[-−–](\d+(?:[.,]\d+)?(?:/\d+)?)")
_ITS_REASON = re.compile(r"(?<=\w)\W+(?:porque|because)\b.*", re.IGNORECASE | re.DOTALL)


def _says(words: str, right: str, question: Question, language: str) -> bool:
    """Whether they give this answer, alone or inside a sentence."""
    words = _after_a_but(_typed(words), question, language)
    alone = _without_what_follows(words, right, question, language)
    if _ASKS_WHAT_IT_IS.search(alone):
        return False
    ways = [words, alone, _CHOOSES.sub("", alone)]
    if question.as_expression(right) or not _numbers(_tokens(right, language)):
        # A plain number has its own way to tell it (``_concludes``).
        ways.append(_CHOOSES.sub("", _settled(alone)))
    return any(_gives(way, right, question, language) for way in dict.fromkeys(ways) if way)


# «−4? No sé», and not «−4, no sé por qué».
_DOUBTED = re.compile(
    r"\b(?:no (?:lo )?se|no estoy segur[oa]|not sure|don ?t know)\b"
    r"(?! (?:(?:muy )?bien )?(?:por que|porque|como|explicar\w*|why|how)\b)"
)
# «¿Qué es obtuso?», and not «creo que es obtuso».
_ASKS_WHAT_IT_IS = re.compile(
    r"\bqué (?:es|son|significa)\b"
    r"|(?:^|[¿.,;!?])\s*(?:y |pero )?que (?:es|son|significa)\b[^.!?]*\?",
    re.IGNORECASE,
)
# An option chosen: «ya cambio a la B», «me quedo con la B». Not «¿y si cambio a la B?».
_CHOOSES = re.compile(
    r"(?<!\bsi )(?<!\bif )(?:\bno, )?\b(?:me (?:quedo con|voy (?:con|por|a))|voy con"
    r"|cambio (?:(?:de )?(?:la|el|mi) \w+ )?(?:al?|por)|elijo|escojo|prefiero"
    r"|(?:i(?:['’](?:ll|m|d)| will| am| would)? )?(?:now )?"
    r"(?:(?:chang|switch|go|stick|stay)(?:e|ing)? (?:to|with|for)|pick|choose))\b"
    r"(?![^.!?]*\?)",
    re.IGNORECASE,
)
# What a student who thinks aloud settles on comes after one of these.
_SETTLES = re.compile(
    r"\b(?:o ?sea|entonces|as[ií] que|por eso|(?<!no )digo|m[aá]s bien|then|so|i mean|actually"
    r"|no,? (?:espera|perd[oó]n|wait|sorry)|mentira)\b"
    r"|(?:^|[.,;:!?…]\s*|\bya,? )mejor\b(?! que\b)",
    re.IGNORECASE,
)
_SUPPOSES = re.compile(r"\b(?:si|if)\b", re.IGNORECASE)


def _settled(words: str) -> str:
    """What comes after the last word that draws the answer from the rest: «la
    grande… ah, no espera, entonces es la chica». Nothing after an if."""
    last = max((found.end() for found in _SETTLES.finditer(words)), default=0)
    return "" if _SUPPOSES.search(words[:last]) else words[last:].lstrip(" .,;:…")


_MAY_BE = re.compile(
    r"\b(?:no se si|no estoy segur[oa] si|puede ser|podria ser|tal vez|quizas?|capaz|de repente"
    r"|maybe|might be|i don t know if|i m not sure if)\b"
)


def _after_a_but(words: str, question: Question, language: str) -> str:
    """A turn from its «pero», when nothing but another answer comes after it:
    «dije la chica, pero es la grande», «24, porque… no, 18»."""
    names = [_name_of(name, question.names, language) for name in question.names]
    if any(not _ENDS_IT.isdisjoint(name) for name in names):
        return words
    for but in _BUT.finditer(words):
        after = words[but.end() :]
        maybe = _lettered(_MAY_BE.sub(" ", _bare(after)), question.names, language)
        left = [token for token in _named(_tokens(maybe, language)) if token not in _WITH_AN_ANSWER]
        if left and _bare(words[: but.start()]) and (left in names or left == _numbers(left)[:1]):
            return after
    return words


_BUT = re.compile(r"\b(?:pero|but)\b|(?<=[.,;:?!…] )(?:entonces |ah )?no,", re.IGNORECASE)
# Few type the mark: «24 dale la siguiente».
_NEW_SENTENCE = re.compile(
    r"(?<=[.!?…,;])\s+(?=\S)|\s*(?=¿)|\s+(?=(?:dale|siguiente|listo|vamos|next)\b)"
    rf"|(?<=\w)\s+(?={BEGINS})",
    re.IGNORECASE,
)
_SENTENCES = re.compile(r"(?<=[.!?…])\s+(?=\S)|\s*(?=¿)")
_BEGINS = r"(?:(?:y|pero|ah|oye|ok|ya|ahora|entonces|aule|profe|and|but|so|now|hey) )*"
# A question of theirs about something else than which one is the answer.
_ASKS_MORE = re.compile(
    _BEGINS + r"(?:por que|para que|como|donde|que (?:significa|quiere decir|hago|sigue|es eso)"
    r"|me (?:lo |la )?(?:explicas|dices|cuentas)|why|how|where"
    r"|what (?:does|do i|now|next|s next))\b"
)
_ASKS_LEAVE = re.compile(
    _BEGINS
    + r"(?:(?:l[oa]s?|me) )?(?:(?:puedo|podemos|debo|tengo que)|(?:can|should|do|may) (?:i|we)"
    r"|(?<=l[oa] )(?!cambio)\w+o)\b"
)
# What does not go with either: a doubt, or which one it is.
_STILL_IN_DOUBT = _DENIES | frozenset(
    "o u or mal wrong error mejor cambiar change cual cuales which cuanto cuanta cuantos cuantas "
    "many much".split()
)
_GOING_ON = frozenset(
    "siguiente proxima pregunta listo lista dale venga vamos sigamos seguimos sigue seguir "
    "continua continuemos pasa pasar pasemos pasamos dame ponme quiero gracias facil next ready "
    "done let go move give another question easy thanks".split()
)
_GOES_WITH_IT = frozenset(
    "la una otra a con de y ya ok ahora mas por favor porfa aule profe esta puedo podemos ir the "
    "one on to me s i we can want now please and".split()
)


def _is_its_working(text: str, right: str, question: Question, language: str) -> bool:
    """Whether a text only says how they came to an answer that is a number: «sumé el 8 de
    la A con el 6 de la B», of 14."""
    key = _numbers(_tokens(right, language))
    answer = _worth(key[0]) if len(key) == 1 else None
    if answer is None or question.as_expression(right) or TAKES_IT_BACK.search(_bare(text)):
        return False
    said = _tokens(_lettered(in_words(_typed(text)), question.names, language), language)
    words, asked = _words(said), _tokens(question.text, language)
    drawn = bars.of(question.show)
    labels = {_LETTER_A, *_words(_tokens(" ; ".join(bar.label for bar in drawn), language))}
    may_say = _may_say(right, question) | SMALL | labels
    if "?" in said or not words.isdisjoint(_STILL_IN_DOUBT | _ASKS | {"pero", "but"}):
        return False
    if not _known(words, may_say, _words(asked)):
        return False

    def read(tokens: list[str]) -> list[Word]:
        return [(token, _worth(token) if token[0].isdecimal() else None) for token in tokens]

    return comes_to(
        read(said),
        answer,
        (numbers_of(read(asked)), [bar.value for bar in drawn]),
        names_them=not words.isdisjoint(_of_its_own(asked) | labels),
    )


def _without_what_follows(words: str, right: str, question: Question, language: str) -> str:
    """A turn without what comes after its answer, which is ``right``, when that takes
    nothing of it back: another question asked for, one of their own, or how they came to
    it. «Obtuso. Dale la siguiente», «¡24! ¿Y lo escribo?», «24, multipliqué 4 por 6», and
    not «¿24? No sé» nor «24. No, 18»."""
    asked = _tokens(question.text, language)
    its_own = _digits(question.text, language) - _digits(" ; ".join(question.names), language)
    names = [_name_of(name, question.names, language) for name in question.names]

    def harmless(sentence: str, doubted: bool) -> bool:
        said, told = _bare(sentence).split(), _tokens(sentence, language)
        if not {*said} - _GOES_WITH_IT - _GOING_ON and not _GOING_ON.isdisjoint(said):
            # With two to choose from, «la otra» may be the other one.
            return len(question.options) != 2 or "la otra" not in " ".join(said)
        if "?" not in sentence or not _STILL_IN_DOUBT.isdisjoint(said):
            return False
        if _ASKS_LEAVE.match(" ".join(said)) is None and (
            doubted or _ASKS_MORE.match(" ".join(said)) is None or _words(told) <= _words(asked)
        ):
            return False
        named = any(name and _within(name, _named(told)) for name in names)
        return not named and _digits(sentence, language) <= its_own

    for at in (found.end() for found in _NEW_SENTENCE.finditer(words)):
        answer, rest = words[:at], _SENTENCES.split(words[at:])
        if not _bare(answer):
            continue
        left = [one for one in rest if _bare(one) and not harmless(one, "?" in answer)]
        if not left or _is_its_working(" ".join(left), right, question, language):
            return answer.strip() if any(map(_bare, rest)) else words
    return words


def _gives(words: str, right: str, question: Question, language: str) -> bool:
    """Whether they give this answer: its numbers, in digits or in words, or
    the text of its option. False when that is not plain, which says nothing
    against them."""
    if whole := question.as_expression(right):
        given = _expression_given(words, replace(question, right=right), language)
        if given is None or given[0].form != whole.form:
            return False
        said = question.expressions_in(words, language)
        # "3 × 4" beside "4 × 3": only the order tells them apart.
        rivals = [question.as_expression(option) for option in question.options if option != right]
        ordered = any(rival is not None and rival.form == whole.form for rival in rivals)
        if whole.kind in ("number", "numbers"):
            if _DOUBTED.search(_bare(said.text[given[0].end :])):
                return False
            # And the numbers of the question, to be put in order.
            there = expressions.forms(question.expressions_in(question.text, language))
            ordered = ordered or (whole.kind == "numbers" and there.issuperset(whole.in_order))
            if ordered and given[0].in_order != whole.in_order:
                return False
            # Nobody says a sum by chance, whatever else the turn has. A number may be.
            return _only_with(expressions.beside(said, given[0]), question, language)
        if ordered:
            itself = said.text[given[0].start : given[0].end]
            return _numbers(_tokens(itself, "es")) == _numbers(_tokens(right, "es"))
        return True
    key = _tokens(right, language)
    if not _MINUS.isdisjoint(right) or {"menos", "minus"}.intersection(key):
        # A sign, which the hearing writes in many ways or not at all.
        return False
    said = _answering(_lettered(words, question.names, language), _numbers(key), question, language)
    asks_first = not _ASKS.isdisjoint(said)
    asked = _tokens(question.text, language)
    may_say = _may_say(right, question) - _DENIES
    others = [_tokens(option, language) for option in question.options if option != right]
    numbers = _numbers(key)
    answer = _ITS_REASON.sub("", words)
    if any(_written(below[1]) in numbers for below in _BELOW_ZERO.finditer(answer)):
        # "-6" is no 6, though no option has a sign.
        return False
    if numbers and all(_numbers(other) != numbers for other in others):
        # «12 más 12 son 24» may be of another problem that comes to the same.
        rest = [number for number in _numbers(said) if number not in numbers]
        of_it = _digits(right, language)
        its_own, others_own = question.numbers - of_it, _digits(" ; ".join(rest), language) - of_it
        if len(rest) > 1 and its_own and others_own and its_own.isdisjoint(others_own):
            return False
        near = _NOT_QUITE.search(" ".join(said))
        if near and near[1] in numbers and IS_MORE.isdisjoint(key) and IS_LESS.isdisjoint(key):
            return False
        # «Faltan 5 para llegar a 12»: what comes after says what it is for.
        aim = next((i for i, t in enumerate(said) if t in _FOR and _numbers(said[:i])), len(said))
        spans = [] if asks_first else [said, said[:aim]]
        if not set(numbers) & set(_numbers(asked)):
            # Not of a number the question gives, nor of one they ask about.
            given = _given(said)
            if "?" in given and all(f.right for f in claims.check(words, [], [], language).facts):
                # «4, 8, 12, 16, 20. ¿son 20?» only asks whether it is right.
                given = [token for token in given if token != "?"]
            spans += [given] if "?" not in given else []
            worked_out = "?" in said and _works_it_out(words, numbers, language)
            spans += [
                _ends_on(said, numbers, worked_out=worked_out),
                _concludes(words, numbers, question, language),
            ]
        return any(
            _numbers(span) == numbers and _known(_words(span), may_say, _words(asked + key))
            for span in spans
        ) or _beside_its_pieces(words, numbers, question, language)

    name = _name_of(right, question.names, language)
    if (all_of_it := _with_its_but(words, question, language)) is not None:
        told, beside = all_of_it
        return told == name and set(beside) <= may_say
    if none := {_NONE[word] for word in name if word in _NONE}:
        name, said = [_NONE.get(word, word) for word in name], _none(said)
        may_say |= none | _GO_WITH_NONE
    told = _named(said)
    if asks_first or not name or set(name) <= _YES_OR_NO or not _within(name, told):
        return False
    for option in question.options:
        other = _name_of(option, question.names, language) if option != right else []
        if other == name or (other and _within(other, told) and not _within(other, name)):
            return False
    may_say |= set(_numbers(asked))
    if len(name) > 1 and not _DENIES.isdisjoint(name):
        # An option, or another way to say it, may be a no: «no es posible».
        at = next(at for at in range(len(told)) if told[at : at + len(name)] == name)
        return set(told[:at] + told[at + len(name) :]) <= may_say
    if len(name[-1]) == 1:
        may_say |= _PICKS_A_LETTER | {*name}
    if set(told) <= may_say:
        return True
    # «Creo que rojo, el 8 es el más grande»: the answer, and why beside it.
    why = may_say | _MOST | question.numbers
    parts = [_named(part) for part in _parts(said)]
    names = [part for part in parts if _within(name, part)]
    return bool(names) and all(set(part) <= (may_say if part in names else why) for part in parts)


# What parts a turn that gives its reason: «los 7 no se suman entonces quedan igual».
_REASONS = re.compile(r"(?<!\S)(?:porque|entonces|asi que|por eso|because|then|so)(?!\S)")
# «Los 7 no se suman», which is no «no sé».
_DO_NOT = re.compile(r"\bno se (?=\w+n\b)")
_IS_NOT = re.compile(r"\bno (?:es|son|creo|puede|sea|sean)\b|\b(?:not|isn t|aren t)\b")
_ENDS_IN_NO = re.compile(r"(?:^| )no(?: (?:creo|es)(?: (?:asi|eso))?)?$")
_ENDS_DENYING = re.compile(r"\b(?:no (?:es|son|creo|seria)|not|isn['’]?t|aren['’]?t)$")


def _beside_its_pieces(words: str, numbers: list[str], question: Question, language: str) -> bool:
    """Whether they give a fraction in words of its own, and speak of its pieces
    in the rest: «5/7?? los 7 no se suman entonces quedan igual, 5 séptimos
    creo». Not with another number, nor with anything that takes it back."""
    if len(numbers) != 1 or "/" not in numbers[0] or _wins(question):
        return False
    if TAKES_IT_BACK.search(_DO_NOT.sub("", _bare(words))):
        return False
    line = " ".join(token.replace(" ", "_") for token in _tokens(_typed(words), language))
    said = _parts(_in_one(_REASONS.sub(" , ", line), numbers, question))
    given = [part for part in said if numbers[0] in part]
    there = {*question.numbers, *numbers}
    pieces = {piece for one in there if "/" in one for piece in one.split("/")}
    may_say = _may_say(numbers[0], question) - _DENIES
    asked = _words(_tokens(f"{question.text} {numbers[0]}", language))

    def of_its_pieces(part: list[str]) -> bool:
        told = _words(part)
        if _ENDS_IN_NO.search(" ".join(part)) or told & (_STILL_IN_DOUBT - _DENIES):
            return False
        if part[0] in ("si", "if", "pero", "but", "aunque") and len(part) > 1:
            return False
        about = any(len(word) > 3 for word in told - _WITH_AN_ANSWER)
        return (
            _ASKS.isdisjoint(told) and (not _numbers(part) or about) and {*_numbers(part)} <= pieces
        )

    return bool(given) and all(
        {*_numbers(part)} == {*numbers} and _known(_words(part), may_say, asked)
        if part in given
        else of_its_pieces(part)
        for part in said
        if part
    )


# Where the end of a turn is read alone: at its marks, and at what draws it from the rest.
_DRAWN = (
    r"\b(?:entonces|o ?sea|as[ií] que|por eso|es decir|digo|mejor|marco|elijo|so|then|i mean)\b"
)
_CUTS = re.compile(
    rf"(?:[.,](?!\d)|[;:?!…¿¡]|(?P<draws>=|{_DRAWN})"
    r"|\b(?:y|and)(?= (?:es|son|da|dan|sale|creo|me|la|el|queda\w*|it|is|i)\b))\s*",
    re.IGNORECASE,
)
# And where one thing offered as the answer ends, and another begins.
_OFFERED = re.compile(
    rf"(?:[.,](?!\d)|[;:!…¿¡]|(?<=\?)(?!\?)|\b(?:y|porque|and|because)\b|{_DRAWN})\s*",
    re.IGNORECASE,
)
_ENDS_AT = re.compile(r"\b(?:porque|because|pero|but)\b", re.IGNORECASE)
# What puts another one beside it.
_OR = re.compile(r"\b(?:o|u|or|tambi[eé]n|too|also)\b", re.IGNORECASE)
_COUNTED = re.compile(r"\d+(?:\s*,\s+\d+){2,}")
_UNSAID = re.compile(
    r"\b(?:al reves|other way|(?:me|estoy) (?:equivo|confund)\w+|mentira|esta\w* mal|wrong|mistake"
    r"|wait)\b"
)


def _as_passed(words: str, question: Question, language: str) -> Passed:
    """How they say the right answer that the model has checked."""
    reasoned = _reasoned(words, question, language)
    if reasoned and (reasoned.option not in ("", *question.keys) or not reasoned.leaves(question)):
        return "either"
    if _went_wrong(words, question, language):
        return "either"
    known = _digits(" ; ".join((*question.keys, *question.options)), language)

    def last_of_a_count(found: re.Match[str]) -> str:
        """«6, 12, 18, 24» says none but the last, unless all of them are options."""
        options = _digits(found[0], language) <= known
        return found[0] if options else f", {found[0].rsplit(',', 1)[1]}"

    words = _COUNTED.sub(last_of_a_count, words)
    for cut in [*reversed([*_CUTS.finditer(words)]), None]:
        before, end = (words[: cut.end()], words[cut.end() :]) if cut else ("", words)
        if not (_bare(end) and says(end, question, language)):
            continue
        # What comes after a «porque» or a «pero» is not read there.
        after = [part for part in _ENDS_AT.split(end, maxsplit=1)[1:] if _bare(part)]
        if any(_in_doubt(part, question, language) for part in after):
            return "either"
        if cut and cut["draws"]:
            denied = _ENDS_DENYING.search(plain(words[: cut.start()]).rstrip())
            return "either" if denied else "right"
        # Another option just before, no more decided than this one: «¿12? ¿15?», «12, 15»,
        # and not «puse 12. Son 15».
        part, right = next(reversed(_offered(before, question, language)), ("", True))
        alone = all(len(_bare(one).split()) == 1 for one in (part, end))
        return "either" if not right and (alone or "?" in part and "?" in end) else "right"
    names_it = _wins(question) and any(
        _has_the_key(words, other, language) for other in _others(question)
    )
    if names_it or _in_doubt(words, question, language):
        return "either"
    last = [part for part in _OFFERED.split(words) if _bare(part)][-1]
    return "right" if _lands_on(last, question, language) else "unsure"


_EITHER = re.compile(r"(?:^|[\s.,;:?!…¿¡]+)(?:o|u|or)\s+(?!sea\b)", re.IGNORECASE)


def _torn_between_sums(words: str, question: Question, language: str) -> bool:
    """Whether they come to two answers and settle on neither, one of them the
    right one: «14 por 2 es 28 creo?? o son 16 sumando 14 + 2»."""
    if len(_digits(words, language)) < 3:
        return False
    keys = [_numbers(_tokens(key, language)) for key in question.keys]
    sides = [_results(side, language) for side in _EITHER.split(_typed(words))]
    # «¿16 o 28? 14 por 2 es 28» settles it: the last one comes to two.
    return any(
        before and len(after) == 1 and before[-1] != after[0] and [one] in keys
        for before, after in pairwise(sides)
        for one in (*before[-1:], *after)
    )


def _results(text: str, language: str) -> list[str]:
    """The numbers that a text says something comes to, with the one it begins
    by («28 si es 14 por 2»), or the only one it has."""
    said = _tokens(text.replace("=", " es "), language)
    said = [token for token in said if token not in _ARTICLES]
    numbers = _numbers(said)
    if len(numbers) == 1 and _words(said) <= _WITH_AN_ANSWER:
        return numbers
    begins = said[:1] == numbers[:1] and said[1:2] in (["si"], ["if"], ["creo"], ["sumando"], ["?"])
    # Not «es 14 por 2».
    goes_on = {*numbers, *"mas menos por entre plus minus times by over".split()}
    return numbers[: 1 if begins else 0] + [
        number
        for word, number, after in zip(said, said[1:], [*said[2:], ""], strict=False)
        if number in numbers and word in _GIVES and after not in goes_on
    ]


def _others(question: Question) -> list[Question]:
    """The question as if each of its other options were the right one."""
    options = [option for option in question.options if option not in question.keys]
    return [replace(question, right=option, accepts=()) for option in options]


def _offered(text: str, question: Question, language: str) -> list[tuple[str, bool]]:
    """What each part of a text gives as the answer, and whether it is the right
    one. «50 menos 10 es 40» gives none: what it comes to may be a step."""
    return [
        (part, one is question)
        for part in _OFFERED.split(text)
        if _bare(part)
        for one in (question, *_others(question))
        if says(part, one, language)
        and _digits(part, language) <= _digits(" ; ".join(one.keys), language)
    ]


def _in_doubt(text: str, question: Question, language: str) -> bool:
    """Whether a text offers another option, denies the answer or takes it back."""
    parts = [part for part in _OFFERED.split(text) if _bare(part)]
    named = [at for at, part in enumerate(parts) if _has_the_key(part, question, language)]
    after = _bare(" ".join(parts[max(named, default=0) :]))
    return (
        any(_IS_NOT.search(_bare(parts[at])) for at in named)
        or _ENDS_IN_NO.search(after) is not None
        or _UNSAID.search(after) is not None
        or not all(right for _, right in _offered(text, question, language))
        or any(
            _OR.search(part) and _has_the_key(part, other, language)
            for part in parts
            for other in _others(question)
        )
    )


def _lands_on(end: str, question: Question, language: str) -> bool:
    """Whether the last a turn says is the number of the answer, with a unit of
    their own or words the question has not: «me salen 40 soles»."""
    said = _tokens(_typed(end), language)
    numbers = _numbers(said)
    if not numbers or all(numbers != _numbers(_tokens(key, language)) for key in question.keys):
        return False
    after = said[len(said) - 1 - said[::-1].index(numbers[-1]) :]
    return (
        len(_words(after)) <= 2
        and _words(said).isdisjoint(_STILL_IN_DOUBT | _ASKS)
        and not _NOT_QUITE.search(" ".join(said))
        and not TAKES_IT_BACK.search(_bare(end))
    )


def _may_say(right: str, question: Question) -> frozenset[str]:
    """The words that go with an answer: those of any, its own, the question's
    and, where it asks which one wins, those that say so."""
    asked, wins = _words(_tokens(question.text, "es")), _wins(question)
    words = _WITH_AN_ANSWER | asked | wins | (_COMPARED if wins else frozenset())
    words |= {name for name, letter in expressions.NAMES.items() if letter in asked}
    if _MONEY.search(plain(right)):
        words |= {"sol", "soles"}
    if wins:
        # The one that lacks more is the lesser.
        words -= _LACKS - asked
    return (words - {"mas", "more"} if wins is IS_LESS else words) | set(_tokens(right, "es"))


def _with_its_but(
    words: str, question: Question, language: str
) -> tuple[list[str], list[str]] | None:
    """The option with a «pero» of its own that a turn has word for word, and
    what is beside it: «es barato pero no nuevo», which is not «es barato».
    None when it has none, and no option when it has two."""
    names = [_name_of(option, question.names, language) for option in question.options]
    said = _tokens(_lettered(_typed(words), question.names, language), language)
    turn = _named(_untagged(said))
    told = [name for name in names if not _ENDS_IT.isdisjoint(name) and _within(name, turn)]
    if len(told) != 1:
        return ([], []) if told else None
    at = next(at for at in range(len(turn)) if turn[at : at + len(told[0])] == told[0])
    return told[0], turn[:at] + _answer_part(["", *turn[at + len(told[0]) :]])


def _works_on(words: str, question: Question, language: str) -> bool:
    """Whether a turn has a number of the question besides its answer, or its
    answer could be to nothing else."""
    whole = question.expression
    if whole is not None and not (whole.kind == "number" and whole.worth[0] >= 0):
        return True
    its_own = _digits(question.text, language) - _digits(question.right, language)
    return not its_own.isdisjoint(_digits(words, language))


def _parts(said: list[str]) -> list[list[str]]:
    """A turn at its marks: «creo que rojo? el 8…» is two."""
    parts: list[list[str]] = [[]]
    for token in said:
        if token in _MARKS:
            parts.append([])
        else:
            parts[-1].append(token)
    return parts


def _has_the_key(words: str, question: Question, language: str) -> bool:
    """Whether the key is anywhere in the words, as an answer or not."""
    said = _tokens(_lettered(words, question.names, language), language)
    for right in question.keys:
        if whole := question.as_expression(right):
            if expressions.has(question.expressions_in(words, language), whole):
                return True
        elif numbers := _numbers(_tokens(right, language)):
            if set(numbers) <= set(_numbers(said + _answering(words, numbers, question, language))):
                return True
        elif (name := _name_of(right, question.names, language)) and (
            _within(name, said) or _within(_none(name), _none(said))
        ):
            return True
    return False


_NAMES_THE_SIGN = re.compile(r"\b(?:menos|negativ[oa]s?|bajo cero|minus|negative|below zero)\b")
_BY_ITS_PLACE = re.compile(
    r"\b(?:la|el|opcion|letra|alternativa|the|option|letter) "
    r"(?:[a-e]|primer[ao]?|segund[ao]|tercer[ao]?|cuart[ao]|ultim[ao]|first|second|third|fourth"
    r"|last)\b"
)
_AMOUNT = re.compile(r"\b(?:docena|decena|centena|mitad|medi[oa]|doble|triple)s?\b")


def _may_answer(words: str, question: Question, language: str) -> bool:
    """Whether a turn that code does not read as the answer may still be one:
    it has an amount («dos docenas»), or numbers that make it up («veinte y
    cuatro»), and for an answer in words, words of its own. Any other number
    answers something else, as a step of it."""
    if question.expression is not None:
        # Where an option is among them, only the tutor knows.
        chosen = _BY_ITS_PLACE.search(_bare(words)) or _NAMES_THE_SIGN.search(_bare(words))
        return chosen is not None or _means_the_key(words, question, language)
    said = _tokens(_lettered(words, question.names, language), language)
    key = _numbers(_tokens(question.right, language))
    if not key:
        return bool(_words(said) - _WITH_AN_ANSWER)
    parts = [worth for number in _numbers(said) if (worth := _worth(number)) is not None]
    return _AMOUNT.search(_bare(words)) is not None or (
        len(parts) > 1 and len(key) == 1 and sum(parts) == _worth(key[0])
    )


def _worth(number: str) -> Fraction | None:
    return answers.value(number.replace(" ", "+"))


def _means_the_key(words: str, question: Question, language: str) -> bool:
    """Whether a number of the words is worth the key's: 2/4 for 1/2."""
    if whole := question.expression:
        return expressions.comes_to(question.expressions_in(words, language), whole)
    key = _numbers(_tokens(question.right, language))
    worth = _worth(key[0]) if len(key) == 1 else None
    said = _tokens(words, language) + _answering(words, key, question, language)
    return worth is not None and any(_worth(number) == worth for number in _numbers(said))


def _another_value(words: str, question: Question, language: str) -> str:
    """The number the words give as the answer, strictly read, when it is
    neither right nor one that the question gives. "" for none. An expression
    that is a part of the key is a step."""
    if whole := question.expression:
        given = _expression_given(words, question, language)
        other = given[0] if given is not None else whole
        near = other.form == whole.form or other.comes_to(whole) or other.part_of(whole)
        if near or other.sides or whole.sides or whole.kind == "operation":
            return ""
        beside = expressions.beside(question.expressions_in(words, language), other)
        known = whole.kind == "expression" or _only_with(beside, question, language)
        return words if known else ""
    if not _numbers(_tokens(question.right, language)):
        return ""
    key = _numbers(_tokens(question.right, language))
    said = _numbers(_answering(words, key, question, language))
    given = _numbers(_tokens(question.text, language))
    if not said or said[-1] in given or _means_the_key(words, question, language):
        return ""
    wrong = replace(question, right=said[-1], options=(), accepts=())
    return said[-1] if says(words, wrong, language) else ""


_HOW_MANY = frozenset("cuanto cuanta cuantos cuantas many much".split())
_WHAT_VALUE = re.compile(
    r"\b(?:que|cual es(?: el| la)?|what(?: is)?(?: the)?) (?:fraccion|parte|porcentaje|numero"
    r"|cantidad|valor|resultado|suma|diferencia|fraction|part|percent(?:age)?|number|amount|value"
    r"|sum|difference|result)\b"
)
# What a question asked again may have, and is of no other one.
_ASKED_AGAIN = frozenset(
    "total entonces crees piensas dirias parece seria respuesta resultado think then would "
    "answer result".split()
)


def _told_as_it_asked(since: str, language: str) -> frozenset[str]:
    """The numbers of what the tutor asked last, and of what it told just before it. Not the
    one of a question of the sheet: «¿vamos con la pregunta 5?»."""
    sentences = SENTENCE.findall(since)
    asked = [at for at, sentence in enumerate(sentences) if asks(sentence)]
    if not asked:
        return frozenset()
    first = asked[-2] + 1 if len(asked) > 1 else 0
    told = " ".join(_tokens("".join(sentences[first : asked[-1] + 1]), language))
    return frozenset(re.findall(r"\d+", " ".join(_numbers(_NAMES_ONE.sub(" ", told).split()))))


def _may_come_of(value: str, numbers: frozenset[str]) -> bool:
    """Whether ``value`` may answer a problem with these ``numbers``: it is of them, or what
    two of them come to."""
    said = re.findall(r"\d+", value)
    if said and numbers.issuperset(said):
        return True
    pairs = permutations(map(int, numbers), 2)
    results = {n for a, b in pairs for n in (a + b, a - b, a * b, a / b if b else 0)}
    return len(said) == 1 and int(said[0]) in results


def _asks_a_step(since: str, question: Question, language: str) -> bool | None:
    """Whether the last thing the tutor asked is how many of something that is
    not what the question asks: a number then answers that. None when it asked
    for no number, as «¿cómo la pensaste?»."""
    asked = [sentence for sentence in SENTENCE.findall(since) if asks(sentence)]
    if not asked:
        return None
    tokens = _tokens(asked[-1], language)
    if sum_of_it := answers.asked_computation(asked[-1], language):
        key = _numbers(_tokens(question.right, language))
        if whole := question.expression:
            return whole.kind != "number" or answers.value(sum_of_it) != whole.worth[0]
        if len(key) != 1:
            return True
        return answers.value(sum_of_it) != _worth(key[0])
    if _HOW_MANY.isdisjoint(tokens) and not _WHAT_VALUE.search(" ".join(tokens)):
        return None
    own, numbers = _digits(question.text, language), _digits(asked[-1], language)
    last = " ".join(one for one in SENTENCE.findall(question.text) if asks(one))
    words = {word for word in _words(tokens) if len(word) > 3} - _ASKED_AGAIN - _wins(question)
    same = words <= _words(_tokens(last, language))
    if numbers:
        # With another number beside its own it asks for something else.
        return numbers != own and not (same and numbers <= _digits(last, language))
    return not same


_PRAISE = re.compile(
    rf"\b(?:{praise.JUDGES}|that ?s (?:it|right)|you ?re right)\b(?! {praise.OF_A_TRY})"
)
# «Sí, la moda es 14», said by the tutor, and not «si la moda es 14».
_A_YES_FIRST = re.compile(
    r"\W*(?:(?:[Aa]h|[Oo]h|[Cc]laro(?: que)?)\W+)?(?:[Ss][ií](?=\s*[,.:!])|[Ss]í|[Yy]es|[Yy]ep)\b"
    r"[\s,.:!¡]*(?:[A-ZÁÉÍÓÚÑ][^\W\d_]+\s*[,.:!][\s¡]*)?"
)


def _denies(said: list[str], question: Question) -> bool:
    """Whether the tutor's words deny something, and not with the «nunca» that
    is the answer."""
    if _NONE.keys().isdisjoint(_tokens(question.right, "es")):
        return not _DENIES.isdisjoint(said)
    return not (_DENIES - _NONE.keys()).isdisjoint(_none(said))


def _only_praises(reply: str, question: Question, language: str) -> bool:
    """Whether a reply says that they are right, and asks or denies nothing."""
    first = next(iter(SENTENCE.findall(reply)), "")
    return (
        _PRAISE.search(_bare(first)) is not None
        and "?" not in reply
        and not _denies(said := _tokens(reply, language), question)
        and _ENDS_IT.isdisjoint(said)
    )


def _confirmed(since: str, question: Question, language: str) -> bool:
    """Whether the tutor itself told the student that they had the right
    answer («¡Exacto! Son 24.»): it judged words that code did not read."""

    def only_says_it(sentence: str) -> bool:
        if not says(sentence, question, language):
            return False
        if (given := _expression_given(sentence, question, language)) is None:
            return True
        words = {word for word in _words(_tokens(given[1], language)) if len(word) > 1}
        return _known(words, _WITH_AN_ANSWER, _words(_tokens(question.text, language)))

    return _PRAISE.search(_bare(since)) is not None and any(
        "?" not in sentence and only_says_it(_PRAISE.sub(" ", plain(sentence)))
        for sentence in re.split(r"(?<=[.!?])\s+", since)
    )


def _says_yes_to_it(reply: str, question: Question, language: str) -> bool:
    """Whether the tutor says yes to the right answer, which the student had said
    in doubt, and says it again as the answer: «Sí, Ana, 15 es mayor que 8, y por
    eso 3/4 es la mayor». Not «sí, 3/4 es 15/20», which is a step of it."""
    name = _name_of(question.right, question.names, language)
    # A name of a chart is said with its number in a step too (``_takes_it``).
    by_name = not _numbers(_tokens(question.right, language))
    after_a_yes = False
    for sentence in SENTENCE.findall(reply):
        yes, opens = _A_YES_FIRST.match(sentence), praise.opening(sentence)
        told = opens.rest if opens else sentence[yes.end() :] if yes else sentence
        if (yes or opens or after_a_yes) and "?" not in told and _bare(told):
            if by_name:
                if _named(_tokens(told, language)) == name:
                    return True
                continue
            concluded = [cut.end() for cut in _CUTS.finditer(told) if cut["draws"]]
            if any(_gives_it(told[at:], question, language) for at in (0, *concluded[-1:])):
                return True
        after_a_yes = not _bare(told)
    return False


# What any question about numbers may have, whichever it is.
_OF_ANY_SUM = (
    _WITH_AN_ANSWER
    | _WORKS
    | _ASKS
    | frozenset("numero numeros number numbers missing operacion operation".split())
)


def _of_its_own(asked: list[str]) -> set[str]:
    """The words of a question that tell it from another."""
    return {word for word in _words(asked) if len(word) > 3} - _OF_ANY_SUM


def _stems(text: str) -> set[str]:
    """Its words, one or many of each, without those that any sentence has."""
    return {answers.stem(word) for word in _words(_tokens(text, "es")) - _ARTICLES - _OF_ANY_SUM}


# What a name of a chart is asked by, and what the tutor may call it: «la moda» is
# «lo más votado».
_THE_MOST = frozenset(
    "mas menos mayor menor moda favorito favorita preferido preferida most least fewest mode "
    "favorite favourite biggest highest tallest longest largest greatest smallest lowest "
    "shortest".split()
)
# One beside another, «más votos que el rojo», and not «más que los demás».
_BESIDE_ANOTHER = re.compile(
    r"\b(?:(?:mas|menos|mayor|menor)(?: \w+)? que|(?:more|less|fewer|\w+er)(?: \w+)? than)\b"
    r"(?! (?:(?:los |las |the )?(?:demas|otros|otras|others|rest)|todos|todas|ningun\w*|nadie|any))"
)
_SO_MANY_MORE = re.compile(r"\d (?:mas|menos|more|less|fewer)\b")
# Read with its accents: «mira si el azul es el más alto», and not «sí, el azul».
_IF = re.compile(r"\b(?:si|if|whether)\b", re.IGNORECASE)


def _only_names(sentence: str, numbers: set[str], language: str) -> bool:
    """Whether a sentence says that they are right and their number, and no
    more: «¡Sí, 4/9!»."""
    said = _tokens(_PRAISE.sub(" ", plain(sentence)), language)
    may_say = _WITH_AN_ANSWER | {"bien", "muy", "yes"}
    praised = _PRAISE.search(_bare(sentence)) or {"si", "yes", "bien"}.intersection(said)
    return bool(praised and numbers) and {*_numbers(said)} == numbers and _words(said) <= may_say


def _takes_it(reply: str, question: Question, language: str) -> bool:
    """Whether the tutor takes the right answer, which the student said among
    other words, in words of its own: «¡Exacto! Lo más votado es azul, con 7».
    A step of it is not taken for it: «¡Exacto! El azul tiene 7» does not say
    that it is the most, when that is asked, nor is any word of the question
    in «24 es par». Nor is it answered while the tutor still asks about it:
    «¿y cuál es la moda?»."""
    if claims.refuses(reply) or not claims.takes(reply, question.right, language):
        return False
    if question.expression is not None:
        # It is no number of a step: said as right, it is the answer.
        return any(
            "?" not in sentence and says(sentence, question, language)
            for sentence in SENTENCE.findall(reply)
        )
    given, key = _tokens(question.text, language), _tokens(question.right, language)
    name, numbers = _name_of(question.right, question.names, language), set(_numbers(key))
    if set(name) <= _YES_OR_NO or not numbers.isdisjoint(given):
        return False
    its_words = {word for word in _words(given) if len(word) > 3} - _ASKS
    sentences = SENTENCE.findall(reply)
    if any("?" not in one and _only_names(one, numbers, language) for one in sentences):
        return True
    asked = _tokens(" ".join(one for one in sentences if "?" in one), language)
    # With other numbers it is one more like it.
    still = _digits(reply, language) <= question.numbers
    if still and not (its_words | question.numbers).isdisjoint(asked):
        return False
    text = " ".join(given)
    the_most = not (
        numbers
        or _THE_MOST.isdisjoint(given)
        or _BESIDE_ANOTHER.search(text)
        or _SO_MANY_MORE.search(text)
    )
    of_it = _THE_MOST if the_most else _of_its_own(given) - _MOST
    if numbers:
        of_it |= set(_numbers(given))
    besides = [_name_of(one, question.names, language) for one in question.names]
    for sentence in sentences:
        said = _tokens(_lettered(sentence, question.names, language), language)
        told, line = _named(said), " ".join(said)
        if (
            (numbers <= set(told) if numbers else _within(name, told))
            and not of_it.isdisjoint(told)
            and "?" not in said
            and not _denies(told, question)
            and not _IF.search(sentence)
            and not _BESIDE_ANOTHER.search(line)
            and not (the_most and _SO_MANY_MORE.search(line))
            and not any(one and _within(one, told) and not _within(one, name) for one in besides)
        ):
            return True
    return False


# --- whether a reply goes on about a question already answered -----------------------

# Why, or how they knew; not «¿por qué no probamos otra?».
_ASKS_WHY = re.compile(
    r"\b(?:por que(?! no (?:\w+mos|pruebas|intentas)\b)|explica\w*"
    r"|(?:de|en) otra (?:forma|manera)|de otro modo"
    r"|como (?:lo |la |te )?(?:sabes|supiste|pensaste|hiciste|llegaste|sacaste|resolviste|salio)"
    r"|why(?! don t (?:we|you try)\b)|explain|how (?:do|did) you|(?:an)?other way)\b"
)
# They ask for help, or for a reason of their own.
_WONDERS = re.compile(
    r"\b(?:no (?:lo |te )?(?:entiendo|entendi)|ayuda\w*|explica\w*|por que"
    r"|don ?t (?:get|understand)|help|explain|why)\b"
)


def _of_the_same(reply: str, question: Question, language: str) -> bool:
    """Whether what a reply asks is still of the question: why, or its own
    words or numbers. With other numbers it is one more like it, but for one
    number in a why, which is what they might have answered instead: «¿y por
    qué no 12, que sería sumar?»."""

    def new(sentences: list[str]) -> int:
        return len(_digits(" ".join(sentences), language) - question.numbers)

    sentences = SENTENCE.findall(reply)
    asked = [sentence for sentence in sentences if asks(sentence)]
    whys = [sentence for sentence in asked if _ASKS_WHY.search(_bare(sentence))]
    if new([sentence for sentence in sentences if sentence not in whys]):
        return False
    if whys:
        return new(whys) <= 1
    tokens = _tokens(" ".join(asked), language)
    words = {word for word in _words(tokens) if len(word) > 3}
    own = _words(_tokens(question.text, language))
    return not question.numbers.isdisjoint(_digits(" ".join(asked), language)) or (
        len(words) > 1 and len(words & own) / len(words) > 0.6
    )


# --- which question the tutor is on, and whether the student wants another ----------


_QUESTION = frozenset(("pregunta", "question"))
_FOLLOWING = frozenset(("siguiente", "proxima", "next"))
# Asks about the question it names, and not whether to go to it.
_ASKS_ABOUT = re.compile(
    r"¿ ?(?:y )?(?:por )?que\b"
    r"|\b(?:cuant[oa]s?|cual(?:es)?|como|donde|what|how|why|which|where)\b"
)
# Whether to go on, whatever comes next. Not «¿cuántos son si seguimos sumando 3?».
_OFFERS_TO_GO_ON = re.compile(
    r"^(?!.*\b(?:cuant[oa]s?|how (?:many|much))\b).*"
    r"\b(?:segui(?:mos|r)|sigamos|continu(?:amos|ar|emos)|pas(?:amos|ar|emos)|list[oa]"
    r"|lo (?:que (?:sigue|viene)|siguiente)|go on|move on|keep going|continue|ready)\b",
    re.DOTALL,
)
# «una más antes de pasar a la pregunta cinco»
_COMES_LATER = re.compile(r"\b(?:antes de|before)(?: \w+){0,5} (?:pregunta|question)\b")


def _names(said: list[str], number: int, *, next_one: bool) -> bool:
    """Whether the tutor names a question: by its number, «la pregunta cinco»,
    or the ``next_one`` as that, «la siguiente pregunta»."""
    said = [token for token in said if token not in ("numero", "number")]
    return any(
        (one in _QUESTION and two == str(number))
        or (next_one and bool({one, two} & _QUESTION) and bool({one, two} & _FOLLOWING))
        for one, two in pairwise(said)
    )


def _goes_to(
    since: str,
    question: Question,
    now: Question,
    language: str,
    *,
    next_one: bool,
    proposed: bool,
) -> bool:
    """Whether the tutor goes to the question it names, and does not only say
    that it comes later: it says what goes before it («una más antes de la
    pregunta cinco»), or what it asks then has other numbers («una más y vamos
    a la pregunta cinco: 5 cajas con 7 lápices»), is of the one at hand
    (``now``), was asked before the name, or, unless ``proposed`` counts, is
    just whether to go («¿pasamos a la pregunta cinco?»)."""
    sentences = SENTENCE.findall(since)
    named = [
        at
        for at, sentence in enumerate(sentences)
        if _names(_tokens(sentence, language), question.number, next_one=next_one)
    ]
    if not named:
        return False
    before, name = sentences[: named[-1]], sentences[named[-1]]
    if _COMES_LATER.search(plain(name)):
        return False
    after = sentences[named[-1] + 1 :]
    others = _digits("".join((name, *after)), language) - question.numbers
    if others - {str(question.number), "1"}:
        return False
    if any(asks(sentence) for sentence in after):
        asked = [token for token in _tokens("".join(after), language) if token not in _ASKS]
        return _share(asked, now, language) <= _share(asked, question, language)
    if "?" in name:
        return proposed or _ASKS_ABOUT.search(plain(name)) is not None
    return not any("?" in sentence for sentence in before)


# «La pregunta de las cajas» or «de las 4 cajas», «volvamos a la torta»: a question by what it
# is about.
_GOES_BACK = (
    r"(?:(?:volv|regres|sig|segu|continu|retom)\w+(?: a| con)?|vamos (?:a|con)|ahora si,?"
    r"|(?:back|go|move|return)(?: on)? (?:to|with)|on with|now,?)"
)
_BY_ITS_STORY = re.compile(
    r"\b(?:la|el|the)(?: (?:pregunta|ejercicio|problema|question|problem|exercise|one))?"
    r" (?:del?|sobre|about|with|of) (?:(?:la|las|el|los|the) )?"
    r"(?:(?P<many>\d+|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|two|three|four|five|six"
    r"|seven|eight|nine|ten) )?(?P<about>[a-z]{3,})\b"
)
_BACK_TO_ITS_STORY = re.compile(
    rf"\b(?P<goes>{_GOES_BACK}) (?:(?:la|las|el|los|the|your) )?(?P<about>[a-z]{{3,}})\b"
)
# «Volvamos a la pregunta», «la pregunta ya está en la pantalla»: the one to answer.
_THE_SCREEN = r"(?:pantalla|pizarra|screen|board)"
_THE_QUESTION = (
    r"(?:la|tu|nuestra|esta|the|your|our|this) (?:pregunta|question)\b"
    r"(?! (?:\d|number|numero|del?|of|about|anterior|pasada|que ya))"
)
_THE_OPEN_ONE = re.compile(
    rf"\b(?P<goes>{_GOES_BACK}) {_THE_QUESTION}"
    rf"|\b{_THE_QUESTION}(?= (?:\w+ ){{0,3}}(?:en|on) \w+ {_THE_SCREEN}\b)"
)
_ON_THE_SCREEN = re.compile(rf"\b(?:en|on) \w+ {_THE_SCREEN}\b")
_NOT_YET = re.compile(
    r"\b(?:despues|luego|cuando|mas tarde|al terminar|later|after|then|when|whenever)\b"
)
# An offer to go back, and not the question itself: «¿qué te parece si volvemos a la torta?».
_OFFERS_IT = re.compile(
    r"\b(?:volvemos|regresamos|vamos|pasamos|seguimos|continuamos|quieres|te parece|list[oa]"
    r"|shall we|should we|want to|would you|ready)\b"
)


# «La que dejaste», "the one you skipped": with one left behind, it is that one.
_THE_ONE_LEFT = re.compile(
    r"\bla (?:pregunta )?que (?:nos |te )?(?:dejamos|dejaste|saltamos|saltaste"
    r"|qued[oa] (?:pendiente|abierta))\b"
    r"|\bthe (?:one|question) (?:that )?(?:we|you) (?:left|skipped)\b"
)
# And when it is the last one: «¿cerramos la última del examen?».
_THE_LAST_ONE = re.compile(
    r"\bultima (?:pregunta|del? (?:tu )?examen)\b[^.!?]*(?:\?|\b(?:pendiente|abierta)\b)"
    r"|\blast (?:question|one (?:of|in|on) (?:the|your) exam)\b[^.!?]*\?"
)


def _goes_back_to(
    said: str,
    question: Question,
    past: Question,
    language: str,
    *,
    next_one: bool,
    left: bool = False,
) -> bool:
    """Whether a reply goes on with ``question``, with ``past`` on the board. The last of
    the two it speaks of counts: «la primera eran 24. Ahora sí, la de la torta». To one they
    ``left``, an offer counts too. With nothing else at hand, what they asked for may be much
    like it: it is that one with its name or its numbers, and not for «vamos con cajas»."""

    def stems(text: str) -> set[str]:
        return {answers.stem(word) for word in _of_its_own(_tokens(text, language))}

    own, other = stems(question.text), stems(past.text)
    name = f"la pregunta {question.number}" if language == "es" else f"question {question.number}"

    def by_its_number(found: re.Match[str]) -> str:
        parts = found.groupdict()
        if "about" in parts and answers.stem(parts["about"]) not in own - other:
            return found[0]
        if left and "about" in parts and (parts.get("goes") or "").startswith("vamos"):
            return found[0]
        if not _digits(parts.get("many") or "", language) <= _digits(question.text, language):
            return found[0]
        return f"{parts.get('goes') or ''} {name}"

    text = plain(said)
    for names_it in (_BY_ITS_STORY, _BACK_TO_ITS_STORY, _THE_OPEN_ONE):
        text = names_it.sub(by_its_number, text)
    sentences = SENTENCE.findall(text)
    for at in range(len(sentences) - 1, -1, -1):
        sentence, tokens = sentences[at], _tokens(sentences[at], language)
        words = {answers.stem(word) for word in _of_its_own(tokens)} - _OF_A_REPLY
        rest = "".join(sentences[at:])
        offers = "?" in sentence and _OFFERS_IT.search(sentence.rsplit("¿", 1)[-1]) is not None
        if offers and not left:
            return False
        if _names(tokens, question.number, next_one=next_one):
            last = max(at for at, token in enumerate(tokens) if token in _QUESTION)
            if any(answers.stem(token) in other - own for token in tokens[last:]):
                # «La 5 es de una torta, pero en la primera, ¿cuántas cajas hay?»
                return False
            if _ON_THE_SCREEN.search(sentence) or (left and "?" in sentence):
                return True
            goes = _goes_to(rest, question, past, language, next_one=next_one, proposed=False)
            return goes and not _NOT_YET.search(sentence)
        if past.number and (_names(tokens, past.number, next_one=False) or words & (other - own)):
            return False
        numbers = _digits(sentence, language)
        told = past.number or _digits(question.text, language) <= _digits(text, language)
        if left and (offers or not told):
            continue
        if "?" in sentence and words & (own - other):
            # «¿Qué parte de la torta se comió?», in its words and with no other number.
            return len(words & own) / len(words) > 0.6 and numbers <= question.numbers | {"1"}
        if past.number and "?" in sentence and numbers and numbers <= past.numbers:
            return False
    return False


# What a reply says of any question.
_OF_A_REPLY = frozenset(
    map(
        answers.stem,
        "ahora entonces crees piensas dirias dice pregunta mira esta aqui think now then says "
        "question look here would".split(),
    )
)


def _puts(since: str, said: list[str], question: Question, here: float, language: str) -> bool:
    """Whether the tutor has said the question itself (``said``, the words of
    ``since``), and more of it than of the one at hand (``here``): most of it,
    or half with all its numbers. One of more numbers than words of its own
    has them said as it does (``_as_it_has_them``): a step of the one at hand
    may well have the same few, and ask for a number too."""
    asked = _tokens(question.text, language)
    numbers = set(_numbers(asked))
    enough = 0.5 if numbers and numbers.issubset(said) else 0.7
    if _share(said, question, language) <= max(here, enough):
        return False
    return len(_of_its_own(asked)) >= len(numbers) or _as_it_has_them(since, question, language)


# What anything may be said to do with a number: «¿cuántos tiene en 3 años?».
_HAVING = frozenset(map(answers.stem, "tiene tienen have".split()))


def _asks_in_short(since: str, question: Question, here: str, language: str) -> bool:
    """Whether the last thing the tutor asks is the question in fewer words than it
    has: all its numbers and no other, some of them not of the one at hand (``here``),
    and mostly its words or its options', one of them at least not of ``here``."""

    def stems(text: str) -> set[str]:
        # «110°» is said «110 grados».
        text = text.replace("°", " grados " if language == "es" else " degrees ")
        return {answers.stem(word) for word in _of_its_own(_tokens(text, language))}

    # «The one of 110 degrees», «una figura»: that 1 counts nothing.
    sentences, own = SENTENCE.findall(since), _digits(question.text, language) - {"1"}
    asked = [at for at, sentence in enumerate(sentences) if asks(sentence)]
    if not asked or own <= _digits(here, language):
        return False
    last, before = sentences[asked[-1]], sentences[max(asked[-1] - 1, 0) : asked[-1]]
    # «Volvamos a la que tenemos: ¿qué ángulo es el de 110 grados?» is asked after what leads
    # to it, and «Hay un ángulo de 110 grados. ¿Es agudo o recto?» tells it before it asks.
    for text in (re.split(r"[¿:]", last)[-1], last, "".join((*before, last))):
        if found := _digits(text, language) - ({str(question.number), "1"} - own):
            words = stems(text) - _OF_A_REPLY - _HAVING
            its_own = words & stems(" ; ".join((question.text, *question.options)))
            return found == own and bool(its_own - stems(here)) and 2 * len(its_own) >= len(words)
    return False


_SIGNS = str.maketrans(
    {"+": " mas ", "−": " menos ", "×": " por ", "*": " por ", "·": " por ", "÷": " entre "}
)
_TIMES = re.compile(r"(?<=\d) ?x ?(?=\d)", re.IGNORECASE)
_EQUALS = re.compile(r"=|\b(?:es )?igual a\b", re.IGNORECASE)
_SIGNS_SAID = {
    **dict.fromkeys(("mas", "plus"), "+"),
    **dict.fromkeys(("menos", "minus"), "-"),
    **dict.fromkeys(("por", "times", "x"), "×"),
    **dict.fromkeys(("entre", "by"), "÷"),
}


def _signs_said(text: str) -> str:
    """What is typed as it is said: «10 por 3 es 30» for "10x3 = 30"."""
    return _EQUALS.sub(" es ", _TIMES.sub(" por ", text).translate(_SIGNS))


def _sums(text: str, language: str) -> set[tuple[str, str, str]]:
    """The operations of a text, in order: 5 × 6, «cinco por seis»."""
    read = _tokens(text.translate(_SIGNS), language)
    said = [token for token in read if token not in ("dividido", "multiplicado", "divided")]
    return {
        (one, _SIGNS_SAID[sign], two)
        for one, sign, two in zip(said, said[1:], said[2:], strict=False)
        if sign in _SIGNS_SAID and one[0].isdecimal() and two[0].isdecimal()
    }


def _as_it_has_them(since: str, question: Question, language: str) -> bool:
    """Whether the numbers of a question are said as it has them: in one of
    its operations, or all in its order when it has none."""
    if sums := _sums(question.text, language):
        return not sums.isdisjoint(_sums(since, language))
    numbers = _numbers(_tokens(question.text, language))
    return _within(numbers, _numbers(_tokens(since, language)))


def _share(said: list[str], question: Question, language: str) -> float:
    """How much of a question's own words and numbers the tutor has said."""
    asked = _tokens(question.text, language)
    own = set(_numbers(asked)) | {word for word in _words(asked) if len(word) > 3}
    return len(own.intersection(said)) / len(own) if len(own) > 2 else 0.0


def _draws(drawn: Mapping[str, object] | None, question: Question) -> bool:
    """Whether the drawing up is the question's own, whatever words it has. A chart with
    a second series that the question's has not is another."""
    return (
        drawn is not None
        and question.show is not None
        and ("series" in drawn) is ("series" in question.show)
        and all(
            drawn.get(key) == value
            for key, value in question.show.items()
            if key == "kind" or not isinstance(value, str)
        )
    )


def _is_put_by(drawn: Mapping[str, object], question: Question, language: str) -> bool:
    """Whether a drawing puts the question: its own one, or a card that has it."""
    own = question.show or {}
    # One of words alone, as a map or some code, is its own only with those same words.
    figures = any(not isinstance(value, str) for value in own.values())
    if _draws(drawn, question) and (figures or all(drawn.get(key) == own[key] for key in own)):
        return True
    card = drawn.get("kind") == "exercise"
    return card and _is_told_in(visuals.text_of(dict(drawn)), question, language)


# What tells a problem of its own: with the names of things, or in words.
_TELLS = frozenset({"bar_chart", "plot", "table", "exercise"})
# What has only amounts.
_GROUPS = frozenset("counters dot_array fraction_bars fraction_circle bar_model rectangle".split())


def _is_the_bar(bar: bars.Bar, one: bars.Bar, language: str) -> bool:
    """Whether ``bar``, of a drawing that helps, is the bar ``one`` of the question's chart:
    with its value, and no name that it has not."""
    names, own = (_words(_tokens(f"{each.label} {each.series}", language)) for each in (bar, one))
    return bar.value == one.value and names <= own


def _written_drawings(question: Question) -> list[dict[str, object]]:
    """What code puts up after the question itself, of what is written for it."""
    written = question.written
    if written is None:
        return []
    shows = [written.alike.show] if written.alike else []
    if written.teach:
        shows += [written.teach.show, written.teach.show_truth]
    return [dict(show) for show in shows if show]


def _is_told_in(text: str, question: Question, language: str) -> bool:
    """Whether a text is the question, in more or less its words, with its
    numbers as it has them and no other. Without any, one more like it is not
    told apart."""
    own, found = _digits(question.text, language), _digits(text, language)
    others = found - own - question.numbers - {str(question.number), "1"}
    if not own or not own <= found or others or not _as_it_has_them(text, question, language):
        return False
    return _share(_tokens(text, language), question, language) > 0.5


_GREETING = re.compile(
    r"(?:(?:hola|holi|holis|alo|buenas|buenos dias|buenas (?:tardes|noches)|hello|hi|hey|oye"
    r"|estas ahi|me (?:escuchas|oyes)|are you there|can you hear me|aule)(?: |$))+"
)
# Read without accents or marks. Something done before the session, at school or
# in the exam itself, was not asked in it.
_BEFORE = re.compile(
    r"\b(?:examen|prueba|cole|colegio|escuela|clase|miss|exam|test|school|class)\b"
)
_ASKED_ALREADY = re.compile(
    "|".join(
        (
            r"\bya (?:me |nos )?(?:lo |la |eso |esa |esto )?(?:has |habias )?pregunt(?:aste|ado)\b",
            r"\bya (?:me |nos )?hiciste (?:esa|esta|la misma)\b",
            r"\bme (?:lo )?(?:acabas de preguntar|preguntaste (?:eso|lo mismo|antes|hace))\b",
            r"\bya (?:te )?(?:lo |la |eso )?(?:dije|respondi|conteste)\b"
            r"(?!.*\bno (?:lo |la )?se\b)",
            r"\bya (?:lo |la |esa |eso )?(?:hicimos|vimos|resolvimos|respondimos)\b",
            r"\b(?:otra vez|de nuevo) (?:lo mismo|la misma|esa pregunta|esa misma)\b",
            r"\bes la misma pregunta\b|\bme preguntas lo mismo\b",
            r"\byou(?: have| ve)? (?:already|just) asked\b",
            r"\byou asked (?:me )?(?:that|this|it) (?:already|before)\b",
            r"\bi(?: have| ve)? already (?:said|told|answered)\b(?!.*\bdon ?t know\b)",
            r"\bwe(?: have| ve)? already (?:did|done|saw|solved)\b",
            r"\bsame (?:question|thing) again\b|\bit ?s the same question\b",
        )
    )
)
_TOLD_ALREADY = re.compile(
    r"\bya (?:te )?(?:lo |la |eso )?(?:dije|respondi|conteste)\b"
    r"|\bi(?: have| ve)? already (?:said|told|answered)\b"
)
_TOLD_A_NUMBER = re.compile(
    rf"(?:{_TOLD_ALREADY.pattern})(?: (?:te|you|que|that|it|es|son|is)){{0,3}}"
    r" \d+(?! (?:veces|times)\b)"
)
_MISSED = (
    r"(?:falle|me equivoque|tuve mal|hice mal|respondi mal|salieron mal|estaban mal"
    r"|no (?:supe|sabia|respondi))"
)
_WANTS_ANOTHER = re.compile(
    "|".join(
        (
            r"\b(?:otras?|siguientes?|proximas?|demas) preguntas?\b",
            rf"\b(?:otras?(?! vez)|demas)(?: \w+){{0,5}} {_MISSED}\b",
            r"\bsiguiente (?:ejercicio|problema)\b",
            # «Otra, por favor», «pasemos a la siguiente», «¿y las otras?»; not
            # «otra vez», nor «otra pista».
            r"(?:^|\b(?:y|ver|veamos|quiero|dame|hazme|hagamos|muestrame|ensename"
            r"|(?:pasa|pasar|pasemos|pasamos|vamos|ir) a|(?:sigue|sigamos|seguimos) con) )"
            r"(?:el |la |las |los )?(?:otras?|siguientes?|proxima|demas)"
            r"(?: por favor| porfa| ya)?$",
            r"\b(?:next|another|other) (?:questions?|ones?)\b",
            r"\b(?:see|do|about) the (?:others|rest)$",
        )
    )
)
# «Las que fallé», and not «las otras que fallé»: one still open is one of them.
_WANTS_THE_MISSED = re.compile(
    rf"\b(?:cuales|preguntas)(?: \w+){{0,5}} {_MISSED}\b|\blas que {_MISSED}\b"
    r"|\bones i (?:missed|got wrong|did ?n ?t know)\b"
)
# They do not want it, or it is a question of theirs.
_NOT_ANOTHER = re.compile(
    r"\bno (?:quiero|quisiera|pas\w+|vamos)\b|\b(?:todavia|aun) no\b"
    r"|\b(?:tengo|hacerte|te hago|preguntarte|puedo hacer) (?:otra|una)\b"
    r"|\bdon ?t want\b|\bnot yet\b|\bi (?:have|ve got) another\b|\bask (?:you )?another\b"
)


def asks_to_go_on(said: str, *, asking: bool = False, still_open: bool = False) -> bool:
    """Whether the student says the question was asked already, or asks for
    another one. ``said`` has no accents or marks (``_bare``), and ``asking``
    says that it had a question mark: without one «me muestras otra vez la
    misma» is a complaint."""
    if _wants_another(said, still_open=still_open):
        return True
    rest = said_again.without_asking_for_it(said, asking=asking)
    return bool(_ASKED_ALREADY.search(rest) and not _BEFORE.search(said))


# Said alone, or with the few words that go with it, besides what an exercise
# takes as a call for help (``answers.to_check``). In Spanish, as the hints.
_AT_A_LOSS = re.compile(
    r"(?:(?:mm+|eh|ah|ay|uy|pues|aule|profe) )*"
    r"(?:no (?:(?:lo|la|me) )?(?:se|acuerdo|entiendo|sale)|no se me ocurre|no puedo|ayudame"
    r"|me ayudas|me puedes ayudar)"
    r"(?: (?:nada|esta|esa|eso|la respuesta|cual es|aule|profe|por favor))*"
)


# An option by its letter: «la B».
_A_LETTER = re.compile(r"\b(?:la|es|opcion|letra|alternativa) [a-z]\b(?! \w)")
# They say what they make of the question, or how they would go about it.
_THINKS = re.compile(
    r"\b(?:creo|pienso|parece|digo|seria|(?:hay|tengo|tenemos) que|respuesta|si esta|sum\w+"
    r"|rest[aoe]\w*|multiplic\w+|divid\w+|cuent\w+)\b"
)

_CLAUSE = re.compile(r"[;!?¿¡…]+|[,.:](?!\d)")


# Of the question they were just asked whether to go to.
_FORGOT = re.compile(r"\bno (?:(?:me|la|lo) )?(?:acuerdo|recuerdo|se)\b ?")
_NOT_OF_IT = re.compile(r"\b(?:no|ni|antes|despues|luego|por que)\b")
_THAT_ONE = re.compile(r"\b(?:cual|esa|la (?:que sigue|siguiente|proxima|otra))\b")
_OF_IT = re.compile(
    r"(?:(?:ok|si|ya|y|pero|a ver|cual|que|de|es|era|dice|decia|trata|trataba|pregunta|aule|profe"
    r"|esa|la (?:que sigue|siguiente|proxima|otra))(?: |$))*"
)


# «Mejor la dejamos», «sí, déjala», of the question they were asked whether to leave. Not
# «la dejamos en 10», of their answer.
_LEAVES_IT = re.compile(
    r"(?<!\bno )\b(?:la dej[ae]mos|dejala|dejarla|dej[ae]mosla)\b(?! (?:asi|como|en)\b)"
)


# Or of the one at hand, whatever they were asked: «¿podemos dejar esta?», «no quiero esta
# pregunta», "can we skip this one?". All that a clause says, but for how they ask it, why, and
# where to go: not «¿podemos dejar esta barra así?», «no quiero esta clase» nor «deja esta».
_THIS_ONE = (
    r"(?:(?:esta|esa)(?: pregunta)?|(?:este|ese) (?:ejercicio|problema)|la pregunta"
    r"|el (?:ejercicio|problema))"
)
_LEAVES_THIS_ONE = re.compile(
    r"^(?:(?:y|ya|pero|pues|mejor|entonces|bueno|ok|si|oye|ay|uy|aule|profe|miss|por favor|porfa"
    r"|creo que|la verdad|please|sorry|hey|maybe|then) )*"
    r"(?:"
    r"(?:(?:por que no|(?:yo )?(?:me |nos )?(?:quiero|quisiera|prefiero|puedo|podemos|podria"
    r"|podriamos)|me dejas"
    r"|vamos a|se puede) )?(?:"
    r"(?:dejar|dej[ae]mos|saltar(?:me|nos)?|saltemos|saltemonos|(?:nos )?saltamos|pasemos)"
    rf" {_THIS_ONE}"
    r"|cambi(?:ar|emos|amos) (?:de|esta|la|este) (?:pregunta|ejercicio|problema)"
    r"|dejarla|saltar(?:la|mela|nosla)|dej[ae]mosla|saltemosla)"
    r"|(?:me |nos )?la (?:(?:puedo|podemos|podriamos|quiero) (?:dejar|saltar)|dej[ae]mos|saltamos)"
    r"|(?:(?:yo )?no quiero (?:mas )?(?:(?:hacer|resolver|responder|contestar|seguir con) )?"
    r"|(?:a mi )?no me gusta (?:nada )?)"
    r"(?:(?P<this>esta|esa)|(?:esta|esa|la) pregunta|(?:este|ese|el) (?:ejercicio|problema))"
    r"|(?:(?:esta|esa)(?: pregunta)?|(?:este|ese) (?:ejercicio|problema)) (?:ya )?no me gusta"
    r"|(?:(?:can|could|may|should|shall) (?:i|we) (?:please |just )?|let s |i (?:want|d like) to )"
    r"(?:skip|leave|drop|pass on) (?:this|that|it)(?: (?:one|question|problem|exercise))?"
    r"|i (?:don t|dont|do not) (?:like|(?:want|wanna)(?: to (?:do|answer))?)"
    r" (?:this|that) (?:one|question|problem|exercise)(?: anymore)?"
    r")"
    r"(?: (?:ya|mejor|por favor|porfa|aule|profe|miss|por ahora|please|now|for now|j[aeij]+"
    r"|para (?:luego|despues|mas tarde|el final|otro (?:dia|momento))|(?:for )?later))*"
    r"(?: (?:(?:y|and) )?(?:pas[ae]\w*|vamos|ir|seguir|sigamos|hacer|hagamos|dame|ponme|quiero|go"
    r"|move|do|try|give)\b.*| (?:porque|es que|que|because|it s)\b.*)?"
)
# Still at it: «dejemos esta, ahora te digo».
_IS_AT_IT = re.compile(
    r"\b(?:(?:ya|ahora) te (?:lo |la )?digo|esper\w+|deja(?:me|nos)? pensar|un (?:momento|ratito)"
    r"|wait|let me (?:think|see)|i ll tell you)\b"
)


def _leaves_this_one(words: str, question: Question, language: str) -> bool:
    """Whether the turn plainly asks to leave the question at hand, which no turn with its
    right answer does. «No quiero esta, son 12» is of their answer."""
    if _IS_AT_IT.search(_bare(words)) or _has_the_key(words, question, language):
        return False
    clauses = _CLAUSE.split(words)
    for at, clause in enumerate(clauses):
        if found := _LEAVES_THIS_ONE.fullmatch(_bare(clause)):
            rest = ", ".join((*clauses[:at], *clauses[at + 1 :]))
            if not (found["this"] and answers.mentions_quantity(rest, language)):
                return True
    return False


# «Otra, porfa», «¿pasamos a otra?», «mejor otra pregunta», "another one, please": all that a
# clause says. Not «otra pista», «otra vez» nor «la otra» alone, which may be a bar.
_ANOTHER_ONE = re.compile(
    r"(?:(?:y|ya|pero|pues|mejor|entonces|bueno|ok|si|no|oye|ay|uy|aule|profe|miss|por favor|porfa"
    r"|ahora|please|sorry|maybe|then) )*"
    r"(?:(?:(?:podemos|podriamos|puedes|podrias|puedo|quiero|quisiera|prefiero|vamos a"
    r"|me gustaria|hay que) )?"
    r"(?:(?:pas\w+|salt\w+|cambi\w+|ir|vamos|vayamos) (?:a|de|por)|(?:sig\w+|segu\w+|vamos) con"
    r"|(?:da|dar|pon|poner|haz|hacer|muestra|mostrar|ensena|ensenar)(?:me|nos)"
    r"|(?:me |nos )(?:das|pones|haces|muestras|ensenas)"
    r"|hacer|hacemos|hagamos|ver|veamos|probar|probemos|intentar|intentemos) (?:la (?=otra))?"
    r"|(?:quiero|quisiera|prefiero|me gustaria) )?"
    r"(?:otra(?: pregunta)?|otro (?:ejercicio|problema)|la (?:siguiente|proxima)(?: pregunta)?"
    r"|el (?:siguiente|proximo) (?:ejercicio|problema))(?: distint[oa]| diferente)?"
    r"(?: (?:ya|mejor|por favor|porfa|aule|profe|miss))*"
    r"|(?:(?:please|maybe|then|ok|now) )*(?:(?:(?:can|could|may) (?:i|we) (?:please )?"
    r"(?:do|have|get|see|try|go to)|(?:can|could) you (?:please )?give me|give me|show me"
    r"|let s (?:do|try|go to)|i (?:want|d like)(?: to (?:do|try))?) )?"
    r"(?:another|(?:a|the) (?:different|next)|next) (?:one|question|problem|exercise)"
    r"(?: (?:please|now|instead))*"
)
# What the tutor offers that «otra» or «esa» may be.
_OF_AN_OFFER = re.compile(
    r"\b(?:pistas?|formas?|maneras?|tablas?|imagen(?:es)?|grafica|figuras?|parecida|ayuda"
    r"|hints?|clues?|examples?|drawings?|pictures?|ways?)\b"
)
# They say that it is of the question, or that they go past it.
_OF_THE_QUESTION = re.compile(
    r"\b(?:preguntas?|ejercicios?|problemas?|questions?|exercises?|problems?|mejor|skip|leave"
    r"|(?:dej|salt|pas|cambi|sig|segu)\w+)\b"
)


def _without_another(words: str, language: str) -> str:
    """The turn less the clauses that ask for another question; ``words`` itself when none
    does, or when what comes after one is a question of theirs."""
    clauses = _CLAUSE.split(words)
    asks = [
        _ANOTHER_ONE.fullmatch(said) is not None and not _NOT_ANOTHER.search(said)
        for said in map(_bare, clauses)
    ]
    if not any(asks):
        return words
    after = " ".join(clauses[asks.index(True) + 1 :])
    if words.rstrip().endswith("?") and len(after.split()) > 2:
        return words
    return ", ".join(one.strip() for one, ask in zip(clauses, asks, strict=True) if not ask)


def _is_of_an_offer(words: str, since: str, language: str) -> bool:
    """Whether «otra» or «no quiero esa» is of a hint, or the like, that the tutor has just
    offered, and no word of theirs says that it is of the question."""
    asked = [sentence for sentence in SENTENCE.findall(since) if "?" in sentence][-1:]
    yes = "sí" if language == "es" else "yes"
    return (
        any(_OF_AN_OFFER.search(plain(sentence)) for sentence in asked)
        and not _OF_THE_QUESTION.search(_bare(words))
        and next_step.takes_the_offer(yes, since)
    )


# A no to leaving it, whatever comes after: «no, quiero seguir con esta». Not «no sé».
_STAYS_ON_IT = re.compile(
    r"no+\b(?! (?:(?:lo|la|me|le) )?(?:se|entiend\w*|entendi|comprend\w*|puedo|sale|acuerdo"
    r"|recuerdo)\b)"
)


def _refuses(said: str) -> bool:
    return said in ("no", "no gracias", "no thanks") or _NOT_ANOTHER.search(said) is not None


# «Me falta la 9», «¿y la pregunta 9?», "question 9". Not «la 9 parte».
_NAMES_ONE = re.compile(
    r"\b(?:(?:pregunta|question|number)(?: (?:numero|number))? (\d+)(?![/\d])"
    r"|la (?:numero )?(\d+)(?= (?:[.,;:!?]|y|o|no|me|se|es|esta|que|cual|tambien|por|porfa|falta"
    r"|falto|del|aule|profe)(?: |$)|$))"
)


def _asks_which(words: str, number: int, language: str) -> bool:
    """Whether they ask about the question they were just asked whether to go
    to, or do not remember it: «ok, y la 5 qué es?», «no me acuerdo de esa»."""
    tokens = _untagged(_tokens(words, language))
    said, forgot = _FORGOT.subn("", " ".join(token for token in tokens if token not in _MARKS))
    if _NOT_OF_IT.search(said):
        return False
    if re.search(rf"\b(?:la|pregunta)(?: (?:pregunta|numero))* {number}(?= |$)", said):
        return True
    return _OF_IT.fullmatch(said) is not None and (
        forgot > 0 and "no se" not in _bare(words) or _THAT_ONE.search(said) is not None
    )


# To «¿quedó claro?»: not yet.
_NOT_CLEAR = re.compile(
    r"(?:no|nop|nope|(?:todavia|aun) no|no (?:mucho|tanto|del todo|me quedo claro|quedo claro)"
    r"|mas o menos|un poco|not (?:yet|really|quite|clear)|more or less|a little|kind of)"
)


def _tells_right(since: str, language: str) -> bool:
    """Whether the tutor told them that they are right, and no more than that: not «vas
    bien, pero cuenta otra vez»."""
    but = claims.refuses(since) or not {"pero", "but"}.isdisjoint(_bare(since).split())
    return claims.takes(_PRAISES_NOTHING.sub(" ", since), "", language) and not but


# What begins as praise and is of no step: «eso es normal en fracciones», «está bien
# equivocarse», «tienes razón, ya te lo dije», «bien, miremos otra vez». Only what is plainly
# none: «eso es genial» and «eso es lo que buscaba» are.
_PRAISES_NOTHING = re.compile(
    r"\beso es (?:(?:muy|m[aá]s|tan|algo|bastante|lo m[aá]s|lo) )?(?:normal|com[uú]n|frecuente"
    r"|habitual|usual|t[ií]pico|natural|dif[ií]cil|complicado|confuso|raro|incorrecto|falso"
    r"|otr[oa] (?:cosa|pregunta|problema|tema)|parte de|cuesti[oó]n de"
    r"|una? (?:error|confusi[oó]n|duda|buena (?:duda|pregunta))"
    r"|lo que (?:(?:nos|te|se) )?(?:pasa|ocurre|sucede|pide|piden|pregunta|preguntan|falta))\b"
    r"|\best[aá] bien(?: (?:que te|si (?:te|no)|no|equivocarse|fallar|dudar|confundirse|tardar"
    r"|preguntar|pedir)|, no (?:te preocupes|pasa nada|importa))\b"
    r"|(?<!muy )\bbien[,.:]? (?:entonces )?(?:(?:miremos|veamos|volvamos|probemos|intentemos)\b"
    r"|vamos (?:a (?:ver|mirar|volver|intentar|probar)|de nuevo|otra vez|paso a paso|por partes"
    r"|poco a poco|despacio|con calma)\b)"
    r"|\btienes raz[oó]n,? (?:(?:ya )?(?:(?:me|te|lo|la) ){1,2}(?:dije|hab[ií]a dicho|repet[ií]"
    r"|pregunt[eé]|equivoqu[eé])|perd[oó]n|lo siento)\b"
    r"|\bgood[,.]? let['’]?s (?:look|see|try|go back|take)\b"
    r"|\byou(?:['’]re| are) right,? i (?:already|said|told|just|repeated|asked)\b",
    re.IGNORECASE,
)


def is_lost(words: str, language: str) -> bool:
    """Whether the student did not get what they were just told, or asks for help."""
    said = _bare(words)
    helps = answers.to_check(words, "", language).kind == "help"
    return helps or bool(_NOT_CLEAR.fullmatch(said) or _WONDERS.search(said))


# «No veo la pregunta», «esa no es la pregunta», «show me the question»: what they want on
# the board is the one still open. Not «no entiendo la pregunta», nor one like it.
_WANTS_THE_QUESTION = re.compile(
    r"\b(?:no (?:(?:la|lo|me|se) )?(?:veo|encuentro|sale|aparece|esta)|es[aeo] no es"
    r"|m(?:ue|o)str\w+|ensen\w+|pon\w*|(?:quiero|dejame|puedo) ver|isn t|not|show|see|put)"
    r"(?: (?!how|why|como|por)\w+){0,4} (?:pregunta|question)\b"
    r"|\b(?:pregunta|question) (?:no|isn t|is not)\b"
)
_WANTS_ONE_LIKE_IT = re.compile(
    r"\b(?:otr[ao]s?|ejemplos?|parecid[ao]s?|facil(?:es)?|another|examples?|easier|like)\b"
)
_FAILED = rf"(?:{_MISSED}|salio mal|estaba mal|tengo mal|saque mal)"
_IN_THE_EXAM = r"(?:(?:de|en) (?:la|el|mi)|del) (?:examen|prueba|diagnostico)"
_TO_THE_END = (
    rf"(?: (?:{_IN_THE_EXAM}|ayer|hoy|antes|ahora|tambien|todavia|aun|porfa|por favor|profe"
    r"|aule))*$"
)
_THE_TEST = r"(?:from|on|in|of) (?:the|my) (?:exam|test)"
# «¿Y ahora vemos las otras que fallé?», «¿falta alguna del examen?».
_THOSE_MISSED = re.compile(
    "|".join(
        (
            r"\b(?:otras?(?! vez)|demas|algunas?|las|la otra)(?: preguntas?)?"
            rf"(?: {_IN_THE_EXAM})?(?: en)?(?: las?)? que (?:(?:me|yo|tambien|todavia|ya) )*"
            rf"{_FAILED}{_TO_THE_END}",
            r"\b(?:que otras?|cual(?:es)?)(?: (?:otras?|mas|preguntas?|me|yo|son las que))* "
            rf"{_FAILED}{_TO_THE_END}",
            rf"\b{_FAILED} (?:algunas?|otras?)(?: mas| preguntas?)*{_TO_THE_END}",
            rf"\b(?:faltan?|falto|quedan?|hay)(?: \w+){{0,3}} {_IN_THE_EXAM}{_TO_THE_END}",
            rf"\b(?:faltan?|quedan?) (?:algunas?|otras?)(?: preguntas?| mas)*{_TO_THE_END}",
            r"\b(?:others?|ones?|any|which|questions?)(?: \w+){0,2} (?:(?:that|did) )?i "
            r"(?:missed|miss|got wrong|get wrong|did ?n ?t know)"
            rf"(?: (?:{_THE_TEST}|too|please|now))*$",
            rf"\bdid i (?:miss|get wrong) any(?: (?:others?|more|{_THE_TEST}))*$",
            r"\b(?:any|anything|more|questions?|ones?)(?: \w+){0,2} "
            rf"{_THE_TEST}(?: left| please)*$",
        )
    )
)
_WANTS_THEM = re.compile(
    r"\b(?:quiero|quisiera|vamos|vemos|hagamos|sigamos|dame|want|let ?s|can we)\b"
)


def asks_for_missed(words: str) -> bool:
    """Whether the student asks for the questions of the exam that they
    missed, or whether one is left, in the turn or in one question of it. Not
    «ya entendí las que fallé»."""
    asked = [sentence for sentence in SENTENCE.findall(words) if "?" in sentence]
    return any(_asks_for_them(text) for text in (words, *asked))


def _asks_for_them(words: str) -> bool:
    said = _bare(words)
    asked = "?" in words or _SEES.search(said) or _WANTS_THEM.search(said)
    return bool(
        asked
        and _THOSE_MISSED.search(said)
        and not (_NOT_ANOTHER.search(said) or re.search(r"\b(?:por que|why)\b", said))
    )


# How a card says that it is of the exam, and the number it gives.
_SAYS_ITS_OF_THE_EXAM = re.compile(
    r"^\W*(?:(?:otra|la|una|esta|tu|the|your|an|another) )?(?:"
    r"(?:pregunta|ejercicio|problema)(?: (?:numero |n )?(\d+))? (?:del|de tu|de la|de el)"
    r" (?:examen|prueba|diagnostico)"
    r"|(?:exam|test) question(?: (\d+))?"
    r"|question(?: (\d+))? (?:from|of|on|in) (?:the|your) (?:exam|test))\b"
    r"|\bque (?:fallaste|tuviste mal|hiciste mal)\b|\byou (?:missed|got wrong)\b"
)
# What asks to see something, or to go back to it.
_SEES = re.compile(
    r"\b(?:muestr\w+|mostra\w+|ensen\w+|ver(?:la|lo|las)?|veamos|pon(?:es|la|lo|me|mela|er\w*)?"
    r"|repit\w+|repet\w+|repas\w+|volv\w+|vuelv\w+|regres\w+|dibuj\w+"
    r"|show|see|look|put|bring|draw|repeat|go back|review)\b"
)
_AGAIN = re.compile(r"\b(?:otra vez|de nuevo|nuevamente|again|once more|1 more time)\b")
# Or to know what it was: «¿cómo era la primera?», «no me acuerdo de la segunda».
_WHAT_WAS = re.compile(
    r"\b(?:como|cual|que|what|which) (?:era|fue|decia|was|did)\b|\bi (?:forgot|don ?t remember)\b"
)
_ONE_BEFORE = re.compile(
    r"\b(?:la|el|las) (?:(?:pregunta|ejercicio|problema) )?(?:numero )?"
    r"(?:primera?(?! vez)|segund[ao]|tercer[ao]?|cuart[ao]|anterior(?:es)?|ultim[ao]|de antes"
    r"|\d+)\b"
    r"|\b(?:question|problem|exercise) (?:number )?\d+\b"
    r"|\bthe (?:first|second|third|fourth|last|previous)(?! time)\b"
    # «Volvamos a la que dejamos», "can we go back to the one we skipped?".
    r"|\b(?:la|el) que (?:nos |me )?(?:dej(?:amos|e)|salt(?:amos|e))\b"
    r"|\bthe (?:1|one) (?:that )?(?:we|i) (?:left|skipped)\b"
)
_ONE_ABOUT = re.compile(
    r"\b(?:la|el|esa|ese|the 1|the question|the problem) (?:pregunta |ejercicio |problema )?"
    r"(?:del?|con|sobre|about|with|of) (?:(?:la|las|el|los|the) )?(?:\d+ )?([^\W\d_]+)\b"
)
# They do not want it, or it is another they want, or why it is put again.
_NOT_BACK = re.compile(
    r"\bno (?:me |nos |la |lo )*(?:quiero|queremos|muestres|ensenes|pongas|repitas|vuelvas"
    r"|necesito|hace falta)\b|\bdon ?t (?:want|show|put|bring|repeat|go)\b"
    r"|\botr[ao]s?\b(?! vez)|\b(?:siguientes?|proxim[ao]s?|(?<!de )nuev[ao]s?|parecid[ao]s?|next"
    r"|new|another)\b|\bpor que (?:me |nos |la |lo )*(?:muestras|ensenas|pones|preguntas|repites"
    r"|vuelves)\b|\bwhy (?:are|do|did) (?:you|we)\b"
)


def _asks_back(words: str, question: Question, language: str) -> bool:
    """Whether the student asks for a question that is behind: to see it or
    something again («¿me muestras otra vez la primera?»), about one of them
    («no entendí la de las cajas»), or by telling it whole themselves."""
    if _is_told_in(words, question, language):
        return True
    said = " ".join(token for token in _tokens(words, language) if token not in _MARKS)
    if _NOT_BACK.search(said):
        return False
    about = _ONE_ABOUT.findall(said)
    names = _ONE_BEFORE.search(said) or _words(_tokens(question.text, language)) & set(about)
    if _SEES.search(said):
        return bool(names or _AGAIN.search(said))
    asks_it = (_WONDERS, _WHAT_WAS, _FORGOT)
    return bool(names) and any(form.search(said) for form in asks_it)


def _wants_another(said: str, *, still_open: bool = False) -> bool:
    """Whether they want another question than the one at hand, which is one of
    those they missed while it is ``still_open``."""
    if _NOT_ANOTHER.search(said):
        return False
    missed = not still_open and _WANTS_THE_MISSED.search(said) is not None
    return missed or _WANTS_ANOTHER.search(said) is not None
