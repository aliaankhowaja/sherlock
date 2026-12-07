"""Behaviour swap, live: the `output` restore operator against a real `langgraph dev` (the quote_desk team).

Every fault lives in an external feed (the harness echo stub's /feed), never in the run context, so a failed run and
its passing run have the same input, code and context. The `context` operator has nothing to restore; the `output`
operator swaps in nodes' outputs from the passing run and must find exactly the gold sets, derived the way the
evaluation derives gold (restore subsets in-process, observe the check). Same workflow as test_g3_live.py: record,
stop the feed, replay inside the socket trap. Skipped when langgraph-cli is not installed.
"""

import json
import shutil
import subprocess
import sys

import pytest
from test_contract import validator
from test_g3_live import HARNESS, LAUNCHER, TESTS, Server, http

pytest.importorskip("langgraph_cli")
sys.path.insert(0, str(HARNESS))

from sherlock_harness import stub  # noqa: E402
from sherlock_harness.catalog import SWAP_TEAMS, gold_minimal_sets, stub_env  # noqa: E402
from sherlock_harness.teams import quote_desk  # noqa: E402

from sherlock.cassette import Cassette  # noqa: E402
from sherlock.checks import Checks  # noqa: E402
from sherlock.diagnose import diagnose  # noqa: E402
from sherlock.g3 import Client, node_runs, run_g3  # noqa: E402
from sherlock.search import Budget  # noqa: E402

CASES = {"single": ["fx.stale_rate"], "joint": ["fx.stale_rate", "vat.renamed_field"],
         "either": ["carrier_a.down", "carrier_b.down"]}
EXPECT = {"single": {frozenset({"fx"})}, "joint": {frozenset({"fx", "vat"})},
          "either": {frozenset({"carrier_a"}), frozenset({"carrier_b"})}}
CHECKS = Checks(quote_desk.CHECK, "final_output", TESTS, TESTS / "x.yaml")


@pytest.fixture(scope="module")
def lab(tmp_path_factory):
    work = tmp_path_factory.mktemp("swap")
    shutil.copytree(HARNESS / "sherlock_harness", work / "sherlock_harness", ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy(HARNESS / "pyproject.toml", work / "pyproject.toml")
    (work / "launcher.py").write_text(LAUNCHER + "\n")
    (work / "langgraph.json").write_text(json.dumps({"dependencies": ["."], "graphs": {
        "quote_desk": "./sherlock_harness/teams/quote_desk.py:graph"}}))
    cassette = work / ".sherlock" / "cassette.db"
    feed = stub.EchoStub().start()
    recorder = Server(work, replay=False, cassette=cassette, stub_port=feed.port, log=work / "record.log")
    threads = {}
    try:
        for key, faults in {"good": [], **CASES}.items():
            stub.FEED.clear()
            stub.FEED.update(quote_desk.feed_for(faults))  # the world changes; the run context does not
            tid = http(recorder.url, "POST", "/threads", {"metadata": {"assistant_id": "quote_desk"}})["thread_id"]
            http(recorder.url, "POST", f"/threads/{tid}/runs/wait",
                 {"assistant_id": "quote_desk", "input": quote_desk.INPUT, "durability": "sync"})
            threads[key] = tid
    finally:
        recorder.stop()
        feed.stop()  # the feed is gone from here on
    server = Server(work, replay=True, cassette=cassette, stub_port=feed.port, log=work / "replay.log")
    yield dict(work=work, url=server.url, client=Client(server.url), cassette=cassette, threads=threads)
    server.stop()
    assert not (work / "net_attempts.txt").exists(), "the replay server tried to open a connection"


def gold(faults):
    with stub_env():
        return {frozenset(s) for s in gold_minimal_sets(SWAP_TEAMS["quote_desk"], faults)}


def dx(lab, key, operator):
    return diagnose(lab["client"], lab["threads"][key], None, CHECKS, lab["cassette"], Budget(),
                    good_runs=[lab["threads"]["good"]], operator=operator)


def trial(lab, key, restore):
    good = node_runs(http(lab["url"], "POST", f"/threads/{lab['threads']['good']}/history", {"limit": 100}))
    return run_g3(lab["client"], lab["threads"][key], restore, good, CHECKS, lab["cassette"], operator="output")


@pytest.mark.parametrize("key", CASES)
def test_the_context_operator_has_nothing_to_restore(lab, key):
    r = dx(lab, key, "context")
    assert r["status"] == "abstain" and r["reason_code"] == "no_candidates" and r["trials"] == [], r["reason"]
    assert r["operator"] == "context" and "changes nothing" in r["pruning"]["pruned"][CASES[key][0].split(".")[0]]


@pytest.mark.parametrize("key", CASES)
def test_the_output_operator_finds_exactly_the_gold_sets(lab, key):
    r = dx(lab, key, "output")
    assert r["status"] == "found", r["reason"]
    assert {frozenset(s) for s in r["minimal_sets"]} == gold(CASES[key]) == EXPECT[key]
    assert r["operator"] == "output" and {t["operator"] for t in r["trials"]} == {"output"}
    validator("diagnosis").validate(r)
    quote = next(t for t in r["trials"] if t["restored"] == ["quote"])  # the final writer: never blamed blindly
    assert quote["label"] == "cannot_say" and "different state" in quote["reason"]
    assert Cassette(lab["cassette"]).abstains() == []


def test_parallel_siblings_are_swapped_in_one_step(lab):
    v = trial(lab, "joint", ["fx", "vat"])
    assert v.verdict == "pass" and v.fork_node == "fx" and v.evidence["swapped"] == {"fx": 1, "vat": 1}
    fork = http(lab["url"], "POST", f"/threads/{v.fork_thread}/history", {"limit": 100})
    step = {t["name"]: t["result"] for s in fork for t in s["tasks"] if "carrier_a" in s["next"]}
    assert step == {"fx": {"fx": 1.1}, "vat": {"vat": 0.2}, "carrier_a": {"eta_a": 3}, "carrier_b": {"eta_b": 5}}


def test_a_later_node_is_swapped_after_an_interrupt(lab):
    v = trial(lab, "single", ["fx", "quote"])  # quote's turn comes after a resumed step: interrupt, rebuild, swap
    assert v.verdict == "pass" and v.evidence["swapped"] == {"fx": 1, "quote": 1}, v.reason
    assert trial(lab, "single", ["quote"]).verdict == "abstain"  # alone, its input is still the failed run's


def test_a_restored_node_beside_an_unrestored_one_after_the_fork_cannot_say(lab):
    v = trial(lab, "single", ["parse", "fx"])
    assert v.verdict == "abstain" and "vat runs in the same step" in v.reason and v.fork_node == "parse"


def test_cli_operator_flag(lab, tmp_path):
    common = [sys.executable, "-m", "sherlock", "diagnose", "--url", lab["url"], "--thread-id",
              lab["threads"]["either"], "--cassette", str(lab["cassette"]), "--good-run", lab["threads"]["good"],
              "--out", str(tmp_path)]
    z = tmp_path / "sherlock.yaml"
    z.write_text(json.dumps({"assert": quote_desk.CHECK}))
    done = subprocess.run([*common, "-c", str(z), "--operator", "output"], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout)["minimal_sets"] == [["carrier_a"], ["carrier_b"]]
    context = subprocess.run([*common, "-c", str(z), "--operator", "context"], capture_output=True, text=True)
    assert context.returncode == 75 and json.loads(context.stdout)["operator"] == "context"
    auto = subprocess.run([*common, "-c", str(z)], capture_output=True, text=True)  # no setting differs: auto swaps
    assert auto.returncode == 0, auto.stderr
    assert json.loads(auto.stdout)["minimal_sets"] == [["carrier_a"], ["carrier_b"]]
    assert json.loads(auto.stdout)["operator_used"] == "output"
    bad = subprocess.run([*common, "-c", str(z), "--operator", "output", "--known-good", str(z)],
                         capture_output=True, text=True)
    assert bad.returncode == 1 and "--good-run" in bad.stderr
