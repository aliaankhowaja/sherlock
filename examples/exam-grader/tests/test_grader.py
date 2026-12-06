"""Property checks over eight submissions, plus: every planted bug breaks its check and the good settings fix it."""

import json
from datetime import datetime
from fractions import Fraction
from math import ceil, floor
from pathlib import Path

import pytest

from exam_grader.graph import Context, graph
from sherlock.checks import evaluate, load_checks

ROOT = Path(__file__).resolve().parent.parent
SPEC = json.loads((ROOT / "bugs.json").read_text())
NAMES = sorted(p.stem for p in (ROOT / "tests/submissions").glob("*.json"))
DEADLINE = datetime.fromisoformat("2026-03-10T23:59:00")


def grade(name, **config):
    sub = json.loads((ROOT / "tests/submissions" / f"{name}.json").read_text())
    return graph.invoke({"submission": sub}, context=Context(**{**SPEC["good_config"], **config}))


def test_there_are_eight_submissions():
    assert len(NAMES) == 8


@pytest.mark.parametrize("name", NAMES)
def test_total_is_the_weighted_parts_minus_the_late_penalty(name):
    out = grade(name)
    scores = {**out["code_scores"], **out["written_scores"]}
    weight = {q["id"]: q["weight"] for q in out["rubric"]["questions"]}
    assert sum(weight.values()) == 100
    parts = sum(Fraction(got, of) * weight[q] for q, (got, of) in scores.items())
    expected = floor(parts * (100 - out["late"]["penalty_pct"]) / 100 + Fraction(1, 2))
    if out["plagiarism"]["flagged"]:
        assert out["total"] is None
    else:
        assert out["total"] == expected
        assert 0 <= out["total"] <= 100
    assert all(0 <= out["marks"][q] <= weight[q] for q in weight)


@pytest.mark.parametrize("name", NAMES)
def test_late_penalty_is_five_percent_a_day_capped_at_25(name):
    out = grade(name)
    late = datetime.fromisoformat(out["submission"]["submitted_at"]) - DEADLINE
    days = max(0, ceil(late.total_seconds() / 86400))
    assert out["late"] == {"days": days, "penalty_pct": min(5 * days, 25)}


@pytest.mark.parametrize("name", NAMES)
def test_a_plagiarism_flag_holds_the_marks(name):
    out = grade(name)
    flagged = out["plagiarism"]["similarity"] >= 0.8
    assert out["plagiarism"]["flagged"] == flagged == (name == "farid")
    assert ("Total: HELD" in out["final_output"]) == flagged
    assert ("integrity review" in out["feedback"]) == flagged


@pytest.mark.parametrize("name", NAMES)
def test_report_has_marks_for_every_question_and_feedback(name):
    text = grade(name)["final_output"]
    for q in ("Q1 (code)", "Q2 (code)", "Q3 (written)", "Q4 (written)", "Total:", "Feedback: Strong:"):
        assert q in text


def test_very_late_and_blank_answers_still_give_a_total_between_0_and_100():
    out = grade("gus")
    assert out["late"]["penalty_pct"] == 25 and 0 <= out["total"] <= 100


def test_default_check_passes_for_alice():
    checks = load_checks(ROOT / "sherlock.yaml")
    assert evaluate(checks.assertions, grade("alice")["final_output"]).passed


@pytest.mark.parametrize("bug", SPEC["bugs"], ids=lambda b: b["id"])
def test_each_planted_bug_breaks_its_check_and_the_good_settings_fix_it(bug):
    checks = load_checks(ROOT / "checks" / f"{bug['id']}.yaml")
    assert evaluate(checks.assertions, grade(bug["submission"])["final_output"]).passed
    assert not evaluate(checks.assertions, grade(bug["submission"], **bug["config"])["final_output"]).passed
