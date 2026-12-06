"""`sherlock-rec test` -> `accept` -> a broken setting -> `diagnose --discover-good`, against a real `langgraph dev`.

A three-node graph (parse -> calc -> fmt). The setting TINY_SCALE multiplies the total; breaking it makes every
answer differ from the accepted baseline. Twelve tests: more than DISCOVER_CAP, so a passing run of the same test is
only found by pairing on the test id. Skipped when langgraph-cli is not installed.
"""

import json
import os
import subprocess
import sys

import pytest
from test_contract import validator
from test_g3_live import LAUNCHER, REPO, TESTS, Server

pytest.importorskip("langgraph_cli")

from sherlock.diagnose import DISCOVER_CAP  # noqa: E402

GRAPH = '''
import os
from langgraph.graph import END, START, StateGraph
from typing_extensions import TypedDict


class State(TypedDict, total=False):
    a: int
    b: int
    total: int
    final_output: str


def parse(s):
    return {"a": int(s["a"]), "b": int(s["b"])}


def calc(s):
    return {"total": (s["a"] + s["b"]) * int(os.environ.get("TINY_SCALE", "1"))}


def fmt(s):
    return {"final_output": f"total={s['total']}"}


b = StateGraph(State)
for name, fn in [("parse", parse), ("calc", calc), ("fmt", fmt)]:
    b.add_node(name, fn)
b.add_edge(START, "parse").add_edge("parse", "calc").add_edge("calc", "fmt").add_edge("fmt", END)
graph = b.compile()
'''
N = 12


def sherlock(work, *args, env=None):
    return subprocess.run([sys.executable, "-m", "sherlock", *args], cwd=work, capture_output=True, text=True,
                          env={**os.environ, "PYTHONPATH": str(TESTS.parent / "src"), **(env or {})})


@pytest.fixture(scope="module")
def work(tmp_path_factory):
    work = tmp_path_factory.mktemp("tiny")
    (work / "graph.py").write_text(GRAPH)
    (work / "launcher.py").write_text(LAUNCHER + "\n")
    (work / "langgraph.json").write_text(json.dumps({"dependencies": ["."], "graphs": {"tiny": "./graph.py:graph"}}))
    (work / "sherlock.yaml").write_text('assert:\n  - {type: regex, value: "^total=\\\\d+$"}\noutput_key: final_output\n')
    (work / "tests").mkdir()
    (work / "tests" / "inputs.jsonl").write_text(
        "".join(json.dumps({"id": f"t{i}", "input": {"a": i, "b": 1}}) + "\n" for i in range(N)))
    return work


def cases(work):
    return [json.loads(x) for x in (work / "tests" / "inputs.jsonl").read_text().splitlines()]


def test_test_then_accept_then_a_broken_setting_pairs_by_test_id(work):
    assert N > DISCOVER_CAP
    inputs = "tests/inputs.jsonl"
    good = sherlock(work, "test", "--inputs", inputs, "--progress")
    assert good.returncode == 0, good.stderr[-2000:]
    first = json.loads(good.stdout)
    validator("test-summary").validate(first)
    assert first["counts"] == {"pass": N, "fail": 0, "error": 0, "unchecked": 0}
    assert [r["output"] for r in first["results"]][:3] == ["total=1", "total=2", "total=3"]
    events = [json.loads(x) for x in good.stderr.splitlines() if x.startswith("{")]
    assert [e["id"] for e in events if e["event"] == "test"] == [f"t{i}" for i in range(N)]
    for e in events:
        validator("test-progress-event").validate(e)

    accepted = sherlock(work, "accept", "--session", first["session"])
    assert accepted.returncode == 0, accepted.stderr
    validator("test-accept").validate(json.loads(accepted.stdout))
    assert [c["expected"] for c in cases(work)][:3] == ["total=1", "total=2", "total=3"]

    broken = sherlock(work, "test", "--inputs", inputs, env={"TINY_SCALE": "10"})
    assert broken.returncode == 100, broken.stderr[-2000:]
    second = json.loads(broken.stdout)
    assert second["session"] != first["session"] and second["counts"]["fail"] == N
    assert second["results"][3]["output"] == "total=40" and second["results"][3]["failed"]
    pair = {r["id"]: r["thread_id"] for r in first["results"]}["t11"]
    failed = {r["id"]: r["thread_id"] for r in second["results"]}["t11"]
    assert (work / ".sherlock" / "intake" / f"{failed}.json").is_file()  # the expected answer, kept for diagnosis

    server = Server(work, replay=True, cassette=work / ".sherlock" / "cassette.db", stub_port=1, log=work / "replay.log")
    try:
        dx = sherlock(work, "diagnose", "--thread-id", failed, "--discover-good", "--operator", "output",
                      "--url", server.url, "--cassette", ".sherlock/cassette.db", "-c", "sherlock.yaml")
    finally:
        server.stop()
    assert dx.returncode == 0, dx.stderr[-2000:]
    result = json.loads(dx.stdout)
    validator("diagnosis").validate(result)
    assert result["known_good_source"]["thread_id"] == pair, result["sources_considered"]
    assert result["status"] == "found" and result["minimal_sets"] == [["calc"]]


def test_progress_streams_each_agent_as_it_finishes(work):
    (work / "tests" / "one.jsonl").write_text(json.dumps({"id": "solo", "input": {"a": 2, "b": 3}}) + "\n")
    run = sherlock(work, "test", "--inputs", "tests/one.jsonl", "--progress")
    assert run.returncode == 0, run.stderr[-2000:]
    events = [json.loads(x) for x in run.stderr.splitlines() if x.startswith("{")]
    for e in events:
        validator("test-progress-event").validate(e)
    assert [(e["event"], e.get("node")) for e in events] == [
        ("node", "parse"), ("node", "calc"), ("node", "fmt"), ("test", None)]
    summary = json.loads(run.stdout)
    assert {e["thread_id"] for e in events} == {summary["results"][0]["thread_id"]}
    assert summary["results"][0]["output"] == "total=5" and summary["counts"]["pass"] == 1
