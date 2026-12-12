"""Answers on a picture to label and on a group of questions, scored in code.

The rules are Khan Academy's Perseus label-image and graded-group, as
perseus-score has them; the cases with cars are its own tests' (the names of
cars are not anyone's data). Every other text is invented here.
"""

import itertools
import json
import random

import pytest

from aule_agent import board_answers, visuals
from aule_agent.board_answers import Open, Refused, graded_group, label_image
from aule_agent.events import contracts_dir

REVISION = "b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e"
CARS = ["Lamborghini", "Fiat", "Ferrari", "Mini", "BMW"]


def picture(mode: str, answer: list[list[int]], choices: list[str] = CARS) -> dict:
    markers = [{"x": 10 + 20 * i, "y": 50, "label": f"coche {i + 1}"} for i in range(len(answer))]
    return {
        "kind": "label_image",
        "shapes": [{"shape": "box", "points": [[0, 30], [100, 70]]}],
        "markers": markers,
        "choices": choices,
        "respond": {"mode": mode},
        "answer": {"labels": answer},
    }


def group(answer: list[int]) -> dict:
    questions = [
        {"text": "¿Cuánto es 2 + 2?", "options": ["3", "4", "5"]},
        {"text": "¿Cuánto es 3 × 3?", "options": ["6", "9"]},
        {"text": "¿Cuánto es 10 − 4?", "options": ["4", "5", "6", "7"]},
    ][: len(answer)]
    return {
        "kind": "graded_group",
        "questions": questions,
        "hint": "Cuenta con los dedos.",
        "respond": {"mode": "choice"},
        "answer": {"picks": answer},
    }


@pytest.mark.parametrize(
    "selected,answers,right",
    [
        # Perseus's scoreLabelImageMarker cases, by choice index.
        ([], [], True),
        ([1], [], False),
        ([], [0, 1, 2], False),
        ([1, 2], [0, 1, 2], False),
        ([0, 1, 2], [0, 1, 2], True),
        ([2, 0, 1], [0, 1, 2], True),
        ([3], [0], False),
    ],
)
def test_a_marker_is_right_with_exactly_its_answers(selected, answers, right):
    assert label_image.marker_right(selected, answers) is right


def test_every_order_and_subset_of_names_is_judged_as_perseus_does():
    # Exhaustive over 5 choices: right exactly when it is the answer's set.
    for answer_size in range(1, 4):
        for answer in itertools.combinations(range(5), answer_size):
            for size in range(0, 6):
                for selected in itertools.permutations(range(5), size):
                    expected = set(selected) == set(answer)
                    assert label_image.marker_right(list(selected), list(answer)) is expected


def test_a_picture_is_right_only_when_every_marker_is():
    visual = picture("labels", [[3], [4], [0, 1, 2]])
    family = board_answers.FAMILIES[("label_image", "labels")]
    assert family.problems(visual) == []
    right = family.score(visual, {"labels": [[3], [4], [2, 0, 1]]})
    assert right.right is True and "marker 3 «Lamborghini» and «Fiat» and «Ferrari»" in right.placed
    wrong = family.score(visual, {"labels": [[3], [0], [0, 1, 2]]})
    assert wrong.right is False and wrong.placed.endswith("marker 2 not right")
    # What a wrong marker should say is never told.
    assert "BMW" not in wrong.placed


def test_a_picture_with_a_marker_left_unlabelled_is_no_answer_yet():
    visual = picture("label", [[0], [1]])
    scored = board_answers.FAMILIES[("label_image", "label")].score(visual, {"labels": [[0], []]})
    assert scored.right is None and "not yet marker 2" in scored.placed


@pytest.mark.parametrize(
    "state",
    [
        {"labels": [[0]]},
        {"labels": [[0], [1], [2]]},
        {"labels": [[0], [5]]},
    ],
)
def test_a_state_the_picture_cannot_hold_is_refused(state):
    with pytest.raises(Refused):
        board_answers.FAMILIES[("label_image", "label")].score(picture("label", [[0], [1]]), state)


def test_one_name_each_takes_no_second_name():
    with pytest.raises(Refused):
        board_answers.FAMILIES[("label_image", "label")].score(
            picture("label", [[0], [1]]), {"labels": [[0, 1], [1]]}
        )


@pytest.mark.parametrize(
    "visual,field",
    [
        (picture("label", [[0]]) | {"answer": {"labels": [[0], [1]]}}, "answer.labels"),
        (picture("label", [[0], [7]], ["a", "b"]), "answer.labels[1]"),
        (picture("label", [[0, 1]]), "answer.labels"),
        (group([1, 1]) | {"answer": {"picks": [1]}}, "answer.picks"),
        (group([1, 2]), "answer.picks[1]"),
        (picture("point", [[0]]), "respond"),
        (group([1]) | {"respond": {"mode": "choices"}}, "respond"),
    ],
)
def test_an_answer_the_student_could_not_give_is_refused_naming_the_field(visual, field):
    found = visuals.problems(visual)
    assert found and found[0].startswith(field), found


@pytest.mark.parametrize(
    "picks,right,told",
    [
        ([1, 1], True, "answered 1 B (4), 2 B (9)"),
        ([1, 0], False, "1 of 2 right, question 2 not"),
        ([0, 0], False, "0 of 2 right, question 1, 2 not"),
        ([1, None], None, "not yet question 2"),
        ([None, None], None, "answered no question"),
    ],
)
def test_a_group_is_right_only_when_every_question_is(picks, right, told):
    visual = group([1, 1])
    assert visuals.problems(visual) == []
    scored = graded_group.CHOICE.score(visual, {"picks": picks})
    assert scored.right is right and told in scored.placed
    # The right option of a question answered wrong is never told.
    for k, (pick, question) in enumerate(zip(picks, visual["questions"], strict=True)):
        if pick is not None and pick != 1:
            assert f"B ({question['options'][1]})" not in scored.placed, k


def test_a_group_adds_its_points_as_perseus_flattens_them():
    # Exhaustive over every answer and every response of a three-question group.
    sizes = [3, 2, 4]
    for answer in itertools.product(*(range(n) for n in sizes)):
        for picks in itertools.product(*([None, *range(n)] for n in sizes)):
            found = graded_group.scores(list(picks), list(answer))
            if None in picks:
                assert found is None
            else:
                assert found == (sum(p == a for p, a in zip(picks, answer, strict=True)), 3)


def test_a_group_with_an_option_it_lacks_is_refused():
    with pytest.raises(Refused):
        graded_group.CHOICE.score(group([1, 1]), {"picks": [1, 2]})
    with pytest.raises(Refused):
        graded_group.CHOICE.score(group([1, 1]), {"picks": [1]})


@pytest.mark.parametrize("name", ["graded_group.choice", "label_image.label", "label_image.labels"])
async def test_the_contract_examples_are_read_and_scored(name):
    example = json.loads((contracts_dir() / "board" / "answers" / f"{name}.json").read_text())
    visual = example["visual"]
    assert visuals.problems(visual) == []
    opened = Open(visual, REVISION)
    verdicts = []
    for response in example["responses"]:
        # Scored in code: neither family needs the platform.
        scored = await opened.judged(opened.read({**response, "revision": REVISION}), None)
        assert scored.placed and scored.reported is None
        verdicts.append(scored.right)
    # The first response of each example is the right one, the next is not.
    assert verdicts[0] is True and verdicts[1] is not True
    # The screen gets the drawing without its answer.
    assert "answer" not in board_answers.public(visual, frozenset({name}))


def test_random_responses_score_as_the_rules_say():
    rng = random.Random(4)
    for _ in range(2000):
        markers = rng.randint(1, 8)
        choices = [f"nombre {i}" for i in range(rng.randint(2, 8))]
        several = rng.random() < 0.5
        most = min(3, len(choices)) if several else 1
        answer = [
            sorted(rng.sample(range(len(choices)), rng.randint(1, most))) for _ in range(markers)
        ]
        visual = picture("labels" if several else "label", answer, choices)
        visual["markers"] = [
            {"x": (i % 4) * 30, "y": (i // 4) * 50, "label": "x"} for i in range(markers)
        ]
        assert visuals.problems(visual) == [], visual
        labels = [
            rng.choice((names, [], rng.sample(range(len(choices)), 1)))
            if not several
            else rng.sample(range(len(choices)), rng.randint(0, min(3, len(choices))))
            for names in answer
        ]
        scored = board_answers.FAMILIES[("label_image", visual["respond"]["mode"])].score(
            visual, {"labels": labels}
        )
        if any(not names for names in labels):
            assert scored.right is None
        else:
            expected = all(set(a) == set(b) for a, b in zip(labels, answer, strict=True))
            assert scored.right is expected
