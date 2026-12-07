"""With the settings in config.yaml, every test passes sherlock.yaml, and each applicant gets the expected decision."""

import json
from pathlib import Path

import pytest

from loan_assistant.graph import graph
from sherlock.checks import evaluate, load_checks

ROOT = Path(__file__).resolve().parent.parent
CASES = [json.loads(line) for line in (ROOT / "tests" / "inputs.jsonl").read_text(encoding="utf-8").splitlines()]
DECLINED = {"omar-car-loan", "sana-big-renovation", "maryam-education", "daniyal-shop-equipment"}


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_passes_the_rules(case):
    out = graph.invoke(case["input"])["final_output"]
    checks = load_checks(ROOT / "sherlock.yaml")
    assert evaluate(checks.assertions, out, checks.base_dir).passed, out
    assert ("NOT APPROVED" in out) == (case["id"] in DECLINED)
