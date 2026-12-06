"""Spike: what `update_state(as_node=...)` really does on a live `langgraph dev`, for the `output` restore operator.

Uses the `quote_desk` team (parse -> fx || vat || carrier_a || carrier_b -> quote). Starts its own echo stub (the
team's feed) and its own `langgraph dev` on a free port in a temp copy of the harness, records a passing run and a
run whose feed served a stale EUR rate, then checks:

  1. a single `POST /threads/{id}/state` with `as_node=fx` at a checkpoint whose `next` holds fx and three
     parallel siblings: which nodes still run afterwards;
  2. one superstep holding several updates (`POST /threads` `supersteps`), one per node of the step;
  3. whether the swapped write shows up as the node's task `result` in the history, and the checkpoint `source`;
  4. `interrupt_before` over `runs/wait` (and that it never fires on the first step of a resumed run), then a
     single update for the interrupted node.

    cd eval/harness && uv run python spikes/output_swap.py

Exits non-zero if an expectation fails. Results go to spikes/results/.
"""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from datetime import date
from pathlib import Path

import httpx

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from sherlock_harness import stub  # noqa: E402
from sherlock_harness.catalog import passes  # noqa: E402
from sherlock_harness.teams import quote_desk  # noqa: E402

results: list[dict] = []


def record(name, expected, observed, note=""):
    ok = expected == observed
    results.append({"check": name, "expected": expected, "observed": observed, "ok": ok, "note": note})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}: expected {expected!r}, observed {observed!r}")


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def main() -> int:
    feed = stub.EchoStub().start()
    work = Path(tempfile.mkdtemp(prefix="swap-spike-"))
    shutil.copytree(HERE.parent / "sherlock_harness", work / "sherlock_harness",
                    ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy(HERE.parent / "pyproject.toml", work / "pyproject.toml")
    (work / "langgraph.json").write_text(json.dumps(
        {"dependencies": ["."], "graphs": {"quote_desk": "./sherlock_harness/teams/quote_desk.py:graph"}}))
    p = port()
    server = subprocess.Popen(
        [sys.executable, "-c", "from langgraph_cli.cli import cli; cli()", "dev", "--no-browser", "--no-reload",
         "--port", str(p)], cwd=work, stdout=open(work / "server.log", "w"), stderr=subprocess.STDOUT,
        env={**os.environ, "STUB_URL": feed.url, "LANGGRAPH_CLI_NO_ANALYTICS": "1"})
    api = httpx.Client(base_url=f"http://127.0.0.1:{p}", timeout=60)
    try:
        for _ in range(120):
            try:
                api.get("/ok")
                break
            except httpx.HTTPError:
                time.sleep(1)
        check(api)
    finally:
        server.terminate()
        server.wait(30)
        feed.stop()
        shutil.rmtree(work, ignore_errors=True)
    out = HERE / "results" / f"output_swap-{date.today().isoformat()}.json"
    versions = {m: __import__("importlib.metadata").metadata.version(m)
                for m in ("langgraph", "langgraph-api", "langgraph-runtime-inmem")}
    out.write_text(json.dumps({"versions": versions, "results": results}, indent=2) + "\n")
    print(f"{sum(r['ok'] for r in results)}/{len(results)} checks pass -> {out}")
    return 0 if all(r["ok"] for r in results) else 1


def check(api: httpx.Client) -> None:
    def run(faults):
        stub.FEED.clear()
        stub.FEED.update(quote_desk.feed_for(faults))
        tid = api.post("/threads", json={"metadata": {"graph_id": "quote_desk"}}).json()["thread_id"]
        api.post(f"/threads/{tid}/runs/wait", json={"assistant_id": "quote_desk", "input": quote_desk.INPUT,
                                                    "durability": "sync"}).raise_for_status()
        return list(reversed(history(tid)))

    def history(tid):
        return api.post(f"/threads/{tid}/history", json={"limit": 100}).json()

    def writes(snap):
        return [{"values": t["result"], "as_node": t["name"]} for t in snap["tasks"] if t.get("result") is not None]

    def fork(supersteps):
        return api.post("/threads", json={"metadata": {"graph_id": "quote_desk"}, "supersteps": supersteps}).json()

    good, bad = run([]), run(["fx.stale_rate"])
    i = next(i for i, s in enumerate(bad) if "fx" in s["next"])
    j = next(i for i, s in enumerate(good) if "fx" in s["next"])
    prefix = [{"updates": writes(s)} for s in bad[:i]]
    out = {n: t["result"] for s in good for t in s["tasks"] for n in [t["name"]] if t.get("result") is not None}
    rec = {t["name"]: t["result"] for t in bad[i]["tasks"]}
    record("fork point: fx runs with three parallel siblings", ["carrier_a", "carrier_b", "fx", "vat"],
           sorted(bad[i]["next"]))
    record("the failed and passing runs reach fx with the same state", True, bad[i]["values"] == good[j]["values"])

    # 1. one update as_node=fx at a checkpoint whose next also holds the siblings
    t1 = fork(prefix)["thread_id"]
    at = history(t1)[0]
    r = api.post(f"/threads/{t1}/state", json={"values": out["fx"], "as_node": "fx", "checkpoint": at["checkpoint"]})
    after = history(t1)[0]
    record("single update as_node=fx: next afterwards", ["quote"], after["next"],
           "the siblings' triggers are cleared: they never run (see apply_writes, bump_step)")
    record("single update: checkpoint metadata source", "update", (after["metadata"] or {}).get("source"))
    record("single update: fx's task at the old checkpoint carries the written values", out["fx"],
           next(t.get("result") for t in history(t1)[1]["tasks"] if t["name"] == "fx"))
    final = api.post(f"/threads/{t1}/runs/wait", json={"assistant_id": "quote_desk", "input": None,
                                                       "checkpoint": after["checkpoint"]}).json()
    record("single update: the dropped siblings' keys are missing downstream", True,
           "__error__" in final or "vat" not in final, f"r={r.status_code}; final={str(final)[:160]}")

    # 2. one superstep with every task of the step: fx swapped, siblings from the failed run's record
    step = [{"values": out["fx"], "as_node": "fx"}] + [{"values": rec[n], "as_node": n}
                                                         for n in ("vat", "carrier_a", "carrier_b")]
    t2 = fork(prefix + [{"updates": step}])["thread_id"]
    h2 = history(t2)
    record("bulk superstep: next afterwards", ["quote"], h2[0]["next"])
    record("bulk superstep: one checkpoint per superstep", len(prefix) + 1, len(h2))
    record("bulk superstep: the fork point is the prefix's last checkpoint", True,
           h2[1]["values"] == bad[i]["values"] and sorted(h2[1]["next"]) == sorted(bad[i]["next"]))
    record("bulk superstep: each task of the step carries its written values",
           {"fx": out["fx"], **{n: rec[n] for n in ("vat", "carrier_a", "carrier_b")}},
           {t["name"]: t.get("result") for t in h2[1]["tasks"]})

    # 4. interrupt_before over HTTP. The first superstep of a resumed run never interrupts (the loop marks every
    #    channel as seen on resume), so a restored node that is already next must be written before resuming.
    api.post(f"/threads/{t2}/runs/wait", json={"assistant_id": "quote_desk", "input": None,
                                               "checkpoint": h2[0]["checkpoint"], "interrupt_before": ["quote"],
                                               "durability": "sync"}).raise_for_status()
    record("interrupt_before=[quote] when quote is already next: quote runs anyway", [len(h2) + 1, []],
           [len(history(t2)), history(t2)[0]["next"]])
    t3 = fork(prefix)["thread_id"]
    api.post(f"/threads/{t3}/runs/wait", json={"assistant_id": "quote_desk", "input": None,
                                               "interrupt_before": ["quote"], "durability": "sync"}).raise_for_status()
    stop = history(t3)[0]
    record("interrupt_before=[quote] one step earlier: the run stops with quote next", ["quote"], stop["next"])
    api.post(f"/threads/{t3}/state", json={"values": out["quote"], "as_node": "quote",
                                           "checkpoint": stop["checkpoint"]}).raise_for_status()
    done = history(t3)[0]
    record("update as_node=quote at the interrupt: nothing is left to run", [], done["next"])
    record("swapping the final writer alone passes the check although fx is still wrong", True,
           passes(quote_desk.CHECK, done["values"]["final_output"]) and done["values"]["fx"] == rec["fx"]["fx"],
           "why the operator refuses to swap a node whose input differs from the passing run's")
    record("swapping only fx (siblings recorded) and running quote passes the check", True,
           passes(quote_desk.CHECK, (api.post(f"/threads/{fork(prefix + [{'updates': step}])['thread_id']}/runs/wait",
                                              json={"assistant_id": "quote_desk", "input": None}).json())
                  ["final_output"]))


if __name__ == "__main__":
    sys.exit(main())
