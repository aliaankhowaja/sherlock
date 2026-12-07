"""The demo loop, against a real `langgraph dev`: `test` -> `accept` -> edit `config.yaml` -> `test` -> `diagnose`.

A three-node graph (parse -> fees -> fmt). The project's `sherlock.yaml` says `context_file: config.yaml`, so every run
carries `fees_api_version` as its run context. Part one edits that setting: `--operator auto` finds `fees` through the
`context` operator ("putting back fees_api_version v2.3 fixes it"). Part two changes behaviour no setting records (an
environment variable read by `fmt`): the two runs' settings are equal, so auto falls back to the `output` operator and
finds `fmt`. Skipped when langgraph-cli is not installed.
"""

import json
import os
import subprocess
import sys

import pytest
from test_contract import validator
from test_g3_live import LAUNCHER, TESTS, Server

pytest.importorskip("langgraph_cli")

GRAPH = '''
import os
from dataclasses import dataclass
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from typing_extensions import TypedDict


@dataclass
class Context:
    fees_api_version: str = "v2.3"


class State(TypedDict, total=False):
    a: int
    b: int
    total: int
    final_output: str


def parse(s):
    return {"a": int(s["a"]), "b": int(s["b"])}


def fees(s, runtime: Runtime[Context]):
    fee = {"v2.3": 10, "v2.4": 25}[runtime.context.fees_api_version]
    return {"total": s["a"] + s["b"] + fee}


def fmt(s):
    text = f"total={s['total']}"
    return {"final_output": text.upper() if os.environ.get("FMT_STYLE") == "shout" else text}


b = StateGraph(State, context_schema=Context)
for name, fn in [("parse", parse), ("fees", fees), ("fmt", fmt)]:
    b.add_node(name, fn)
b.add_edge(START, "parse").add_edge("parse", "fees").add_edge("fees", "fmt").add_edge("fmt", END)
graph = b.compile()
'''


def sherlock(work, *args, env=None):
    return subprocess.run([sys.executable, "-m", "sherlock", *args], cwd=work, capture_output=True, text=True,
                          env={**os.environ, "PYTHONPATH": str(TESTS.parent / "src"), **(env or {})})


def diagnose(work, failed, *extra):
    server = Server(work, replay=True, cassette=work / ".sherlock" / "cassette.db", stub_port=1, log=work / "replay.log")
    try:  # no --operator: auto is the default
        return sherlock(work, "diagnose", "--thread-id", failed, "--discover-good", "--url", server.url,
                        "--cassette", ".sherlock/cassette.db", "-c", "sherlock.yaml", *extra)
    finally:
        server.stop()


def run_tests(work, env=None):
    done = sherlock(work, "test", "--inputs", "tests/inputs.jsonl", env=env)
    return done, json.loads(done.stdout)


def test_editing_config_yaml_is_found_through_context_and_a_code_change_through_output(tmp_path):
    work = tmp_path / "my project"  # a space in the path, as on a laptop
    (work / "tests").mkdir(parents=True)
    (work / "graph.py").write_text(GRAPH)
    (work / "launcher.py").write_text(LAUNCHER + "\n")
    (work / "langgraph.json").write_text(json.dumps({"dependencies": ["."], "graphs": {"tiny": "./graph.py:graph"}}))
    (work / "sherlock.yaml").write_text('context_file: config.yaml\noutput_key: final_output\n'
                                        'assert:\n  - {type: regex, value: "^total=\\\\d+$"}\n')
    (work / "config.yaml").write_text("fees_api_version: v2.3\n")
    (work / "tests" / "inputs.jsonl").write_text(json.dumps({"id": "t1", "input": {"a": 2, "b": 3}}) + "\n")

    # 1. record the passing baseline: the settings file travels with the run and the answer is accepted
    good, first = run_tests(work)
    assert good.returncode == 0, good.stderr[-2000:]
    assert first["results"][0]["output"] == "total=15"
    accepted = sherlock(work, "accept", "--session", first["session"])
    assert accepted.returncode == 0, accepted.stderr
    expected = json.loads((work / "tests" / "inputs.jsonl").read_text())["expected"]
    assert expected == "total=15"
    pair = first["results"][0]["thread_id"]

    # 2. edit config.yaml: the same test now answers differently, and the context operator names the setting
    (work / "config.yaml").write_text("fees_api_version: v2.4\n")
    broken, second = run_tests(work)
    assert broken.returncode == 100, broken.stderr[-2000:]
    assert second["results"][0]["output"] == "total=30"
    failed = second["results"][0]["thread_id"]
    dx = diagnose(work, failed)
    assert dx.returncode == 0, dx.stderr[-2000:]
    result = json.loads(dx.stdout)
    validator("diagnosis").validate(result)
    assert result["status"] == "found" and result["minimal_sets"] == [["fees"]]
    assert result["operator"] == result["operator_used"] == "context"
    assert result["known_good_source"]["thread_id"] == pair
    assert result["known_good_source"]["context_diff"] == {"fees": {"fees_api_version": "v2.3"}}
    assert result["context"]["fees_api_version"] == "v2.4"

    # 3. put the setting back, change what no setting records: auto finds no setting to restore and swaps outputs
    (work / "config.yaml").write_text("fees_api_version: v2.3\n")
    shouted, third = run_tests(work, env={"FMT_STYLE": "shout"})
    assert shouted.returncode == 100, shouted.stderr[-2000:]
    assert third["results"][0]["output"] == "TOTAL=15"
    dx = diagnose(work, third["results"][0]["thread_id"])
    assert dx.returncode == 0, dx.stderr[-2000:]
    result = json.loads(dx.stdout)
    validator("diagnosis").validate(result)
    assert result["status"] == "found" and result["minimal_sets"] == [["fmt"]]
    assert result["operator"] == result["operator_used"] == "output"
    assert all(t["operator"] == "output" for t in result["trials"])
