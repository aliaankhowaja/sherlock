"""Each recorded call carries the LangGraph node that made it; replay matching ignores that; old cassettes open."""

import asyncio
import sqlite3
import subprocess
import sys
from typing import TypedDict

import langchain_core.tools.base as tools_base
import pytest
from langchain_core.tools import tool
from langgraph.graph import END, START, StateGraph

from sherlock import callview, shim_tools, snapshot
from sherlock.cassette import Cassette, request_key
from sherlock.runtime import Runtime


@tool
def shout(text: str) -> str:
    """Upper-case."""
    return text.upper()


class S(TypedDict, total=False):
    a: str
    b: str


def make_graph(async_beta=False):
    def alpha(state):
        return {"a": shout.invoke({"text": "from alpha"})}

    async def abeta(state):  # async node, parallel to alpha
        await asyncio.sleep(0.01)
        return {"b": await shout.ainvoke({"text": "from beta"})}

    def beta(state):
        return {"b": shout.invoke({"text": "from beta"})}

    g = StateGraph(S)
    g.add_node("alpha", alpha)
    g.add_node("beta", abeta if async_beta else beta)
    g.add_edge(START, "alpha")
    g.add_edge(START, "beta")
    g.add_edge("alpha", END)
    g.add_edge("beta", END)
    return g.compile()


@pytest.fixture
def rt(tmp_path):
    rt = Runtime(Cassette(tmp_path / ".sherlock" / "c.db"), "record")
    shim_tools.patch(tools_base, rt)
    yield rt
    shim_tools.unpatch(tools_base)


def test_tool_calls_are_tagged_with_node_step_and_thread_even_in_parallel_nodes(rt):
    asyncio.run(make_graph(async_beta=True).ainvoke({}, {"configurable": {"thread_id": "t-async"}}))
    make_graph().invoke({}, {"configurable": {"thread_id": "t-sync"}})
    for thread in ("t-async", "t-sync"):
        got = {c["node"]: c for c in rt.cassette.thread_calls(thread)}
        assert set(got) == {"alpha", "beta"}
        assert {c["step"] for c in got.values()} == {1}  # parallel nodes share a superstep
        assert got["alpha"]["task_id"] != got["beta"]["task_id"] and got["alpha"]["task_id"]
        assert got["alpha"]["checkpoint_ns"].startswith("alpha:")


def test_a_call_outside_any_node_has_no_attribution(rt):
    shout.invoke({"text": "x"})
    (call,) = rt.cassette.calls()
    assert call["thread_id"] is None and call["node"] is None and call["step"] is None


def test_attribution_does_not_change_the_match_key(rt):
    graph = make_graph()
    graph.invoke({}, {"configurable": {"thread_id": "t1"}})
    shout.invoke({"text": "from alpha"})  # same request, no node
    inside, outside = [c for c in rt.cassette.calls() if b"alpha" in c["request"]]
    assert inside["node"] == "alpha" and outside["node"] is None
    assert inside["key"] == outside["key"] == request_key("tool", "shout", b'{"text": "from alpha"}')


def test_an_old_cassette_without_the_new_columns_still_opens_and_replays(tmp_path):
    path = tmp_path / "old.db"
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE calls (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL,
          key TEXT NOT NULL, request BLOB NOT NULL, status INTEGER, headers TEXT, is_sse INTEGER NOT NULL DEFAULT 0,
          started REAL NOT NULL, duration_ms REAL, complete INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE chunks (call_id INTEGER NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL,
          PRIMARY KEY (call_id, seq));""")
    key = request_key("http", "GET http://x/", b"")
    db.execute("INSERT INTO calls(kind,name,key,request,status,headers,started,complete) "
               "VALUES ('http','GET http://x/',?,x'',200,'[]',1.0,1)", (key,))
    db.execute("INSERT INTO chunks VALUES (1,0,x'6f6b')")
    db.commit()
    db.close()
    cas = Cassette(path)
    assert cas.find("http", key, set())["thread_id"] is None
    assert cas.chunks(1) == [b"ok"]
    Cassette(path)  # opening twice is fine (migration is idempotent)
    out = callview.run_calls(cas, "none")
    assert out["steps"] == []


def test_node_code_and_git_state_are_snapshotted(rt, tmp_path):
    graph = make_graph()
    code = snapshot.graph_code(graph)
    names = {c[0] for c in code}
    assert names == {"alpha", "beta"}  # __start__ is skipped
    alpha = next(c for c in code if c[0] == "alpha")
    assert "def alpha(state)" in alpha[2] and alpha[3].endswith("test_attribution.py") and alpha[5] >= alpha[4]
    rt.cassette.add_session("s1", "abc123", True, str(tmp_path))
    rt.cassette.add_node_code("s1", "g", code)
    rt.cassette.add_node_code("s2", "g", code)  # a second session: the source is stored once
    n = rt.cassette._run("SELECT COUNT(*) AS n FROM code", one=True)["n"]
    assert n == 2
    codes, git = rt.cassette.session_setup("s1", "g")
    assert codes["alpha"]["source_hash"] == alpha[1] and git["git_sha"] == "abc123" and git["git_dirty"] == 1


def test_git_state_reads_a_repo_and_survives_a_plain_folder(tmp_path):
    assert snapshot.git_state(tmp_path) == (None, None)
    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True)
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"],
                   cwd=tmp_path, check=True)
    sha, dirty = snapshot.git_state(tmp_path)
    assert len(sha) == 40 and dirty is False
    (tmp_path / "f").write_text("x")
    assert snapshot.git_state(tmp_path)[1] is True
