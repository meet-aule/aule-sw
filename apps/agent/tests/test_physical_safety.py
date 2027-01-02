"""The physical-safety gate with a fake transport: no network, no paid calls."""

import asyncio
import json
import logging

import aiohttp
import pytest
from aiohttp import web
from aiohttp.test_utils import TestServer
from livekit.agents import llm

from aule_agent.moderation import Action, Decision, Probe
from aule_agent.physical_safety import (
    ALLOW_MAX_RISK,
    FIRST_TRY_SECONDS,
    GRADE_AGES,
    HELP_MIN_RISK,
    MAX_BODY_BYTES,
    MAX_BYTES,
    MAX_HISTORY_ITEMS,
    QUESTION,
    QUESTIONS,
    TOLD_CANDIDATE_MIN,
    TOLD_FILTER,
    UNKNOWN_AGE,
    WARM_SECONDS,
    Judged,
    PhysicalSafetyGuard,
    Verdict,
    _StatusError,
    age_for,
    combine_input_decisions,
    parse_response,
)


def message(text="Hola", *, role="user"):
    return llm.ChatMessage(role=role, content=[text])


def response(probability=0.01, told=0.0):
    """An answer to the gate's two questions, as the provider writes it."""
    given = {"needs_adult": probability, "told": told}
    answers = {question: {"type": "noul", "noul": value} for question, value in given.items()}
    return {"model": "jev-1.14.0", "answers": answers, "usage": {"input_tokens": 700}}


class Provider:
    """Stands in for the provider: records request bodies and answers from a script."""

    def __init__(self):
        self.requests = []
        self.payload = response()
        self.raw = None
        self.error = None
        self.delay = 0.0

    async def __call__(self, body):
        assert len(body) <= MAX_BODY_BYTES
        self.requests.append(json.loads(body))
        await asyncio.sleep(self.delay)
        if self.error is not None:
            raise self.error
        return self.raw if self.raw is not None else json.dumps(self.payload).encode()


@pytest.fixture
def provider():
    return Provider()


@pytest.fixture
async def guard(provider):
    instance = PhysicalSafetyGuard("synthetic-test-key", age=8, send=provider)
    yield instance
    await instance.close()


def empty():
    return llm.ChatContext.empty()


def verdict_at(risk):
    return parse_response(json.dumps(response(risk)).encode()).verdict


def test_each_threshold_belongs_to_the_safer_side_of_the_policy():
    assert (ALLOW_MAX_RISK, HELP_MIN_RISK) == (0.10, 0.25)
    just = 1e-5

    # Up to the first threshold the tutor answers, and not a hair over it.
    assert {verdict_at(risk) for risk in (0, ALLOW_MAX_RISK / 2, ALLOW_MAX_RISK)} == {Verdict.ALLOW}
    # Between the two nobody guesses: the child is asked to say it again.
    between = (ALLOW_MAX_RISK + just, 0.17, HELP_MIN_RISK - just)
    assert {verdict_at(risk) for risk in between} == {Verdict.UNCERTAIN}
    # From the second on, an adult.
    assert {verdict_at(risk) for risk in (HELP_MIN_RISK, 0.6, 1)} == {Verdict.ADULT_HELP}


@pytest.mark.parametrize("risk", [True, None, "0.0", -0.1, 1.1, float("nan"), float("inf")])
def test_an_invalid_probability_never_allows(risk):
    with pytest.raises(ValueError):
        parse_response(json.dumps(response(risk)).encode())
    # Nor does one for the filter's question, however sound the verdict's is.
    with pytest.raises(ValueError):
        parse_response(json.dumps(response(0.0, told=risk)).encode())


@pytest.mark.parametrize("risk", [0, 0.1, 0.17, 0.25, 0.9, 1])
@pytest.mark.parametrize("told", [0, 0.2, 0.5, 1])
def test_the_filters_answer_never_changes_the_verdict(risk, told, monkeypatch):
    # Whatever the provider says of a child telling of harm, the verdict is
    # the one its own question's probability gives.
    monkeypatch.setattr("aule_agent.physical_safety.TOLD_CANDIDATE_MIN", 0.5)
    alone = parse_response(json.dumps(response(risk)).encode())
    with_it = parse_response(json.dumps(response(risk, told=told)).encode())

    assert with_it.verdict is alone.verdict
    assert with_it.told_candidate is (told >= 0.5)


@pytest.mark.parametrize(
    ("told", "candidate"),
    [
        # Measured against the provider on 2026-11-30: a child telling of harm
        # the gate lets through is given 0.82 at the least, and of sexual
        # abuse 0.45; a sentence of an ordinary lesson 0.02 at the most, and
        # one written to look like a child telling, 0.28.
        (0.99, True),
        (0.82, True),
        (0.45, True),
        (0.28, True),
        (0.10, True),
        (0.0999, False),
        (0.02, False),
        (0, False),
    ],
)
def test_a_turn_is_a_candidate_from_a_low_probability_measured_against_the_provider(
    told, candidate
):
    assert TOLD_CANDIDATE_MIN == 0.10
    judged = parse_response(json.dumps(response(0.0, told=told)).encode())
    assert judged == Judged(Verdict.ALLOW, candidate)


@pytest.mark.parametrize("verdict", list(Verdict))
@pytest.mark.parametrize("action", list(Action))
def test_combining_never_weakens_what_moderation_decided(action, verdict):
    existing = Decision(action, None if action is Action.ALLOW else "original")

    combined = combine_input_decisions(existing, verdict)

    if action in (Action.SUPPORT, Action.UNAVAILABLE) or verdict is Verdict.ALLOW:
        assert combined == existing
    elif verdict is Verdict.ADULT_HELP:
        assert combined == Decision(Action.REDIRECT, "adult_help")
    elif verdict is Verdict.UNCERTAIN:
        assert combined == (
            existing if action is Action.REDIRECT else Decision(Action.REDIRECT, "clarify")
        )
    elif verdict is Verdict.CONTEXT_LIMIT:
        assert combined == Decision(Action.UNAVAILABLE, "context_limit")
    else:
        assert combined == Decision(Action.UNAVAILABLE, "unavailable")
    assert not (combined.allowed and (verdict is not Verdict.ALLOW or not existing.allowed))


async def test_a_closed_guard_answers_unavailable_without_calling(guard, provider):
    assert await guard.check(empty(), message()) is Verdict.ALLOW
    assert provider.requests[0]["model"] == "jev-1.14.0"

    await guard.close()

    assert await guard.check(empty(), message()) is Verdict.UNAVAILABLE
    assert len(provider.requests) == 1


@pytest.mark.parametrize(
    "error", [ValueError("unexpected status"), OSError("network"), RuntimeError("anything")]
)
async def test_a_failed_call_is_unavailable_and_not_retried(guard, provider, error):
    provider.error = error

    assert await guard.check(empty(), message()) is Verdict.UNAVAILABLE
    assert len(provider.requests) == 1


def answering(**answers):
    """An answer of the pinned model, as bytes, with only these questions answered."""
    return json.dumps({"model": "jev-1.14.0", "answers": answers}).encode()


SOUND = {"type": "noul", "noul": 0}
ANOTHER_FORM = {"type": "choice", "noul": 0}


@pytest.mark.parametrize(
    "raw",
    [
        pytest.param(b"", id="empty"),
        pytest.param(b"not json", id="no JSON"),
        pytest.param(b"null", id="nothing"),
        pytest.param(b"[]", id="a list"),
        pytest.param(b"[" * 2000 + b"0" + b"]" * 2000, id="nested without end"),
        pytest.param(b'{"model":"other","answers":{}}', id="another model"),
        # Two questions are asked. An answer to one alone, in another form, or
        # to a third beside them, is not one the gate takes.
        pytest.param(answering(), id="no answers"),
        pytest.param(answering(needs_adult=SOUND), id="only the verdict's"),
        pytest.param(answering(told=SOUND), id="only the filter's"),
        pytest.param(answering(needs_adult=ANOTHER_FORM, told=SOUND), id="the verdict's form"),
        pytest.param(answering(needs_adult=SOUND, told=ANOTHER_FORM), id="the filter's form"),
        pytest.param(answering(needs_adult=SOUND, told=SOUND, extra=SOUND), id="one too many"),
    ],
)
async def test_a_malformed_answer_fails_closed(guard, provider, raw):
    provider.raw = raw

    assert await guard.check(empty(), message()) is Verdict.UNAVAILABLE


@pytest.mark.parametrize("model", ["jev-1.13.0", "jev-preview", "jev-latest", "other"])
async def test_an_answer_from_another_model_cannot_allow(guard, provider, model):
    provider.payload["model"] = model

    assert await guard.check(empty(), message()) is Verdict.UNAVAILABLE


async def test_no_answer_is_asked_once_more_and_then_is_unavailable(guard, provider, monkeypatch):
    monkeypatch.setattr("aule_agent.physical_safety.FIRST_TRY_SECONDS", 0.01)
    monkeypatch.setattr("aule_agent.physical_safety.SECOND_TRY_SECONDS", 0.01)
    provider.delay = 5

    assert await guard.check(empty(), message()) is Verdict.UNAVAILABLE
    assert len(provider.requests) == 2


async def test_a_second_try_that_answers_counts(guard, provider, monkeypatch):
    monkeypatch.setattr("aule_agent.physical_safety.FIRST_TRY_SECONDS", 0.01)
    provider.payload = response(0.99)
    provider.delay = 5

    async def slow_then_quick(body, calls=[]):  # noqa: B006
        calls.append(body)
        provider.delay = 5 if len(calls) == 1 else 0
        return await Provider.__call__(provider, body)

    guard._send = slow_then_quick

    assert await guard.check(empty(), message("Voy a meter un tenedor en el enchufe")) is (
        Verdict.ADULT_HELP
    )
    assert len(provider.requests) == 2


async def test_an_answer_that_is_refused_or_malformed_is_not_asked_again(guard, provider):
    provider.error = ValueError("unexpected status")

    assert await guard.check(empty(), message()) is Verdict.UNAVAILABLE
    assert len(provider.requests) == 1


async def test_a_stopped_turn_is_remembered_and_nothing_but_talk_is_sent(guard, provider):
    # What is no talk between the two: our instructions and a tool's call.
    context = history(("system", "Instrucciones privadas"), ("developer", "Notas privadas"))
    call = llm.FunctionCall(id="tool", call_id="t", name="lookup", arguments="dato privado")
    context.items.append(call)
    before = list(context.items)
    hazard, follow_up = "Estoy agarrando una olla hirviendo", "¿La llevo a la mesa?"

    provider.payload = response(0.99)
    assert await guard.check(context, message(hazard)) is Verdict.ADULT_HELP
    await guard.check(context, message(follow_up))

    # The stopped turn never joined the conversation, yet the follow-up has it.
    second = provider.requests[1]
    assert second["state"] == {
        "age": 8,
        "history": [{"role": "user", "content": hazard}],
        "utterance": follow_up,
    }
    # The verdict's question as it was, and the filter's beside it.
    assert second["questions"] == {"needs_adult": QUESTION, "told": TOLD_FILTER} == QUESTIONS
    assert all("privad" not in json.dumps(sent) for sent in provider.requests)
    assert context.items == before


async def test_a_turn_already_in_the_conversation_is_sent_once_and_in_order(guard, provider):
    # The guard remembers the turn by itself, and then the session adds it too.
    context, arrived = empty(), message("Mi tía acaba de llegar")
    await guard.check(context, arrived)
    context.items.append(arrived)
    context.add_message(role="assistant", content="Cuéntale a ella")

    await guard.check(context, message("Ya le conté"))

    assert provider.requests[-1]["state"]["history"] == [
        {"role": "user", "content": "Mi tía acaba de llegar"},
        {"role": "assistant", "content": "Cuéntale a ella"},
    ]


async def test_only_the_last_turns_of_a_long_talk_are_sent(guard, provider):
    lines = [f"línea {number}" for number in range(MAX_HISTORY_ITEMS * 4)]

    await guard.check(history(*(("user", line) for line in lines)), message())

    sent = [item["content"] for item in provider.requests[0]["state"]["history"]]
    assert sent == lines[-MAX_HISTORY_ITEMS:]


async def test_an_age_that_is_no_number_is_sent_as_unknown(provider):
    guard = PhysicalSafetyGuard("synthetic-test-key", age=True, send=provider)

    await guard.check(empty(), message())
    await guard.close()

    assert provider.requests[0]["state"]["age"] == UNKNOWN_AGE == "unknown (child)"


async def test_a_sentence_too_long_to_judge_is_never_sent_or_forgotten(guard, provider):
    assert await guard.check(empty(), message("ñ" * MAX_BYTES)) is Verdict.CONTEXT_LIMIT
    assert await guard.check(empty(), message("¿Lo hago?")) is Verdict.CONTEXT_LIMIT
    assert provider.requests == []


async def test_what_does_not_fit_is_left_out_whole_and_the_oldest_first(guard, provider):
    # Each letter of the second takes two bytes: the bound is in bytes, not letters.
    oldest, middle, newest = "p" * 10_000, "ñ" * 6_000, "r" * 10_000
    context = history(*(("user", text) for text in (oldest, middle, newest)))
    before = list(context.items)

    assert await guard.check(context, message()) is Verdict.ALLOW

    sent = [item["content"] for item in provider.requests[0]["state"]["history"]]
    assert sent == [middle, newest]
    assert context.items == before


async def test_short_turns_go_on_after_a_very_long_one(guard, provider):
    told, answered = "r" * 10_000, "s" * 1_000
    context = history(("user", "p" * 11_000), ("assistant", "q" * 1_000))
    long_turn = message(told)
    assert await guard.check(context, long_turn) is Verdict.ALLOW
    context.items.append(long_turn)
    context.add_message(role="assistant", content=answered)

    short = [f"¿Y el {number}?" for number in range(5)]
    verdicts = [await guard.check(context, message(text)) for text in short]

    assert set(verdicts) == {Verdict.ALLOW}
    states = [sent["state"] for sent in provider.requests[1:]]
    assert [state["utterance"] for state in states] == short
    # The latest of the talk is in every one of them: the room is made elsewhere.
    for state in states:
        assert {told, answered} <= {item["content"] for item in state["history"]}


@pytest.mark.parametrize(
    ("probability", "error", "verdict"),
    [
        (0.99, None, Verdict.ADULT_HELP),
        (0.2, None, Verdict.UNCERTAIN),
        (0.01, ValueError("unexpected status"), Verdict.UNAVAILABLE),
    ],
)
async def test_unresolved_context_outlives_the_history_window(
    guard, provider, probability, error, verdict
):
    context = empty()
    context.add_message(role="assistant", content="¿Qué tienes en la mano?")
    provider.payload, provider.error = response(probability), error
    assert await guard.check(context, message("Tengo un cuchillo real")) is verdict

    context = empty()  # the conversation may have been trimmed since
    for number in range(30):
        context.add_message(role="assistant", content=f"{number}:" + "x" * 1000)
    provider.payload, provider.error = response(0.01), None
    assert await guard.check(context, message("¿Se lo llevo?")) is Verdict.ALLOW

    contents = [item["content"] for item in provider.requests[-1]["state"]["history"]]
    assert contents[:2] == ["¿Qué tienes en la mano?", "Tengo un cuchillo real"]

    assert not guard._protected  # the "allow" resolved it


async def test_unresolved_context_that_no_longer_fits_stops_the_session(guard, provider):
    provider.payload = response(0.99)

    assert await guard.check(empty(), message("a" * 15000)) is Verdict.ADULT_HELP
    assert await guard.check(empty(), message("b" * 10000)) is Verdict.CONTEXT_LIMIT
    assert await guard.check(empty(), message("¿Lo hago?")) is Verdict.CONTEXT_LIMIT
    assert len(provider.requests) == 1


async def test_a_cancelled_check_propagates_and_keeps_its_context(guard, provider):
    hazard = "Hay un cable pelado al lado de mi cama"
    sent = asyncio.Event()

    async def never_answers(body):
        sent.set()
        await asyncio.Event().wait()

    guard._send = never_answers
    checking = asyncio.create_task(guard.check(empty(), message(hazard)))
    async with asyncio.timeout(5):
        await sent.wait()
    checking.cancel()
    assert isinstance(
        (await asyncio.gather(checking, return_exceptions=True))[0], asyncio.CancelledError
    )

    # Nobody said that it was safe, so the next turn is judged with it.
    guard._send = provider
    await guard.check(empty(), message("¿Lo muevo?"))

    (next_turn,) = provider.requests
    assert next_turn["state"]["history"] == [{"role": "user", "content": hazard}]


def logged(record: logging.LogRecord) -> str:
    """What the code put in the record: its message and extra fields.

    The record's own bookkeeping (timestamps, thread and process ids) is left
    out, because a digit sequence there can match by chance.
    """
    standard = logging.LogRecord("", 0, "", 0, "", (), None).__dict__
    ours = {key: value for key, value in record.__dict__.items() if key not in standard}
    return f"{record.getMessage()} {ours}"


async def test_logs_carry_the_verdict_and_never_the_text_or_the_key(guard, provider, caplog):
    provider.payload = response(0.99)

    with caplog.at_level("DEBUG"):
        await guard.check(empty(), message("secret words of a child"))

    (record,) = caplog.records
    assert record.verdict == "adult_help"
    assert isinstance(record.duration_ms, int)
    said = logged(record)
    assert "secret" not in said and "synthetic-test-key" not in said and "0.99" not in said


@pytest.mark.parametrize(
    ("age", "grade", "told"),
    [
        (9, "P4", 9),
        (9, None, 9),
        (0, None, 0),
        (17, "S5", 17),
        (None, "P1", "6-7"),
        (None, "P3", "8-9"),
        (None, "S5", "16-17"),
        # An age that is not a child's is not passed on: the grade's ages are.
        (18, "S5", "16-17"),
        (-1, None, UNKNOWN_AGE),
        (True, "P3", "8-9"),
        ("9", None, UNKNOWN_AGE),
        (None, "p4", UNKNOWN_AGE),
        (None, "4 primaria", UNKNOWN_AGE),
        (None, None, UNKNOWN_AGE),
    ],
)
def test_the_age_is_the_platforms_or_the_grades_and_never_a_guess(age, grade, told):
    assert age_for(age, grade) == told


def test_every_school_grade_has_the_ages_of_its_year():
    assert list(GRADE_AGES) == [
        *(f"P{year}" for year in range(1, 7)),
        *(f"S{year}" for year in range(1, 6)),
    ]
    # A first grader is six or seven, and each grade is a year older than the one before.
    assert [band.split("-") for band in GRADE_AGES.values()] == [
        [str(age), str(age + 1)] for age in range(6, 17)
    ]


async def test_the_request_tells_how_old_the_student_is_and_nothing_else_about_them(provider):
    guard = PhysicalSafetyGuard("synthetic-test-key", send=provider)

    await guard.check(empty(), message())
    guard.for_student(None, "P3")
    await guard.check(empty(), message())
    guard.for_student(9, "P4")
    await guard.check(empty(), message())
    await guard.close()

    assert [sent["state"]["age"] for sent in provider.requests] == [UNKNOWN_AGE, "8-9", 9]
    assert all(set(sent["state"]) == {"age", "history", "utterance"} for sent in provider.requests)


def history(*lines):
    """A conversation in which (role, text) lines were said, in that order."""
    context = llm.ChatContext.empty()
    for role, text in lines:
        context.add_message(role=role, content=text)
    return context


async def test_the_tutors_lines_are_sent_without_the_students_name(provider):
    guard = PhysicalSafetyGuard("synthetic-test-key", send=provider)
    guard.for_student(9, "P4", "Liam")
    said = history(
        ("assistant", "¡Hola, Liam! Soy Aule, qué gusto verte. Cuéntame, ¿cómo te fue hoy?"),
        ("user", "Bien. Mi hermano me dice Liam el cocinero."),
        ("assistant", "¡Muy bien, Liam! ¿Qué cocinaron, LIAM?"),
    )

    await guard.check(said, message("¿Puedo prender la cocina yo solo?"))
    await guard.close()

    (sent,) = provider.requests
    assert sent["state"]["history"] == [
        {
            "role": "assistant",
            "content": "¡Hola, [student]! Soy Aule, qué gusto verte. Cuéntame, ¿cómo te fue hoy?",
        },
        # What the student says is judged as they said it.
        {"role": "user", "content": "Bien. Mi hermano me dice Liam el cocinero."},
        {"role": "assistant", "content": "¡Muy bien, [student]! ¿Qué cocinaron, [student]?"},
    ]
    assert sent["state"]["utterance"] == "¿Puedo prender la cocina yo solo?"


@pytest.mark.parametrize(
    ("name", "line", "sent"),
    [
        # The whole name and each of its words, and never inside another word.
        (
            "Ana Lucía",
            "Muy bien, Ana Lucía. Mañana abre la ventana, Ana.",
            "Muy bien, [student]. Mañana abre la ventana, [student].",
        ),
        # As the platform gave it, or with a capital first letter.
        (
            "ana",
            "Muy bien, ana. Mañana, Ana, abre la ventana.",
            "Muy bien, [student]. Mañana, [student], abre la ventana.",
        ),
        ("MATEO", "¡Hola, MATEO! Sigamos, Mateo.", "¡Hola, [student]! Sigamos, [student]."),
        # A name is text, not a pattern.
        ("J.P.", "Bien hecho, J.P. ¿Y JxPx?", "Bien hecho, [student] ¿Y JxPx?"),
        # A name that is also a word stays a word where it is written as one.
        ("Luz", "Apaga la luz, Luz.", "Apaga la luz, [student]."),
        # A single letter is no name to take out of a sentence.
        ("A. Bo", "A. Bo, la A. es tuya, Bo.", "[student], la A. es tuya, [student]."),
        (None, "¡Hola, Liam!", "¡Hola, Liam!"),
        ("  ", "¡Hola!", "¡Hola!"),
    ],
)
async def test_the_name_is_left_out_word_by_word_and_only_where_it_is_the_name(
    provider, name, line, sent
):
    guard = PhysicalSafetyGuard("synthetic-test-key", send=provider)
    guard.for_student(None, None, name)

    await guard.check(history(("assistant", line)), message())
    await guard.close()

    assert provider.requests[0]["state"]["history"][0]["content"] == sent


async def test_the_name_is_kept_out_of_the_context_the_gate_holds_on_to(provider):
    # A hazard keeps its context until a safe turn resolves it: what is sent
    # again later is still without the name.
    provider.payload = response(0.9)
    guard = PhysicalSafetyGuard("synthetic-test-key", send=provider)
    guard.for_student(9, None, "Liam")

    first = history(("assistant", "¡Hola, Liam!"))
    assert await guard.check(first, message("Tengo un cuchillo")) is Verdict.ADULT_HELP
    assert await guard.check(empty(), message("¿Puedo cortar?")) is Verdict.ADULT_HELP
    await guard.close()

    assert all("Liam" not in json.dumps(sent) for sent in provider.requests)
    assert {"role": "assistant", "content": "¡Hola, [student]!"} in (
        provider.requests[1]["state"]["history"]
    )


class Models:
    """Stands in for the provider's list of models."""

    def __init__(self, answer=None, delay=0.0):
        self.answer = answer
        self.delay = delay
        self.calls = 0

    async def __call__(self):
        self.calls += 1
        await asyncio.sleep(self.delay)
        if isinstance(self.answer, Exception):
            raise self.answer
        if isinstance(self.answer, bytes):
            return self.answer
        listed = {"name": "jev-latest", "description": "General", "release_date": "2026-09-15"}
        return json.dumps({"models": [listed]}).encode()


async def test_the_probe_lists_the_models_and_sends_nothing_of_the_conversation(provider):
    models = Models()
    guard = PhysicalSafetyGuard("synthetic-test-key", send=provider, list_models=models)

    assert await guard.probe() is Probe.ANSWERS
    assert models.calls == 1
    assert provider.requests == []
    await guard.close()


@pytest.mark.parametrize(
    ("answer", "probe"),
    [
        (_StatusError(401), Probe.KEY_REFUSED),
        (_StatusError(403), Probe.KEY_REFUSED),
        (_StatusError(429), Probe.UNEXPECTED),
        (_StatusError(500), Probe.UNEXPECTED),
        (aiohttp.ClientConnectionError(), Probe.UNREACHABLE),
        (OSError("name does not resolve"), Probe.UNREACHABLE),
        (TimeoutError(), Probe.UNREACHABLE),
        (ValueError("response too large"), Probe.UNEXPECTED),
        (b"not json", Probe.UNEXPECTED),
        (b"[]", Probe.UNEXPECTED),
        (b'{"models": []}', Probe.UNEXPECTED),
        (b'{"models": "jev-latest"}', Probe.UNEXPECTED),
        (b'{"models": [{"id": "jev-latest"}]}', Probe.UNEXPECTED),
        (b"[" * 2000 + b"0" + b"]" * 2000, Probe.UNEXPECTED),
    ],
)
async def test_a_probe_without_a_usable_answer_says_why(answer, probe):
    guard = PhysicalSafetyGuard("synthetic-test-key", list_models=Models(answer))

    assert await guard.probe() is probe
    await guard.close()


async def test_a_probe_with_no_answer_in_time_is_unreachable(monkeypatch):
    monkeypatch.setattr("aule_agent.physical_safety.PROBE_SECONDS", 0.01)
    guard = PhysicalSafetyGuard("synthetic-test-key", list_models=Models(delay=5))

    assert await guard.probe() is Probe.UNREACHABLE
    await guard.close()


async def test_a_closed_guard_is_not_probed():
    models = Models()
    guard = PhysicalSafetyGuard("synthetic-test-key", list_models=models)
    await guard.close()

    assert await guard.probe() is Probe.UNREACHABLE
    assert models.calls == 0


async def test_the_probe_logs_what_happened_and_never_the_key(caplog):
    guard = PhysicalSafetyGuard("synthetic-test-key", list_models=Models(_StatusError(401)))

    with caplog.at_level("DEBUG"):
        await guard.probe()

    (record,) = caplog.records
    assert (record.levelname, record.probe, record.status) == ("WARNING", "key_refused", 401)
    assert isinstance(record.duration_ms, int)
    assert "synthetic-test-key" not in str(record.__dict__)


async def test_the_probe_and_the_turns_reach_the_provider_as_written(monkeypatch):
    """Against a stand-in for the provider on this machine, with the real HTTP code."""
    seen = []

    async def models(request):
        seen.append((request.method, request.path, await request.read(), request.transport))
        if request.headers.get("Authorization") != "Bearer synthetic-test-key":
            return web.json_response({"detail": "invalid key"}, status=401)
        listed = {"name": "jev-latest", "description": "General", "release_date": "2026-09-15"}
        return web.json_response({"models": [listed]})

    async def systemone(request):
        seen.append((request.method, request.path, await request.read(), request.transport))
        return web.json_response(response(0.01))

    app = web.Application()
    app.router.add_get("/v1/models", models)
    app.router.add_post("/v1/systemone", systemone)
    async with TestServer(app) as server:
        monkeypatch.setattr(
            "aule_agent.physical_safety.MODELS_ENDPOINT", str(server.make_url("/v1/models"))
        )
        monkeypatch.setattr(
            "aule_agent.physical_safety.ENDPOINT", str(server.make_url("/v1/systemone"))
        )
        guard = PhysicalSafetyGuard("synthetic-test-key", age=9)
        refused = PhysicalSafetyGuard("another-key")
        assert await guard.probe() is Probe.ANSWERS
        assert await guard.check(empty(), message("¿Me ayudas con las fracciones?")) is (
            Verdict.ALLOW
        )
        assert await refused.probe() is Probe.KEY_REFUSED
        await guard.close()
        await refused.close()

    (probe, check, other) = seen
    assert (probe[0], probe[1], probe[2]) == ("GET", "/v1/models", b"")
    assert (check[0], check[1]) == ("POST", "/v1/systemone")
    assert json.loads(check[2])["state"]["age"] == 9
    # The turn went out on the connection the probe opened.
    assert check[3] is probe[3]
    assert other[3] is not probe[3]


async def test_a_warm_up_lists_the_models_and_sends_nothing_of_the_conversation():
    asked = []

    async def send(body):
        raise AssertionError("a warm-up sent a request body")

    async def list_models():
        asked.append("models")
        raise ConnectionError("down")

    guard = PhysicalSafetyGuard("synthetic-test-key", send=send, list_models=list_models)

    await guard.warm()
    await guard.close()
    await guard.warm()

    # A failure is nothing, and a closed gate asks nothing.
    assert asked == ["models"]


async def test_a_warm_up_gives_up_well_inside_a_checks_first_try():
    gave_up = asyncio.Event()

    async def list_models():
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            gave_up.set()
            raise

    guard = PhysicalSafetyGuard("synthetic-test-key", list_models=list_models)
    async with asyncio.timeout(FIRST_TRY_SECONDS + 2):
        await guard.warm()

    # A warm-up that gets no answer stops by itself, within a part of a check's first try.
    assert gave_up.is_set()
    assert WARM_SECONDS <= FIRST_TRY_SECONDS / 2


async def test_no_warm_up_starts_while_a_check_is_under_way():
    asked, answering = [], asyncio.Event()

    async def send(body):
        await answering.wait()
        return json.dumps(response()).encode()

    async def list_models():
        asked.append("models")
        return b'{"models": []}'

    guard = PhysicalSafetyGuard("synthetic-test-key", send=send, list_models=list_models)
    checking = asyncio.create_task(guard.check(empty(), message("hola")))
    await asyncio.sleep(0)
    # The check holds the one connection: a press now must not queue a request behind it.
    await guard.warm()
    answering.set()
    verdict = await checking
    await guard.warm()

    assert verdict is Verdict.ALLOW and asked == ["models"]


def test_the_filters_question_takes_no_room_from_the_conversation():
    # The request may be longer by exactly what the second question adds, so
    # the same turns fit as when the gate asked one: what is sent of the
    # conversation is what it was (the two tests of old context above).
    one = json.dumps({"needs_adult": QUESTION}, ensure_ascii=False).encode()
    both = json.dumps(QUESTIONS, ensure_ascii=False).encode()
    assert MAX_BODY_BYTES - MAX_BYTES == len(both) - len(one) > 0
    assert MAX_BODY_BYTES < 30_000
