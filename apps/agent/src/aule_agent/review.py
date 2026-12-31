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
told of it, and the tutor judges it as before. The line never carries the key.

Pure: no IO, and nothing here logs.
"""

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from itertools import pairwise
from typing import Literal

from . import answers, claims, visuals
from .asking import asks
from .closing import SENTENCE, plain

# The most questions the platform puts in a session, with room to grow.
MAX_QUESTIONS = 10


@dataclass(frozen=True)
class Question:
    """A question of the sheet: its number there, its words, the options it
    had, if any, its right answer as the sheet writes it and its drawing."""

    number: int
    text: str
    right: str
    options: tuple[str, ...] = ()
    show: Mapping[str, object] | None = None

    @property
    def numbers(self) -> frozenset[str]:
        """Every number of it, its options, its key and its drawing."""
        drawn = json.dumps(self.show, ensure_ascii=False) if self.show else ""
        return _digits(" ; ".join((self.text, *self.options, self.right, drawn)), "es")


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
        read.append(Question(number, text, right, tuple(options), drawn))
    return tuple(read)


# What the turn at hand brought: the right answer, the next question, a sum or
# a problem that is not the question's, or a greeting and nothing else.
News = Literal["", "reached", "next", "aside", "greeting"]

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
# Said before asking whether to stop when the last one was just solved: what the
# model writes beside its call to end_session is never said.
SOLVED = {"es": "¡Muy bien, es correcto!", "en": "Well done, that is right!"}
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
    # The student was asked whether to stop: what follows is no longer this.
    closed: bool = False
    # The turn at hand asks something, or for help: what answers it may be said.
    wonders: bool = False
    # It has the right answer in it, though code did not read it as given.
    named: bool = False
    # Numbers the student worked out from the question's own, and those of
    # another problem they spoke of.
    derived: frozenset[str] = frozenset()
    strays: frozenset[str] = frozenset()

    @property
    def done(self) -> bool:
        return self.closed or self.at >= len(self.questions)

    def again(self) -> "Review":
        """As a new turn finds it."""
        return replace(self, news="", right=False, up=False, wonders=False, named=False)

    def heard(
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
        may answer a fixed line, so no answer to the question is read in it.
        ``problem``: one the turn tells whole."""
        said = _bare(words)
        agreed = not said.startswith("no ") and said != "no" and not _NOT_ANOTHER.search(said)
        now = self.again().taken_up(since, language, drawn, proposed=agreed)
        if now.done:
            return now
        question = now.questions[now.at]
        # What the tutor praised as it put this question was the answer before it.
        just_put = self.news == "next" or now.at != self.at
        if not (now.reached or just_put) and _confirmed(since, question, language):
            now = replace(now, reached=True)
        if _GREETING.fullmatch(said):
            return replace(now, news="greeting")
        now = replace(now, wonders=_WONDERS.search(said) is not None)
        if not now.reached and not to_a_line and says(words, question, language):
            return replace(now, reached=True, news="reached")
        if asks_to_go_on(said):
            # Not past the one they were just asked whether to go to.
            return replace(now, news="next") if now.at > self.at else now._next()
        named = not now.reached and _has_the_key(words, question, language)
        now = replace(now, wonders=now.wonders or "?" in words, named=named)
        if not now.reached:
            for other in (problem, answers.asked_computation(words, language) or ""):
                if now._stray(other, since, language):
                    return now._aside(other, language)
        return now

    def verified(self, facts: Sequence[claims.Fact], since: str, language: str) -> "Review":
        """After code verified sums the student said: the question's own gives
        its right answer, a step of it leaves a number they may go on with,
        and when none has a number of it they speak of another problem."""
        if self.done or self.reached or self.news or not facts:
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
        return self.questions[self.at].numbers | self.derived | said

    def _stray(self, other: str, since: str, language: str) -> bool:
        """Whether a sum or a problem has no number of the question at hand.
        One that comes to its answer is left to the tutor: they may have got
        there their own way."""
        said = _digits(other, language)
        return (
            bool(said and self.questions[self.at].numbers)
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
        here = f"exam question {self.questions[self.at].number}"
        if self.news == "aside":
            return f"{told} It has no number of {here}: it is of another problem, not its answer."
        return f"{told} Say that it answers {here} only if it does: it may be just a step."

    def confirmed_by(self, reply: str, language: str) -> "Review":
        """With the question answered when the reply itself says they had its
        right answer, in a turn that code did not read."""
        if self.done or self.reached or self.news == "next":
            return self
        told = _confirmed(reply, self.questions[self.at], language)
        return replace(self, reached=True, news="reached") if told else self

    def goes_over(self, reply: str, language: str) -> bool:
        """Whether the reply to the turn that gave the right answer goes on
        about the question: it refuses the answer, asks for it again, or asks
        why or about the same numbers. So does one that skips to a later
        question. Not when the turn asks something, which the reply may be
        answering."""
        if self.done or self.news != "reached" or self.wonders:
            return False
        question = self.questions[self.at]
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
        """Whether the tutor puts a later question, in words or drawn, in the
        turn that answers the one at hand or with it still open."""
        if self.done or self.news == "next" or (self.reached and self.news != "reached"):
            return False
        return self.taken_up(said, language, drawn, proposed=True).at != self.at

    @property
    def go_on(self) -> str:
        """The note with which a reply that ``goes_over`` it, what
        ``skips_ahead`` of it, or an end asked too soon is asked again."""
        here = f"exam question {self.questions[self.at].number}"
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
        if self.done or self.news in ("reached", "next"):
            return self
        if not self.reached:
            settled = self.settled_by(expression)
            return replace(self, reached=True, news="reached") if settled else self
        return replace(self._next(), right=True) if whole else self

    def asked_to_stop(self) -> "Review":
        """After the model asked to end the session. On the last question it
        found it finished, though code may not have: if the student wants to
        go on, it is with something else."""
        return replace(self, closed=True) if self.at + 1 >= len(self.questions) else self

    def settled_by(self, expression: str) -> bool:
        """Whether a computation is the one of the question at hand: it comes
        to its right answer, when that is one number, with a number of its
        own. 12 + 12 is another problem that comes to 24."""
        if self.done or not self._comes_to_the_answer(expression):
            return False
        given = _digits(self.questions[self.at].text, "es")
        return not given or not (given | self.derived).isdisjoint(_digits(expression, "es"))

    def _comes_to_the_answer(self, expression: str) -> bool:
        numbers = _numbers(_tokens(self.questions[self.at].right, "es"))
        worked = answers.value(expression)
        return (
            worked is not None
            and len(numbers) == 1
            and answers.value(numbers[0].replace(" ", "+")) == worked
        )

    def _next(self) -> "Review":
        return replace(self._at(self.at + 1), news="next")

    def _at(self, at: int) -> "Review":
        """At a question as it begins."""
        return Review(self.questions, at, closed=self.closed)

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
        to counts too, as it does once they have agreed."""
        if self.done:
            return self
        said, now = _tokens(since, language), self.questions[self.at]
        here = _share(said, now, language)
        for at in range(len(self.questions) - 1, self.at, -1):
            question = self.questions[at]
            next_one = self.reached and at == self.at + 1
            if (
                _goes_to(since, question, now, language, next_one=next_one, proposed=proposed)
                or _puts(said, question, here, language)
                or (_draws(drawn, question) and not _draws(drawn, now))
            ):
                return self._at(at)
        return self

    @property
    def line(self) -> str:
        """What the model is told of it now, and only that. "" when nothing."""
        if self.closed or not self.questions:
            return ""
        solved = JUST_SOLVED if self.right else ""
        if self.done:
            return solved + OVER
        if self.news == "greeting":
            return GREETED
        here = f"exam question {self.questions[self.at].number}"
        if self.news == "next":
            board = "it is on the board" if self.up else "put it on the board"
            go = "Then, in this same reply, go" if self.right else "Go"
            return (
                f"{solved}{go} to {here} now: {board}. Ask about it, never go back to the ones "
                "before it, nor ask them which one they mean."
            )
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
    if raw[at][0].isdigit():
        return None if "/" in raw[at] else (_written(raw[at]), 1)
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
    part = raw[at + used] if at + used < len(raw) else ""
    if not part.isalpha():
        return None
    # A part is named after a number in the session's language: «7 décimos».
    said = f"{'two' if language == 'en' else 'dos'} {part}" if top else f"{raw[at]} {part}"
    found = answers.fractions_said(said)
    if not found or found[0].start != 0 or (top and not top.isdigit()):
        return None
    return f"{top or found[0].top}/{found[0].bottom}", used + 1


def _number(raw: list[str], at: int, language: str) -> tuple[str, int] | None:
    """The number from ``raw[at]``, with what completes it: «dos y medio»,
    «tres coma cinco», «doce soles con cincuenta»."""
    if fraction := _fraction(raw, at, language):
        return fraction
    whole = _whole(raw, at, language)
    if whole is None or not whole[0].isdigit():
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
        if rest and rest[0].isdigit():
            return _written(f"{number}.{rest[0]}"), used + 1 + rest[1]
    coins = end + (raw[end : end + 1] in (["sol"], ["soles"]))
    if raw[coins : coins + 1] == ["con"]:
        cents = _whole(raw, coins + 1, language)
        if cents and cents[0].isdigit() and len(cents[0]) <= 2:
            last = coins + 1 + cents[1]
            last += raw[last : last + 1] in (["centimo"], ["centimos"])
            return _written(f"{number}.{cents[0]:0>2}"), last - at
    return whole


def _tokens(text: str, language: str) -> list[str]:
    """The words, marks and numbers of a text, the numbers in digits."""
    raw, read, at = _TOKEN.findall(plain(text)), [], 0
    while at < len(raw):
        number = _number(raw, at, language) if raw[at][0].isalnum() else None
        token, used = number or (raw[at], 1)
        read.append(token)
        at += used
    return read


def _digits(text: str, language: str) -> frozenset[str]:
    """The numbers of a text, said or written, and of a fraction its two:
    1/4 + 1/4 is of a cake cut in 4."""
    return frozenset(re.findall(r"\d+", " ".join(_numbers(_tokens(text, language)))))


def _numbers(tokens: list[str]) -> list[str]:
    return [token for token in tokens if token[0].isdigit()]


def _words(tokens: list[str]) -> set[str]:
    return {token for token in tokens if token[0].isalpha()}


# --- whether a turn gives the right answer -----------------------------------------

# What may be said with an answer, besides the words of the question and of the
# answer itself. Any other word leaves the turn to the tutor.
_WITH_AN_ANSWER = _ARTICLES | frozenset(
    "es son era eran seria serian sera seran da dan daria dio sale salen salio queda quedan "
    "quedaria falta faltan mas le les "
    "me te lo respuesta resultado correcta correcto total en de creo que pienso digo dije "
    "yo pues ah eh oh mmm bueno ya entonces si seguro ahora aule profe ver "
    "cuesta cuestan vale costs gets need needs more necesita necesitan ella she he they "
    "is are it its s was be would answer result i think got get that so um uh yes ok okay then "
    "of sure in you told said already".split()
)
_GIVES = frozenset(
    "es son era eran seria serian sera seran da dan daria dio sale salen salio queda quedan igual "
    "falta faltan respuesta resultado cuesta cuestan vale costs is are was equals makes get gets "
    "got answer".split()
)
_DENIES = frozenset(
    "no not nunca tampoco ni never don doesn didn isn aren wasn dont isnt arent wasnt".split()
)
_ASKS = frozenset(
    "cuanto cuanta cuantos cuantas cual cuales como donde what how why which where".split()
)
# What comes after one of these explains the answer, or doubts it.
_ENDS_IT = frozenset("porque pero because but".split())
_FOR = ("para", "to")
_TAGS = (["esta", "bien"], ["is", "it"], *([tag] for tag in "no verdad cierto si right ok".split()))
_YES_OR_NO = frozenset("si no yes s".split())
_MARKS = frozenset("?.,;:!")


def _answer_part(said: list[str]) -> list[str]:
    """A turn up to its reason, without the question that only asks whether it
    is right: «24, ¿no?»."""
    end = next((at for at, token in enumerate(said) if at and token in _ENDS_IT), len(said))
    said = said[:end]
    if said[-1:] == ["?"]:
        for tag in _TAGS:
            if len(said) > len(tag) + 1 and said[-1 - len(tag) : -1] == tag:
                return said[: -1 - len(tag)]
    return said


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


def says(words: str, question: Question, language: str) -> bool:
    """Whether the student's words give the question's right answer, and
    nothing else: its numbers, in digits or in words, or the text of its
    option. False when that is not plain, which says nothing against them."""
    key = _tokens(question.right, language)
    if "-" in question.right or {"menos", "minus"}.intersection(key):
        # A sign, which the hearing writes in many ways or not at all.
        return False
    said = _answer_part(_tokens(words, language))
    asks_first = not _ASKS.isdisjoint(said)
    asked = _tokens(question.text, language)
    may_say = (_WITH_AN_ANSWER | set(key) | _words(asked)) - _DENIES
    others = [_tokens(option, language) for option in question.options if option != question.right]
    numbers = _numbers(key)
    if numbers and all(_numbers(other) != numbers for other in others):
        # «12 más 12 son 24» may be of another problem that comes to the same.
        rest = [number for number in _numbers(said) if number not in numbers]
        its_own = question.numbers.difference(_digits(question.right, language))
        if len(rest) > 1 and its_own and its_own.isdisjoint(_digits(" ; ".join(rest), language)):
            return False
        # «Faltan 5 para llegar a 12»: what comes after says what it is for.
        aim = next((i for i, t in enumerate(said) if t in _FOR and _numbers(said[:i])), len(said))
        spans = [] if asks_first else [said, said[:aim]]
        if "?" not in said and not set(numbers) & set(_numbers(asked)):
            # Not of a number the question gives, nor of one they ask about.
            spans.append(_given(said))
        return any(_numbers(span) == numbers and _words(span) <= may_say for span in spans)

    def bare(tokens: list[str]) -> list[str]:
        return [token for token in tokens if token not in _ARTICLES | _MARKS]

    name, told = bare(key), bare(said)
    if asks_first or not name or set(name) <= _YES_OR_NO or not _within(name, told):
        return False
    for other in map(bare, others):
        if other == name or (other and _within(other, told) and not _within(other, name)):
            return False
    return set(told) <= may_say | set(_numbers(asked))


def _has_the_key(words: str, question: Question, language: str) -> bool:
    """Whether the key is anywhere in the words, as an answer or not."""
    key, said = _tokens(question.right, language), _tokens(words, language)
    if numbers := _numbers(key):
        return set(numbers) <= set(_numbers(said))
    name = [token for token in key if token not in _ARTICLES | _MARKS]
    return bool(name) and _within(name, said)


_PRAISE = re.compile(
    r"\b(?:correcto|exacto|exactamente|perfecto|excelente|muy bien|asi es|eso es|lo lograste"
    r"|correct|exactly|perfect|excellent|well done|that ?s (?:it|right)|you got it)\b"
)


def _confirmed(since: str, question: Question, language: str) -> bool:
    """Whether the tutor itself told the student that they had the right
    answer («¡Exacto! Son 24.»): it judged words that code did not read."""
    return _PRAISE.search(_bare(since)) is not None and any(
        "?" not in sentence and says(_PRAISE.sub(" ", plain(sentence)), question, language)
        for sentence in re.split(r"(?<=[.!?])\s+", since)
    )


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


def _puts(said: list[str], question: Question, here: float, language: str) -> bool:
    """Whether the tutor has said the question itself, and more of it than of
    the one at hand (``here``): most of it, or half with all its numbers."""
    numbers = set(_numbers(_tokens(question.text, language)))
    enough = 0.5 if numbers and numbers.issubset(said) else 0.7
    return _share(said, question, language) > max(here, enough)


def _share(said: list[str], question: Question, language: str) -> float:
    """How much of a question's own words and numbers the tutor has said."""
    asked = _tokens(question.text, language)
    own = set(_numbers(asked)) | {word for word in _words(asked) if len(word) > 3}
    return len(own.intersection(said)) / len(own) if len(own) > 2 else 0.0


def _draws(drawn: Mapping[str, object] | None, question: Question) -> bool:
    """Whether the drawing up is the question's own, whatever words it has."""
    return (
        drawn is not None
        and question.show is not None
        and all(
            drawn.get(key) == value
            for key, value in question.show.items()
            if key == "kind" or not isinstance(value, str)
        )
    )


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
_MISSED = (
    r"(?:falle|me equivoque|tuve mal|hice mal|respondi mal|salieron mal|estaban mal"
    r"|no (?:supe|sabia|respondi))"
)
_WANTS_ANOTHER = re.compile(
    "|".join(
        (
            r"\b(?:otras?|siguientes?|proximas?|demas) preguntas?\b",
            rf"\b(?:otras?(?! vez)|demas|cuales|preguntas)(?: \w+){{0,5}} {_MISSED}\b",
            rf"\blas que {_MISSED}\b",
            r"\bsiguiente (?:ejercicio|problema)\b",
            # «Otra, por favor», «pasemos a la siguiente», «¿y las otras?»; not
            # «otra vez», nor «otra pista».
            r"(?:^|\b(?:y|ver|veamos|quiero|dame|hazme|hagamos|muestrame|ensename"
            r"|(?:pasa|pasar|pasemos|pasamos|vamos|ir) a|(?:sigue|sigamos|seguimos) con) )"
            r"(?:el |la |las |los )?(?:otras?|siguientes?|proxima|demas)"
            r"(?: por favor| porfa| ya)?$",
            r"\b(?:next|another|other) (?:questions?|ones?)\b",
            r"\b(?:see|do|about) the (?:others|rest)$",
            r"\bones i (?:missed|got wrong|did ?n ?t know)\b",
        )
    )
)
# They do not want it, or it is a question of theirs.
_NOT_ANOTHER = re.compile(
    r"\bno (?:quiero|quisiera|pas\w+|vamos)\b|\b(?:todavia|aun) no\b"
    r"|\b(?:tengo|hacerte|te hago|preguntarte|puedo hacer) (?:otra|una)\b"
    r"|\bdon ?t want\b|\bnot yet\b|\bi (?:have|ve got) another\b|\bask (?:you )?another\b"
)


def asks_to_go_on(said: str) -> bool:
    """Whether the student says the question was asked already, or asks for
    another one. ``said`` has no accents or marks (``_bare``)."""
    if _ASKED_ALREADY.search(said) and not _BEFORE.search(said):
        return True
    return _WANTS_ANOTHER.search(said) is not None and _NOT_ANOTHER.search(said) is None
