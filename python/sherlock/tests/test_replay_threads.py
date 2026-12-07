"""Replay serves an identical request the answer recorded in the run being replayed, not the oldest answer anyone
recorded: an outside service that answered differently in the failed run must not be papered over by the passing run."""

import pytest

import sherlock.cassette as cassette_mod
import sherlock.runtime as runtime_mod
from sherlock.cassette import Cassette
from sherlock.runtime import Runtime

REQUEST = b'{"course": "CS-310"}'
NAME = "GET http://timetable/slots"


def record(c, monkeypatch, thread, answer):
    monkeypatch.setattr(cassette_mod, "attribution", lambda: {"thread_id": thread, "node": "timetable"})
    cid = c.begin("http", NAME, REQUEST)
    c.finish(cid, status=200, headers=[], is_sse=False, duration_ms=1.0, chunks=[answer])


@pytest.fixture
def rt(tmp_path, monkeypatch):
    c = Cassette(tmp_path / "c.db")
    record(c, monkeypatch, "PASSING", b"open")  # recorded first: today's oldest answer
    record(c, monkeypatch, "FAILED", b"cancelled")
    return Runtime(c, "replay"), c


def serve(rt, monkeypatch, node, thread="fork-1"):
    monkeypatch.setattr(runtime_mod, "attribution", lambda: {"thread_id": thread, "node": node})
    row = rt.lookup("http", NAME, REQUEST)
    return rt.cassette.chunks(row["id"])[0]


def test_a_trial_replays_the_failed_runs_own_answer_for_nodes_that_are_not_restored(rt, monkeypatch):
    rt, c = rt
    c.start_trial("FAILED", "PASSING", ["plan_assembler"])
    assert serve(rt, monkeypatch, "timetable") == b"cancelled"


def test_a_restored_node_gets_the_passing_runs_answer(rt, monkeypatch):
    rt, c = rt
    c.start_trial("FAILED", "PASSING", ["timetable"])
    assert serve(rt, monkeypatch, "timetable") == b"open"


def test_each_trial_starts_its_recordings_afresh_and_falls_back_to_the_oldest_when_the_run_has_none(rt, monkeypatch):
    rt, c = rt
    c.start_trial("FAILED", "PASSING", [])
    assert serve(rt, monkeypatch, "timetable") == b"cancelled"
    c.start_trial("FAILED", "PASSING", [])
    assert serve(rt, monkeypatch, "timetable") == b"cancelled"
    c.start_trial("NEVER-RECORDED", None, [])
    assert serve(rt, monkeypatch, "timetable") == b"open"  # no thread-matched recording: today's behaviour


def test_without_a_trial_the_run_a_call_is_made_in_is_served_first(rt, monkeypatch):
    rt, _ = rt
    assert serve(rt, monkeypatch, "timetable", thread="FAILED") == b"cancelled"
    assert serve(rt, monkeypatch, "timetable", thread="unknown") == b"open"


def test_an_old_cassette_without_the_trial_columns_still_opens(tmp_path):
    import sqlite3
    path = tmp_path / "old.db"
    with sqlite3.connect(path) as db:
        db.executescript("CREATE TABLE trials (id INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL);"
                         "INSERT INTO trials(at) VALUES (1.0);")
    c = Cassette(path)
    assert c.trial() == {"id": 1, "failed_thread": None, "good_thread": None, "restore": []}
