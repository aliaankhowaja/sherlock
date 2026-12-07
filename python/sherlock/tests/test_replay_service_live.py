"""An outside service answers the same request differently in the failed run: the agent upstream is not blamed for it.

A three-node graph (plan -> timetable -> fmt). `timetable` asks an outside service for the slots (the same request every
time); `plan` writes a note that follows the run setting `plan_style`, which differs between the two runs but changes
nothing the service says. The passing run was recorded while the service said "open", the failed run while it said
"cancelled". Restoring `plan` re-runs `timetable`. Replay used to serve the oldest recording of the request, "open", so
that trial passed and `plan` was blamed. Now a trial replays the failed run's own answer: it still fails. Skipped when
langgraph-cli is not installed.
"""

import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from test_g3_live import LAUNCHER, TESTS, Server, free_port, http

pytest.importorskip("langgraph_cli")

GRAPH = '''
import os
import httpx
from dataclasses import dataclass
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from typing_extensions import TypedDict


@dataclass
class Context:
    plan_style: str = "a"


class State(TypedDict, total=False):
    note: str
    slots: str
    final_output: str


def plan(s, runtime: Runtime[Context]):
    return {"note": "style " + runtime.context.plan_style}


def timetable(s):
    return {"slots": httpx.get(os.environ["STUB_URL"] + "/slots?course=CS-310").text}


def fmt(s):
    return {"final_output": f"slots={s['slots']}"}


b = StateGraph(State, context_schema=Context)
for name, fn in [("plan", plan), ("timetable", timetable), ("fmt", fmt)]:
    b.add_node(name, fn)
b.add_edge(START, "plan").add_edge("plan", "timetable").add_edge("timetable", "fmt").add_edge("fmt", END)
graph = b.compile()
'''


class Service:
    """The outside timetable service: one URL, an answer the test can change."""

    def __init__(self):
        self.answer = b"open"
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Length", str(len(outer.answer)))
                self.end_headers()
                self.wfile.write(outer.answer)

            def log_message(self, *_):
                pass

        self.http = ThreadingHTTPServer(("127.0.0.1", free_port()), Handler)
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def stop(self):
        self.http.shutdown()


def test_an_outside_service_that_changed_does_not_blame_the_agent_upstream(tmp_path):
    work = tmp_path / "svc project"
    work.mkdir()
    (work / "graph.py").write_text(GRAPH)
    (work / "launcher.py").write_text(LAUNCHER + "\n")
    (work / "langgraph.json").write_text(json.dumps({"dependencies": ["."], "graphs": {"desk": "./graph.py:graph"}}))
    (work / "sherlock.yaml").write_text("output_key: final_output\nassert:\n  - {type: equals, value: 'slots=open'}\n")
    cassette = work / ".sherlock" / "cassette.db"
    service = Service()
    recorder = Server(work, replay=False, cassette=cassette, stub_port=service.port, log=work / "record.log")

    def run(style):
        tid = http(recorder.url, "POST", "/threads", {"metadata": {"assistant_id": "desk"}})["thread_id"]
        http(recorder.url, "POST", f"/threads/{tid}/runs/wait", {"assistant_id": "desk", "input": {}, "context": {"plan_style": style},
                                                          "durability": "sync"})
        return tid

    try:
        good = run("b")
        service.answer = b"cancelled"  # the service changes; our code and settings do not
        failed = run("a")
    finally:
        recorder.stop()
        service.stop()
    replay = Server(work, replay=True, cassette=cassette, stub_port=service.port, log=work / "replay.log")  # same URL, nobody home
    try:
        done = subprocess.run(
            [sys.executable, "-m", "sherlock", "diagnose", "--thread-id", failed, "--good-run", good, "--url", replay.url,
             "--cassette", str(cassette), "-c", "sherlock.yaml"],
            cwd=work, capture_output=True, text=True,
            env={**os.environ, "PYTHONPATH": str(TESTS.parent / "src")})
    finally:
        replay.stop()
    assert done.returncode == 75, done.stderr[-2000:]  # cannot say, rather than a wrong name
    result = json.loads(done.stdout)
    assert result["operator_used"] == "context"  # `plan_style` differs, so auto stays on the context operator
    plan_only = [t for t in result["trials"] if t["restored"] == ["plan"]]
    assert plan_only and plan_only[0]["verdict"] == "fail", result["trials"]  # `timetable` still says "cancelled"
    assert result["minimal_sets"] == [] and result["status"] == "abstain"
