"""The Python half of the Python/Rust contract (docs/internal/notes/python-rust-contract.md).

What the engine writes must match the schemas in `contract/`. The Rust tests read the same
`contract/samples/` files with the real app-core code, so the two sides cannot drift apart silently.
"""

import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from test_diagnose_unit import KG, DiagServer
from test_g3_unit import CHECKS
from test_outcomes import CHECKS as OUTCOME_CHECKS
from test_outcomes import thread

from sherlock.cassette import Cassette
from sherlock.diagnose import diagnose
from sherlock.intake import write_intake
from sherlock.outcomes import outcomes
from sherlock.search import Budget

CONTRACT = Path(__file__).resolve().parents[3] / "contract"


def validator(name: str) -> Draft202012Validator:
    schema = json.loads((CONTRACT / f"{name}.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def sample(name: str):
    return json.loads((CONTRACT / "samples" / name).read_text(encoding="utf-8"))


@pytest.fixture
def cassette(tmp_path):
    path = tmp_path / "c.db"
    Cassette(path).mark_replay(1)
    return path


def test_every_sample_file_matches_its_schema():
    kinds = {"diagnosis": "diagnosis", "outcomes": "outcomes", "intake": "intake", "calls": "calls",
             "test-summary": "test-summary", "test-accept": "test-accept", "rules": "rules", "prune": "prune"}
    files = sorted((CONTRACT / "samples").glob("*.json"))
    assert len(files) >= 6
    for f in files:
        data = json.loads(f.read_text(encoding="utf-8"))
        if f.name.startswith(("progress", "test-progress")):
            for event in data:
                validator("test-progress-event" if f.name.startswith("test") else "progress-event").validate(event)
        else:
            validator(kinds.get(f.stem) or kinds[f.name.split("-")[0].split(".")[0]]).validate(data)


def test_a_found_diagnosis_and_its_progress_events_match(cassette):
    events = []
    result = diagnose(DiagServer(["retriever.drop_latest", "extractor.legacy_pattern"]), "T", KG, CHECKS, cassette,
                      Budget(), progress=events.append)
    assert result["status"] == "found"
    validator("diagnosis").validate(result)
    kinds = {e["event"] for e in events}
    assert {"start", "check", "plan", "trial_start", "fork", "resume", "rerun", "trial", "done"} <= kinds
    for event in events:
        validator("progress-event").validate(event)


def test_an_abstain_matches(cassette):
    hook = lambda: Cassette(cassette).add_abstain("cannot say: request changed since recording: POST http://x")
    result = diagnose(DiagServer(["extractor.legacy_pattern"], run_hook=hook), "T", KG, CHECKS, cassette, Budget())
    assert result["status"] == "abstain"
    validator("diagnosis").validate(result)


def test_an_early_abstain_matches(cassette):
    result = diagnose(DiagServer(["extractor.legacy_pattern"]), "T", None, CHECKS, cassette, Budget())
    assert result["status"] == "abstain" and result["reason_code"] == "no_known_good"
    validator("diagnosis").validate(result)


def test_outcomes_match():
    rows = outcomes([thread("a", "has ISO 27001"), thread("b", "no"), thread("e", "x", status="error"), thread("n")],
                    OUTCOME_CHECKS)
    assert {r["outcome"] for r in rows} == {"pass", "fail", "error", "no_output"}
    validator("outcomes").validate(rows)


def test_intake_matches_for_every_kind(tmp_path):
    z = tmp_path / "z.yaml"
    z.write_text("assert:\n  - {type: contains, value: ISO}\n")
    for record in (write_intake(tmp_path, "T", note="wrong"), write_intake(tmp_path, "T", expected="right"),
                   write_intake(tmp_path, "T", check_file=str(z))):
        validator("intake").validate(record)
