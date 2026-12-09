"""With the settings in config.yaml, every test passes sherlock.yaml, and each patient gets the expected outcome."""
import json
from pathlib import Path

import pytest
from clinic_booking.graph import graph
from sherlock.checks import evaluate, load_checks

ROOT = Path(__file__).resolve().parent.parent
CASES = [json.loads(line) for line in (ROOT / "tests" / "inputs.jsonl").read_text(encoding="utf-8").splitlines()]
NO_SLOT = {"hassan-itchy-monday"}
CHILDREN = {"hina-child-fever", "omer-child-cough", "sadia-toddler-ear", "junaid-sore-throat", "mehwish-urgent-baby"}


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_passes_the_rules(case):
    out = graph.invoke(case["input"])["final_output"]
    checks = load_checks(ROOT / "sherlock.yaml")
    assert evaluate(checks.assertions, out, checks.base_dir).passed, out
    assert out.startswith("NO SLOT THIS WEEK") == (case["id"] in NO_SLOT)
    assert ("Department: children" in out) == (case["id"] in CHILDREN)
