"""Pairing a failed run with a passing run of the same test id (`--discover-good`)."""

import pytest

from sherlock import diagnose as dg
from sherlock.sources import Source



class Server:
    """/threads/search honours metadata filters like the real server; `newest` is newest first."""

    def __init__(self, threads):
        self.threads, self.searches = threads, []

    def request(self, method, path, body=None):
        if path == "/threads/search":
            self.searches.append(body["metadata"])
            hits = [t for t in self.threads if body["metadata"].items() <= t["metadata"].items()]
            return hits[body.get("offset", 0):][:body["limit"]]
        return [{"created_at": ""}]  # a history


@pytest.fixture
def eligible(monkeypatch):
    """Every run is a usable source, so the test is about which runs are looked at."""
    monkeypatch.setattr(dg, "assess", lambda gid, confirmed, *a, **k: Source(gid, confirmed, eligible=True))
    monkeypatch.setattr(dg, "_context_of", lambda *a: {})


def thread(tid, **meta):
    return {"thread_id": tid, "metadata": {"graph_id": "g", **meta}}


def gather(server, test_id):
    return [s.thread_id for s in dg._gather_sources(server, "FAILED", "g", [], {}, None, [], True, test_id=test_id)]


def test_discovery_finds_the_run_of_the_same_test_beyond_the_newest_ten(eligible):
    newer = [thread(f"other{i}", sherlock_test=f"t{i}") for i in range(30)]  # 30 newer runs of other tests
    server = Server(newer + [thread("PAIR", sherlock_test="mine"), thread("FAILED", sherlock_test="mine")])
    assert gather(server, "mine") == ["PAIR"]  # the failed run itself is never its own source


def test_a_suite_larger_than_the_cap_still_pairs_every_test(eligible):
    runs = [thread(f"r{i}", sherlock_test=f"t{i % 15}") for i in range(45)]
    assert gather(Server(runs), "t14") == ["r14", "r29", "r44"] and dg.DISCOVER_CAP < 15


def test_without_a_match_the_old_same_input_search_is_the_fallback(eligible):
    server = Server([thread(f"r{i}", sherlock_test=f"t{i}") for i in range(20)])
    assert gather(server, "unmatched") == [f"r{i}" for i in range(dg.DISCOVER_CAP)]
    assert gather(server, None) == [f"r{i}" for i in range(dg.DISCOVER_CAP)]  # a run that is not from `test`


def test_trial_forks_are_never_paired(eligible):
    server = Server([thread("FORK", sherlock_test="mine", sherlock_fork_of="FAILED"), thread("PAIR", sherlock_test="mine")])
    assert gather(server, "mine") == ["PAIR"]


def test_ineligible_pairs_fall_back_to_recent_runs(monkeypatch):
    monkeypatch.setattr(dg, "assess", lambda gid, confirmed, *a, **k: Source(gid, confirmed, eligible=gid == "r1"))
    monkeypatch.setattr(dg, "_context_of", lambda *a: {})
    server = Server([thread("r1"), thread("PAIR", sherlock_test="mine")])
    assert gather(server, "mine") == ["PAIR", "r1"]
