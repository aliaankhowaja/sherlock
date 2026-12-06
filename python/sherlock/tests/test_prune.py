"""`sherlock-rec prune`: which recordings go, which are kept, and that every kept run still replays."""

import json
import time

import httpx
import pytest
from stub_server import StubServer
from test_contract import validator

from sherlock import shim_httpx
from sherlock.cassette import Cassette
from sherlock.cli import main
from sherlock.prune import PruneError, prune
from sherlock.runtime import CannotSay, Runtime

NOW = time.time()
DAY = 86400
PATH = "/v1/chat/completions"


def body(text):
    return {"model": "stub-1", "messages": [{"role": "user", "content": text}]}


def tag(cassette, thread, session, age_days, node_less=False):
    """Give the untagged calls just recorded to `thread` in `session`, `age_days` old."""
    conn = cassette._conn()
    conn.execute("UPDATE calls SET thread_id=?, session=?, started=? WHERE session IS NULL AND thread_id IS NULL",
                 (None if node_less else thread, session, NOW - age_days * DAY))
    conn.commit()
    conn.close()


def add_run(cassette, thread, session, age_days, n=2, node_less=False):
    for i in range(n):
        cid = cassette.begin("http", "POST http://x", json.dumps({"run": thread, "i": i}).encode())
        cassette.finish(cid, status=200, headers=[], is_sse=False, duration_ms=1.0, chunks=[b"x" * 100])
    tag(cassette, thread, session, age_days, node_less)


def add_session(cassette, session, age_days):
    cassette.add_session(session, "abc", False, "/p")
    conn = cassette._conn()
    conn.execute("UPDATE sessions SET at=? WHERE id=?", (NOW - age_days * DAY, session))
    conn.commit()
    conn.close()


def save(sherlock, kind, name, doc):
    d = sherlock / kind
    d.mkdir(parents=True, exist_ok=True)
    (d / name).write_text(json.dumps(doc))


@pytest.fixture
def project(tmp_path):
    """Runs: old failures and passes in session s1 (50-70 days), session s2 (10 and 1 days), a node-less call."""
    sherlock = tmp_path / ".sherlock"
    c = Cassette(sherlock / "cassette.db")
    for s, age in (("s1", 60), ("s2", 10), ("s0", 90)):
        add_session(c, s, age)
    add_run(c, "old-fail", "s1", 60)
    add_run(c, "a-old-pass", "s1", 55)    # a's pass, superseded by a-new-pass
    add_run(c, "b-only-pass", "s1", 50)   # b's newest (only) pass: kept although old
    add_run(c, "c-old-pass", "s1", 45)    # c's newest pass; c failed since: kept
    add_run(c, "diag-failed", "s1", 40)   # named by a saved diagnosis
    add_run(c, "diag-good", "s1", 41)
    add_run(c, "a-new-pass", "s2", 10)    # within the cutoff
    add_run(c, "recent-fail", "s2", 1)
    add_run(c, "ancient", "s0", 80)
    add_run(c, "ancient", "s0", 80, n=1, node_less=True)  # a call outside any node, in a session with no live run
    add_run(c, "x", "s2", 35, n=1, node_less=True)       # outside any node, but its session still has live runs
    save(sherlock, "tests", "s1.json", {"session": "s1", "results": [
        {"id": "a", "thread_id": "a-old-pass", "outcome": "pass"}, {"id": "b", "thread_id": "b-only-pass", "outcome": "pass"},
        {"id": "c", "thread_id": "c-old-pass", "outcome": "pass"}]})
    save(sherlock, "tests", "s0.json", {"session": "s0", "results": []})
    save(sherlock, "tests", "s2.json", {"session": "s2", "results": [
        {"id": "a", "thread_id": "a-new-pass", "outcome": "pass"}, {"id": "c", "thread_id": "recent-fail", "outcome": "fail"}]})
    save(sherlock, "diagnoses", "diag-failed.json", {"thread_id": "diag-failed", "known_good_source": {"thread_id": "diag-good"},
                                                     "trials": [{"fork_thread": "fork-1"}]})
    return tmp_path


def test_dry_run_reports_the_selection_and_changes_nothing(project):
    c = Cassette(project / ".sherlock" / "cassette.db")
    before = len(c.calls())
    out = prune(c, project / ".sherlock", 30, dry_run=True, now=NOW)
    assert len(c.calls()) == before
    assert out["dry_run"] is True and out["older_than_days"] == 30 and out["threads"] == "not touched"
    assert out["removed"]["runs"] == ["a-old-pass", "ancient", "old-fail"]
    assert out["removed"]["calls"] == 2 + 2 + 2 + 1  # three runs of two calls, ancient's node-less call
    assert out["removed"]["bytes"] > 7 * 100
    assert out["removed"]["sessions"] == 1  # s0 only: s1 still holds kept runs
    assert out["kept"] == {"baseline_runs": ["a-new-pass", "b-only-pass", "c-old-pass"],
                           "diagnosed_runs": ["diag-failed", "diag-good"]}
    validator("prune").validate(out)


def test_a_real_run_deletes_exactly_that_and_leaves_every_kept_run_whole(project):
    c = Cassette(project / ".sherlock" / "cassette.db")
    planned = prune(c, project / ".sherlock", 30, dry_run=True, now=NOW)
    out = prune(c, project / ".sherlock", 30, dry_run=False, now=NOW)
    assert out["dry_run"] is False and out["removed"] == planned["removed"] and out["kept"] == planned["kept"]
    threads = {r["thread_id"] for r in c.calls()}
    assert threads == {"b-only-pass", "c-old-pass", "diag-failed", "diag-good", "a-new-pass", "recent-fail", None}
    assert sum(r["thread_id"] is None for r in c.calls()) == 1  # x's node-less call stays: its session has live runs
    assert all(len(c.chunks(r["id"])) == 1 for r in c.calls())  # no call lost its response
    conn = c._conn()
    assert {r["id"] for r in conn.execute("SELECT id FROM sessions")} == {"s1", "s2"}
    conn.close()
    assert prune(c, project / ".sherlock", 30, dry_run=True, now=NOW)["removed"]["calls"] == 0  # nothing left to do


def test_a_real_run_drops_orphaned_chunks_and_node_code_and_shrinks_the_file(project):
    c = Cassette(project / ".sherlock" / "cassette.db")
    c.add_node_code("s0", "g", [("n", "h0", "src0", "f.py", 1, 2)])
    c.add_node_code("s1", "g", [("n", "h1", "src1", "f.py", 1, 2)])
    big = c.begin("http", "POST http://big", b"{}")
    c.finish(big, status=200, headers=[], is_sse=False, duration_ms=1.0, chunks=[b"z" * 2_000_000])
    tag(c, "big-run", "s0", 70)
    size = c.path.stat().st_size
    prune(c, project / ".sherlock", 30, dry_run=False, now=NOW)
    conn = c._conn()
    assert conn.execute("SELECT COUNT(*) FROM chunks WHERE call_id=?", (big,)).fetchone()[0] == 0
    assert [r["source_hash"] for r in conn.execute("SELECT source_hash FROM code")] == ["h1"]
    assert [r["session"] for r in conn.execute("SELECT session FROM node_code")] == ["s1"]
    conn.close()
    assert c.path.stat().st_size < size - 1_000_000  # VACUUM gave the space back


def test_nothing_is_deleted_when_a_saved_result_cannot_be_read(project):
    (project / ".sherlock" / "diagnoses" / "bad.json").write_text("{not json")
    c = Cassette(project / ".sherlock" / "cassette.db")
    before = len(c.calls())
    with pytest.raises(PruneError, match="nothing was deleted"):
        prune(c, project / ".sherlock", 30, dry_run=False, now=NOW)
    assert len(c.calls()) == before


def test_the_verb_exit_codes_and_json(project, capsys):
    argv = ["prune", "--older-than-days", "30", "--project", str(project)]
    assert main([*argv, "--dry-run"]) == 0
    doc = json.loads(capsys.readouterr().out)
    validator("prune").validate(doc)
    assert doc["dry_run"] is True and doc["removed"]["runs"] == ["a-old-pass", "ancient", "old-fail"]
    assert main(argv) == 0 and json.loads(capsys.readouterr().out)["dry_run"] is False
    assert main(["prune", "--older-than-days", "-1", "--project", str(project)]) == 2
    assert main([*argv[:-1], str(project / "nowhere")]) == 1
    assert "no recording" in capsys.readouterr().err


# --- every kept run still replays -------------------------------------------------------------------

def test_a_kept_run_replays_after_pruning_and_a_removed_one_no_longer_does(tmp_path):
    sherlock = tmp_path / ".sherlock"
    cassette = Cassette(sherlock / "cassette.db")
    shared = body("the same first prompt in both runs")
    plan = [("gone", 50, [shared, body("only the removed run asked this")]),
            ("kept", 55, [shared, body("only the kept run asked this")])]
    with StubServer() as stub:
        rt = Runtime(cassette, "record", "hash")
        shim_httpx.patch(httpx, rt)
        try:
            live = {}
            for thread, age, bodies in plan:
                for b in bodies:
                    live[json.dumps(b)] = httpx.post(stub.url + PATH, json=b).content
                add_session(cassette, thread, age)
                tag(cassette, thread, thread, age)
        finally:
            shim_httpx.unpatch(httpx)
    save(sherlock, "tests", "kept.json", {"session": "kept", "results": [{"id": "t", "thread_id": "kept", "outcome": "pass"}]})
    out = prune(cassette, sherlock, 30, dry_run=False, now=NOW, force=True)  # no summary for the old session
    assert out["removed"]["runs"] == ["gone"] and out["kept"]["baseline_runs"] == ["kept"]

    shim_httpx.patch(httpx, Runtime(Cassette(sherlock / "cassette.db"), "replay", "hash"))  # the stub is gone: replay only
    try:
        for b in plan[1][2]:
            assert httpx.post(stub.url + PATH, json=b).content == live[json.dumps(b)]
        with pytest.raises(CannotSay):
            httpx.post(stub.url + PATH, json=plan[0][2][1])
    finally:
        shim_httpx.unpatch(httpx)


@pytest.fixture
def untested(tmp_path):
    """Recorded with pytest or `sherlock rec`: no `.sherlock/tests/` summary, so no run's baseline status is known."""
    sherlock = tmp_path / ".sherlock"
    c = Cassette(sherlock / "cassette.db")
    add_session(c, "p1", 60)
    add_run(c, "old-pass", "p1", 60)
    add_run(c, "new", "p1", 1)
    return tmp_path


def test_runs_with_no_saved_summary_are_listed_as_unprotected(untested):
    c = Cassette(untested / ".sherlock" / "cassette.db")
    out = prune(c, untested / ".sherlock", 30, dry_run=True, now=NOW)
    assert out["removed"]["runs"] == ["old-pass"] and out["unprotected"]["runs"] == ["old-pass"]
    assert "without sherlock test --inputs" in out["unprotected"]["reason"]
    validator("prune").validate(out)


def test_a_real_delete_refuses_unprotected_runs_unless_forced(untested, capsys):
    argv = ["prune", "--older-than-days", "30", "--project", str(untested)]
    c = Cassette(untested / ".sherlock" / "cassette.db")
    before = len(c.calls())
    assert main(argv) == 2 and "nothing was deleted" in capsys.readouterr().err
    assert len(c.calls()) == before
    assert main([*argv, "--force"]) == 0
    assert json.loads(capsys.readouterr().out)["removed"]["runs"] == ["old-pass"]
    assert {r["thread_id"] for r in c.calls()} == {"new"}


def test_runs_with_a_summary_are_not_unprotected(project):
    c = Cassette(project / ".sherlock" / "cassette.db")
    assert "unprotected" not in prune(c, project / ".sherlock", 30, dry_run=True, now=NOW)
