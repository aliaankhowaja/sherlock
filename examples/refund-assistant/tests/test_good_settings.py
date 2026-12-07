"""With the settings in config.yaml, all ten customers get a correct answer. Runs the graph in this process."""

import json
from pathlib import Path

import pytest
import yaml
from sherlock.checks import evaluate, load_checks

from refund_assistant.graph import graph
from refund_assistant.state import Context

ROOT = Path(__file__).resolve().parent.parent
CHECKS = load_checks(ROOT / "sherlock.yaml")
SETTINGS = Context(**yaml.safe_load((ROOT / "config.yaml").read_text()))
CASES = [json.loads(line) for line in (ROOT / "tests" / "inputs.jsonl").read_text().splitlines()]


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_answer_passes_the_check(case):
    output = graph.invoke(case["input"], context=SETTINGS)["final_output"]
    report = evaluate(CHECKS.assertions, output, CHECKS.base_dir)
    assert report.passed, [r.reason for r in report.results if not r.pass_] and output
