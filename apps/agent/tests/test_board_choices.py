"""Choices on the board (``board_choices``): what a screen could not draw as
meant, and the verdicts on an exercise's options and gaps, ported from Khan
Academy's Perseus scorers. The options are checked over every case there is
(at most four options, so every answer against every response); the gaps over
seeded random exercises, so CI checks the same ones on every run and a failure
prints the case. The words are made up."""

import itertools
import json
import random
from fractions import Fraction

import pytest

from aule_agent import board_answers, board_choices, visuals
from aule_agent.board_answers import Refused, Scored
from aule_agent.board_answers.blanks import read_number
from aule_agent.events import contracts_dir
from aule_agent.moderation import Action, Decision
from aule_agent.tutor import ANSWER_BY_VOICE, SHOWN, present

SEEDS = range(400)


def example(name: str) -> dict:
    return json.loads((contracts_dir() / "visuals" / "examples" / f"{name}.json").read_text())


def score_options(visual: dict, chosen: list[int]) -> Scored:
    family = board_answers.FAMILIES[("exercise", visual["respond"]["mode"])]
    return family.score(visual, {"chosen": chosen})


FAMILY_REVIEW = board_answers.FAMILIES[("exercise", "choice")].review


def score_blanks(visual: dict, filled: list[str]) -> Scored:
    return board_answers.FAMILIES[("exercise", "blanks")].score(visual, {"filled": filled})


# What the screen could not draw as meant, refused naming the field to change.

GAPS = {"kind": "exercise", "lines": ["3 [[1]] 4", "Son [[2]] gatos."]}


@pytest.mark.parametrize(
    ("visual", "field"),
    [
        ({**GAPS, "blanks": [{"choices": ["<", ">"]}]}, "lines"),
        ({**GAPS, "lines": ["[[2]] y [[1]]"], "blanks": [{"typed": "number"}] * 2}, "lines"),
        ({**GAPS, "lines": ["[[1]] y [[1]]"], "blanks": [{"typed": "number"}] * 2}, "lines"),
        ({"kind": "exercise", "lines": ["3 + [[1]] = 7"]}, "lines"),
        (
            {**GAPS, "blanks": [{"choices": ["<", ">"], "typed": "number"}, {"typed": "text"}]},
            "blanks[0]",
        ),
        ({**GAPS, "blanks": [{"choices": ["<", ">"]}, {}]}, "tiles"),
        (
            {**GAPS, "blanks": [{"choices": ["<", ">"]}, {"typed": "text"}], "tiles": ["a", "b"]},
            "tiles",
        ),
        (
            {
                **GAPS,
                "lines": ["Una frase bastante larga con un hueco [[1]] al final", "y [[2]]"],
                "blanks": [
                    {"choices": ["primero", "segundo", "tercero", "cuarto"]},
                    {"typed": "text"},
                ],
            },
            "lines[0]",
        ),
        (
            {
                "kind": "exercise",
                "lines": ["¿Cuál?"],
                "options": ["1", "2"],
                "rationales": ["a", "b", "c"],
                "respond": {"mode": "choice"},
                "answer": {"chosen": [0]},
            },
            "rationales",
        ),
        (
            {
                "kind": "exercise",
                "lines": ["¿Cuál?"],
                "options": ["1", "2"],
                "noneOfTheAbove": True,
                "rationales": ["a", "b"],
                "respond": {"mode": "choice"},
                "answer": {"chosen": [0]},
            },
            "rationales",
        ),
        (
            {
                "kind": "exercise",
                "lines": ["¿Cuál?"],
                "options": list("ABCD"),
                "noneOfTheAbove": True,
            },
            "options",
        ),
        ({"kind": "exercise", "lines": ["¿Cuál?"], "noneOfTheAbove": True}, ""),
        ({"kind": "exercise", "lines": ["¿Cuál?"], "rationales": ["a", "b"]}, ""),
        (
            {
                "kind": "exercise",
                "lines": ["[[1]]"],
                "blanks": [{}],
                "options": ["a", "b"],
                "tiles": ["a", "b"],
            },
            "",
        ),
        ({"kind": "exercise", "lines": ["x"], "tiles": ["a", "b"]}, ""),
        ({"kind": "code", "lines": ["x = [[1]]"], "blanks": [{"typed": "number"}]}, ""),
        ({**GAPS, "blanks": [{"choices": ["<", "<"]}, {"typed": "text"}]}, "blanks[0].choices"),
        ({**GAPS, "blanks": [{"typed": "word"}, {"typed": "text"}]}, "blanks[0].typed"),
        ({**GAPS, "blanks": [{"typed": "text", "colour": "red"}, {"typed": "text"}]}, "blanks[0]"),
    ],
)
def test_what_a_screen_could_not_draw_as_meant_is_refused_naming_the_field(visual, field):
    found = visuals.problems(visual)
    assert found, visual
    assert found[0].startswith(f"{field}:" if field else ""), found


@pytest.mark.parametrize("name", ["exercise.blanks", "exercise.none_of_the_above"])
def test_the_examples_of_gaps_and_none_of_the_above_are_drawn(name):
    assert visuals.problems(example(name)) == []


def test_a_gap_is_as_wide_as_what_it_may_hold_never_as_its_answer():
    visual = {**GAPS, "blanks": [{"choices": ["<", ">", "="]}, {}], "tiles": ["dos", "cuatro"]}
    # «( < / > / = )» and the widest tile with its margins.
    assert board_choices.drawn_length("3 [[1]] 4", visual) == len("3 ") + 13 + len(" 4")
    assert board_choices.drawn_length("Son [[2]] gatos.", visual) == len("Son  gatos.") + 8
    typed = {**GAPS, "blanks": [{"typed": "number"}, {"typed": "text"}]}
    assert board_choices.drawn_length("[[1]]", typed) == 5
    assert board_choices.drawn_length("[[2]]", typed) == 9


def _keys(value: object) -> set[str]:
    if isinstance(value, dict):
        return set(value) | {key for item in value.values() for key in _keys(item)}
    if isinstance(value, list):
        return {key for item in value for key in _keys(item)}
    return set()


def test_the_board_s_tool_offers_gaps_with_nothing_the_model_s_api_refuses():
    tool = visuals.tool_schema(progressive=True)
    properties = tool["parameters"]["properties"]
    for field in (*visuals.CHOICE_FIELDS, "rationales"):
        assert not {"anyOf", "oneOf", "allOf", "if"} & _keys(properties[field]), field
        assert '"null"' not in json.dumps(properties[field]), field
    assert "[[1]]" in tool["description"]
    # The ordinary tool, paid on every turn of every session, has none of them.
    ordinary = visuals.tool_schema()
    assert not set(visuals.CHOICE_FIELDS) & set(ordinary["parameters"]["properties"])
    assert "[[1]]" not in ordinary["description"]


# What reaches a screen.


class Screen:
    def __init__(self) -> None:
        self.shown: list[dict] = []

    async def __call__(self, visual: dict) -> bool:
        self.shown.append(visual)
        return True


class Gate:
    def __init__(self) -> None:
        self.asked: list[str] = []

    async def spoken(self, text: str) -> Decision:
        self.asked.append(text)
        return Decision(Action.ALLOW)


@pytest.mark.parametrize(
    ("exercise_options", "takes", "told"),
    [(False, frozenset(), ANSWER_BY_VOICE), (True, frozenset({"exercise.choice"}), SHOWN)],
)
async def test_the_rationales_pass_the_gate_but_never_reach_a_screen(exercise_options, takes, told):
    screen, gate = Screen(), Gate()
    visual = {
        **example("exercise.none_of_the_above"),
        "rationales": ["Es más.", "Es más.", "Es menos.", "2/4 sería igual, y no está."],
        "respond": {"mode": "choice"},
        "answer": {"chosen": [3]},
    }
    assert (
        await present(visual, gate, screen, exercise_options=exercise_options, takes=takes) == told
    )
    assert all(rationale in gate.asked[0] for rationale in visual["rationales"])
    assert "rationales" not in screen.shown[0]
    assert "rationales" in visual, "the tutor's own copy keeps them"


@pytest.mark.parametrize(
    ("language", "said"), [("es", "D) Ninguna de las anteriores"), ("en", "D) None of the above")]
)
async def test_an_older_screen_writes_none_of_the_above_as_the_last_option(language, said):
    screen = Screen()
    visual = example("exercise.none_of_the_above")
    assert await present(visual, Gate(), screen, language=language) == SHOWN
    shown = screen.shown[0]
    assert shown["lines"][-4:] == ["A) 2/3", "B) 3/4", "C) 1/3", said]
    assert not {"options", "noneOfTheAbove", "rationales"} & set(shown)
    capable = Screen()
    await present(visual, Gate(), capable, exercise_options=True, language=language)
    assert capable.shown[0]["noneOfTheAbove"] is True


# The options, as Perseus's scoreRadio, over every case there is.


def _options_cases():
    for mine in (2, 3, 4):
        for nota in (False, True) if mine <= 3 else (False,):
            total = mine + nota
            indexes = range(total)
            for size in range(1, total + 1):
                for answer in itertools.combinations(indexes, size):
                    if nota and total - 1 in answer and size > 1:
                        continue
                    for mode in ("choice", "choices") if size == 1 else ("choices",):
                        # «Choose N» is told only for two or more, as Perseus's usesNumCorrect.
                        for choose in (None, size) if size > 1 else (None,):
                            yield mine, nota, list(answer), mode, choose


OPTION_CASES = list(_options_cases())


def _visual(mine: int, nota: bool, answer: list[int], mode: str, choose: int | None) -> dict:
    respond: dict = {"mode": mode}
    if choose is not None:
        respond["choose"] = choose
    visual = {
        "kind": "exercise",
        "lines": ["¿Cuál?"],
        "options": [f"op{i}" for i in range(mine)],
        "respond": respond,
        "answer": {"chosen": answer},
    }
    if nota:
        visual["noneOfTheAbove"] = True
    return visual


def _perseus(visual: dict, chosen: list[int]) -> bool | None:
    """Perseus's scoreRadio as it is written there, over choices with ids:
    invalid (None) or whether every choice's selection matches its correctness."""
    total = len(visual["options"]) + bool(visual.get("noneOfTheAbove"))
    choices = [
        {
            "id": i,
            "correct": i in visual["answer"]["chosen"],
            "isNoneOfTheAbove": bool(visual.get("noneOfTheAbove")) and i == total - 1,
        }
        for i in range(total)
    ]
    if not chosen:  # validateRadio
        return None
    num_correct = sum(1 for choice in choices if choice["correct"])
    count_choices = visual["respond"].get("choose") is not None
    if num_correct > 1 and len(chosen) != num_correct and count_choices:
        return None
    if any(c["isNoneOfTheAbove"] and c["id"] in chosen for c in choices) and len(chosen) > 1:
        return None
    return all((c["id"] in chosen) == c["correct"] for c in choices)


def test_every_answer_the_contract_admits_is_accepted_and_scored_right():
    for case in OPTION_CASES:
        visual = _visual(*case)
        assert visuals.problems(visual) == [], case
        verdict = score_options(visual, visual["answer"]["chosen"])
        assert verdict.right is True, case


def test_every_response_is_scored_as_perseus_scores_it_and_never_names_the_answer():
    checked = 0
    for case in OPTION_CASES:
        visual = _visual(*case)
        total = len(board_choices.offered(visual))
        for size in range(total + 1):
            for chosen in itertools.combinations(range(total), size):
                verdict = score_options(visual, list(chosen))
                assert verdict.right == _perseus(visual, list(chosen)), (case, chosen)
                # What the model reads names only what the student marked.
                for index in set(range(total)) - set(chosen):
                    assert f"({board_choices.offered(visual)[index]})" not in verdict.placed
                checked += 1
    assert checked > 900


def test_a_choose_n_question_is_no_answer_until_that_many_are_marked():
    visual = _visual(4, False, [0, 2], "choices", 2)
    assert score_options(visual, [0]).right is None
    assert "1 of the 2 to choose" in score_options(visual, [0]).placed
    assert score_options(visual, [0, 1, 2]).right is None
    assert score_options(visual, [0, 1]).right is False
    # Without it, too few or too many marked is just wrong, as in Perseus.
    assert score_options(_visual(4, False, [0, 2], "choices", None), [0]).right is False


def test_none_of_the_above_with_another_is_no_answer_yet():
    visual = _visual(3, True, [3], "choices", None)
    assert score_options(visual, [3]).right is True
    verdict = score_options(visual, [1, 3])
    assert verdict.right is None
    assert "None of the above along with another" in verdict.placed
    assert "D (none of the above)" in score_options(visual, [3]).placed


@pytest.mark.parametrize("chosen", [[4], [5, 1]])
def test_an_option_the_drawing_does_not_have_is_malformed(chosen):
    with pytest.raises(Refused):
        score_options(_visual(3, True, [0], "choices", None), chosen)


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"answer": {"chosen": [3]}}, "answer.chosen"),
        ({"noneOfTheAbove": True, "answer": {"chosen": [1, 3]}}, "answer.chosen"),
        (
            {"respond": {"mode": "choices", "choose": 3}, "answer": {"chosen": [0, 1]}},
            "respond.choose",
        ),
        (
            {"rationales": ["Es 3/4, no esta.", "Correcto.", "No."], "answer": {"chosen": [1]}},
            "rationales[0]",
        ),
    ],
)
def test_an_answer_the_student_could_not_reach_or_that_gives_itself_away_is_refused(change, field):
    visual = {**_visual(3, False, [0], "choice", None), "options": ["1/2", "3/4", "2/3"], **change}
    found = visuals.problems(visual)
    assert found and found[0].startswith(f"{field}:"), found


def test_a_rationale_may_name_its_own_option_and_numbers_that_only_look_alike():
    visual = {
        **_visual(3, False, [1], "choice", None),
        "options": ["1/2", "3/4", "2/3"],
        "rationales": ["1/2 es menos.", "Sí: 3/4 es más que 2/3.", "13/4 no es 2/3 ni 0.3/4."],
    }
    assert visuals.problems(visual) == []


def test_the_tutor_reads_the_rationale_of_what_was_chosen_and_all_show_once_right():
    visual = {
        **_visual(3, True, [3], "choice", None),
        "rationales": ["Es más.", "Es igual a 1.", "Es menos.", "Ninguna lo es."],
    }
    wrong = score_options(visual, [0])
    assert wrong.told == "«Es más.»" and "«" not in wrong.placed
    assert board_answers.told(wrong, submitted=True).endswith("Tell them: «Es más.»")
    right = score_options(visual, [3])
    assert right.right is True and right.told == "«Ninguna lo es.»"
    assert score_options(visual, [0, 3]).told is None, "no answer yet, nothing to read"
    # The screen gets them all once it is right, and none before.
    assert FAMILY_REVIEW(visual, {"chosen": [3]}, right) == {"rationales": visual["rationales"]}
    assert FAMILY_REVIEW(visual, {"chosen": [0]}, wrong) == {}
    assert FAMILY_REVIEW({k: v for k, v in visual.items() if k != "rationales"}, {}, right) == {}


# The gaps: a drop-down's choice, a tile from the bank, a number or a word written in.


def _gaps_case(seed: int) -> tuple[dict, list[str]]:
    r = random.Random(seed)
    words = ["dos", "tres", "son", "es", "más", "menos", "<", ">", "=", "Lima", "cm", "árbol"]
    tiles = r.sample(words, r.randint(2, 5))
    if r.random() < 0.4:
        tiles.append(r.choice(tiles))  # a second copy
    blanks, answer = [], []
    for _ in range(r.randint(1, 4)):
        kind = r.choice(["choices", "tile", "number", "text"])
        if kind == "choices":
            choices = r.sample(words, r.randint(2, 4))
            blanks.append({"choices": choices})
            answer.append(r.choice(choices))
        elif kind == "tile":
            left = [t for t in set(tiles) if tiles.count(t) > answer.count(t)]
            if not left:
                continue
            blanks.append({})
            answer.append(r.choice(sorted(left)))
        elif kind == "number":
            blanks.append({"typed": "number"})
            answer.append(r.choice(["7", "12", "3/4", "2,5", "-3", "1500", "0.25"]))
        else:
            blanks.append({"typed": "text"})
            answer.append(r.choice(["perro", "Ñandú", "agua fría"]))
    if not blanks:
        blanks, answer = [{"typed": "number"}], ["7"]
    lines = [" ".join(f"[[{i + 1}]]" for i in range(len(blanks)))]
    visual = {
        "kind": "exercise",
        "lines": lines,
        "blanks": blanks,
        "respond": {"mode": "blanks"},
        "answer": {"filled": answer},
    }
    if any(board_choices.blank_kind(b) == "tile" for b in blanks):
        visual["tiles"] = tiles
    return visual, answer


def _other(blank: dict, value: str, tiles: list[str], r: random.Random) -> str | None:
    """Another value the gap could hold, or None when it has no other."""
    kind = board_choices.blank_kind(blank)
    pool = {"choices": blank.get("choices", []), "tile": tiles, "number": ["8", "1/3", "4,5"]}
    pool["text"] = ["gato", "Nandu"]
    others = sorted(set(pool[kind]) - {value})
    return r.choice(others) if others else None


def test_the_answer_fills_every_gap_right_and_its_forms_count_alike():
    for seed in SEEDS:
        visual, answer = _gaps_case(seed)
        assert board_answers.problems(visual) == [], (seed, visual)
        assert score_blanks(visual, answer).right is True, (seed, visual)
        # The same number in another form, the same word in another case or spacing.
        written = [
            {"3/4": "6/8", "2,5": "2.5", "0.25": "0,25", "1500": "1 500"}.get(v, v)
            if b.get("typed") == "number"
            else f"  {v.upper()} "
            if b.get("typed") == "text"
            else v
            for b, v in zip(visual["blanks"], answer, strict=True)
        ]
        assert score_blanks(visual, written).right is True, (seed, written)


def test_a_wrong_gap_is_named_and_its_answer_never_is():
    for seed in SEEDS:
        r = random.Random(seed)
        visual, answer = _gaps_case(seed)
        index = r.randrange(len(answer))
        other = _other(visual["blanks"][index], answer[index], visual.get("tiles", []), r)
        if other is None:
            continue
        filled = [*answer]
        filled[index] = other
        try:
            verdict = score_blanks(visual, filled)
        except Refused:
            # Another tile can need a copy the bank does not have.
            assert board_choices.blank_kind(visual["blanks"][index]) == "tile"
            continue
        assert verdict.right is False, (seed, filled)
        assert verdict.placed.endswith(f"[[{index + 1}]] not right"), verdict.placed
        assert f"[[{index + 1}]] «{answer[index]}»" not in verdict.placed


def test_an_empty_gap_is_no_answer_yet_and_tells_nothing_of_the_others():
    for seed in SEEDS:
        r = random.Random(seed)
        visual, answer = _gaps_case(seed)
        filled = [*answer]
        filled[r.randrange(len(filled))] = r.choice(["", "  "])
        verdict = score_blanks(visual, filled)
        assert verdict.right is None
        assert "not right" not in verdict.placed and "«" not in verdict.placed


def test_a_tile_fills_as_many_gaps_as_it_has_copies():
    visual = {
        "kind": "exercise",
        "lines": ["3 [[1]] 4 y 5 [[2]] 2"],
        "blanks": [{}, {}],
        "tiles": ["<", ">", "="],
        "respond": {"mode": "blanks"},
        "answer": {"filled": ["<", ">"]},
    }
    with pytest.raises(Refused):
        score_blanks(visual, ["<", "<"])
    assert score_blanks({**visual, "tiles": ["<", "<", ">"]}, ["<", "<"]).right is False
    assert board_answers.problems({**visual, "answer": {"filled": ["<", "<"]}})[0].startswith(
        "tiles:"
    )


@pytest.mark.parametrize(
    "filled",
    [["<", "", "x"], ["<"], ["?", "", ""], ["<", "", "no-tile"]],
)
def test_what_the_drawing_cannot_hold_is_malformed(filled):
    visual = {
        "kind": "exercise",
        "lines": ["[[1]] [[2]] [[3]]"],
        "blanks": [{"choices": ["<", ">"]}, {"typed": "text"}, {}],
        "tiles": ["a", "b"],
        "respond": {"mode": "blanks"},
        "answer": {"filled": ["<", "x", "a"]},
    }
    with pytest.raises(Refused):
        score_blanks(visual, filled)


@pytest.mark.parametrize(
    ("answer", "field"),
    [
        (["<", "7"], "answer.filled"),
        (["≤", "7", "a"], "answer.filled[0]"),
        (["<", "siete", "a"], "answer.filled[1]"),
        (["<", "1.500", "a"], "answer.filled[1]"),
        (["<", "7", "c"], "answer.filled[2]"),
        (["<", " ", "a"], "answer.filled[1]"),
    ],
)
def test_an_answer_the_gaps_cannot_hold_is_refused_naming_the_field(answer, field):
    visual = {
        "kind": "exercise",
        "lines": ["[[1]] [[2]] [[3]]"],
        "blanks": [{"choices": ["<", ">"]}, {"typed": "number"}, {}],
        "tiles": ["a", "b"],
        "respond": {"mode": "blanks"},
        "answer": {"filled": answer},
    }
    found = board_answers.problems(visual)
    assert found and found[0].startswith(f"{field}:"), found


def test_a_number_that_reads_two_ways_or_not_in_digits_is_no_answer_yet():
    visual = {
        "kind": "exercise",
        "lines": ["[[1]]"],
        "blanks": [{"typed": "number"}],
        "respond": {"mode": "blanks"},
        "answer": {"filled": ["1500"]},
    }
    for written in ["1.500", "1,500", "mil quinientos", "15OO"]:
        assert score_blanks(visual, [written]).right is None, written
    assert score_blanks(visual, ["1.500.000"]).right is False


def test_what_is_in_the_gaps_goes_to_the_input_gates_before_it_is_read():
    typed = board_answers.FAMILIES[("exercise", "blanks")].typed
    assert typed({"filled": ["<", "mi perro", "a"]}) == "<\nmi perro\na"
    assert typed({"filled": ["", " ", ""]}) == ""
    # The options are the tutor's own words and have nothing typed.
    assert board_answers.FAMILIES[("exercise", "choice")].typed({"chosen": [0]}) == ""


# Numbers written in digits.


@pytest.mark.parametrize(
    ("written", "values"),
    [
        ("7", {7}),
        ("-3", {-3}),
        ("−3", {-3}),
        ("3/4", {Fraction(3, 4)}),
        ("2,5", {Fraction(5, 2)}),
        ("2.5", {Fraction(5, 2)}),
        ("0,250", {Fraction(1, 4), 250}),
        ("1.500", {Fraction(3, 2), 1500}),
        ("12.3456", {Fraction(123456, 10000)}),
        ("1 500", {1500}),
        ("1.500.000", {1500000}),
        ("1,500.25", {Fraction(150025, 100)}),
        ("1.500,25", {Fraction(150025, 100)}),
        (" 42 ", {42}),
    ],
)
def test_a_number_in_digits_is_read_exactly_and_both_ways_when_it_can_be(written, values):
    assert read_number(written) == frozenset(Fraction(v) for v in values)


@pytest.mark.parametrize(
    "written",
    ["", "x", "3/0", "1.500.25", "1,500,25.5", "1.000,000.5", "2 / 3", "1e3", "tres", "--3", "½"],
)
def test_what_is_not_a_number_in_digits_is_not_read(written):
    assert read_number(written) is None


def test_every_decimal_reads_as_itself_with_a_comma_or_a_point():
    r = random.Random(7)
    for _ in range(2000):
        whole, part = r.randint(0, 99999), r.randint(0, 9999)
        digits = str(part).rjust(r.randint(len(str(part)), 4), "0")
        values = {Fraction(f"{whole}.{digits}")}
        # Only one mark before exactly three digits reads two ways.
        if len(str(whole)) <= 3 and len(digits) == 3:
            values.add(Fraction(int(f"{whole}{digits}")))
        for mark in ",.":
            assert read_number(f"{whole}{mark}{digits}") == frozenset(values)
