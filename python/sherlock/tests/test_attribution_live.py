"""Attribution against a real `langgraph dev`: calls are tagged with the node, the run's code and the git commit.

Two recording sessions into one cassette (`--append`): the second changes a node's code and a prompt.
"""

import json
import shutil
import subprocess
import sys

import pytest
from jsonschema import Draft202012Validator
from stub_server import StubServer

pytest.importorskip("langgraph_cli")

from sherlock.cassette import Cassette  # noqa: E402
from sherlock.callview import run_calls  # noqa: E402
from test_g3_live import HARNESS, LAUNCHER, QUESTION, TESTS, Server, http  # noqa: E402


def record(work, cassette, stub, runs, *run_args):
    server = Server(work, replay=False, cassette=cassette, stub_port=stub.port, log=work / "record.log",
                    run_args=run_args)
    try:
        out = []
        for graph, faults in runs:
            tid = http(server.url, "POST", "/threads", {"metadata": {"assistant_id": graph}})["thread_id"]
            http(server.url, "POST", f"/threads/{tid}/runs/wait",
                 {"assistant_id": graph, "input": {"question": QUESTION}, "context": {"faults": faults},
                  "durability": "sync"})
            out.append(tid)
        return out
    finally:
        server.stop()


@pytest.fixture(scope="module")
def lab(tmp_path_factory):
    work = tmp_path_factory.mktemp("attr")
    shutil.copy(TESTS / "g3_team" / "llm_graph.py", work / "llm_graph.py")
    (work / "launcher.py").write_text(LAUNCHER + "\n")
    (work / "langgraph.json").write_text(json.dumps({"dependencies": ["."], "graphs": {"llm_brief": "./llm_graph.py:graph"}}))
    (work / "pyproject.toml").write_text('[project]\nname = "lab"\nversion = "0"\n')
    git = lambda *a: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=work, check=True,
                                    capture_output=True, text=True).stdout.strip()  # noqa: E731
    git("init", "-q")
    git("add", ".")
    git("commit", "-q", "-m", "lab")
    sha = git("rev-parse", "HEAD")
    cassette = work / ".sherlock" / "cassette.db"
    stub = StubServer().start()
    try:
        (good,) = record(work, cassette, stub, [("llm_brief", [])])
        # session 2: node code edited (uncommitted) and the prompt cut; the first session's calls are kept
        src = (work / "llm_graph.py").read_text()
        (work / "llm_graph.py").write_text(src.replace("    return {\"prompt\": prompt}", "    return {\"prompt\": prompt}  # edited"))
        (bad,) = record(work, cassette, stub, [("llm_brief", ["prep.truncate"])], "--append")
    finally:
        stub.stop()
    return dict(cas=Cassette(cassette), good=good, bad=bad, sha=sha, work=work, cassette=cassette)


def test_every_call_is_tagged_with_thread_node_and_step(lab):
    calls = lab["cas"].thread_calls(lab["bad"])
    assert [(c["node"], c["step"]) for c in calls] == [("ask", 2)]
    assert calls[0]["graph_id"] == "llm_brief" and calls[0]["task_id"]


def test_append_keeps_the_first_session_and_marks_both(lab):
    sessions = {c["session"] for c in lab["cas"].calls()}
    assert len(sessions) == 2 and None not in sessions
    assert lab["cas"].thread_calls(lab["good"])


def test_calls_view_shows_prompt_reply_model_and_setup(lab):
    out = run_calls(lab["cas"], lab["bad"])
    by_node = {s["node"]: s for s in out["steps"]}
    llm = by_node["ask"]["calls"][0]["llm"]
    assert llm["model"] == "stub-1"
    assert llm["messages"] == [{"role": "user", "content": QUESTION[:8]}]
    assert llm["reply"] == f"echo: {QUESTION[:8]}"
    setup = by_node["ask"]["setup"]
    assert setup["git_sha"] == lab["sha"] and setup["code"]["file"].endswith("llm_graph.py")
    assert "def ask(state" in setup["code"]["source"] and setup["code"]["lines"][0] < setup["code"]["lines"][1]


def test_diff_against_the_good_run_flags_prompt_not_model(lab):
    out = run_calls(lab["cas"], lab["bad"], lab["good"])
    d = {s["node"]: s["diff"] for s in out["steps"]}["ask"]
    assert d["matched"] and d["prompt_changed"] is True and d["reply_changed"] is True
    assert d["model_changed"] is False and d["code_changed"] is False and d["headers_changed"] is False
    # the edited node made no call, so it has no step; its code change is still reported
    nd = out["node_diff"]
    assert nd["prep"]["code_changed"] is True and nd["ask"]["code_changed"] is False
    assert nd["prep"]["git_changed"] is False and out["nodes"]["prep"]["git_dirty"] is True


def test_the_cli_verb_prints_the_same_json(lab):
    out = subprocess.run([sys.executable, "-m", "sherlock", "calls", "--cassette", str(lab["cassette"]),
                          "--thread-id", lab["bad"], "--against", lab["good"]],
                         capture_output=True, text=True, check=True, env={"PYTHONPATH": str(TESTS.parent / "src")})
    assert json.loads(out.stdout)["steps"][0]["node"] == "ask"
    bad = subprocess.run([sys.executable, "-m", "sherlock", "calls", "--cassette", "/nope/c.db", "--thread-id", "x"],
                         capture_output=True, text=True, env={"PYTHONPATH": str(TESTS.parent / "src")})
    assert bad.returncode == 1


def test_real_output_matches_the_contract_schema(lab):
    schema = json.loads((TESTS.parents[2] / "contract" / "calls.schema.json").read_text())
    Draft202012Validator(schema).validate(run_calls(lab["cas"], lab["bad"], lab["good"]))
    Draft202012Validator(schema).validate(run_calls(lab["cas"], lab["bad"]))


def test_replay_serves_calls_from_both_sessions_as_before(lab):
    from sherlock.runtime import Runtime
    rt = Runtime(lab["cas"], "replay")
    for row in lab["cas"].calls():
        assert rt.lookup(row["kind"], row["name"], row["request"])["id"] == row["id"]
