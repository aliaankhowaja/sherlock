"""Record the exam grader's runs and diagnose the planted bugs with Sherlock (what record.sh and diagnose.sh call).

    python scripts/lab.py record      one recording session: a good run per student, one failed run per bug
    python scripts/lab.py diagnose    replay server (offline) + `sherlock-rec diagnose` per bug + expected-vs-actual
    python scripts/lab.py replay      just the replay server, for `sherlock serve --langgraph-url ...`

Ports: LG_PORT (LangGraph, default 2310), STUB_PORT (the stub model, default 5188). Use the same values for record
and diagnose: the model URL is part of each recorded request. Real model instead of the stub: export LLM_BASE_URL,
LLM_MODEL (and LLM_API_KEY) the same way for both steps.
"""

import json
import os
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BIN = Path(sys.executable).parent
SHERLOCK = ROOT / ".sherlock"
CASSETTE = SHERLOCK / "cassette.db"
RUNS = SHERLOCK / "runs.json"
PORT = int(os.environ.get("LG_PORT", "2310"))
STUB_PORT = int(os.environ.get("STUB_PORT", "5188"))
URL = f"http://127.0.0.1:{PORT}"
SPEC = json.loads((ROOT / "bugs.json").read_text())
ENV = {**os.environ, "PATH": f"{BIN}{os.pathsep}{os.environ['PATH']}", "LANGGRAPH_CLI_NO_ANALYTICS": "1",
       "LLM_BASE_URL": os.environ.get("LLM_BASE_URL", f"http://127.0.0.1:{STUB_PORT}/v1")}


def http(method, path, body=None):
    req = urllib.request.Request(URL + path, method=method, headers={"Content-Type": "application/json"},
                                 data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read() or b"null")


class Server:
    """`langgraph dev` under the Sherlock recorder (or under replay, which never calls anything live)."""

    def __init__(self, replay: bool):
        cmd = ["sherlock-rec", "run", *(["--replay"] if replay else []), "--cassette", str(CASSETTE), "--",
               "langgraph", "dev", "--no-browser", "--no-reload", "--port", str(PORT)]
        self.log = open(SHERLOCK / ("replay.log" if replay else "record.log"), "w")
        self.proc = subprocess.Popen(cmd, cwd=ROOT, env=ENV, stdout=self.log, stderr=subprocess.STDOUT,
                                     preexec_fn=lambda: signal.signal(signal.SIGINT, signal.SIG_DFL))  # even if run with &
        for _ in range(120):
            try:
                urllib.request.urlopen(URL + "/ok", timeout=1)
                return
            except Exception:
                if self.proc.poll() is not None:
                    sys.exit(f"server exited early, see {self.log.name}")
                time.sleep(1)
        self.stop()
        sys.exit(f"server did not start, see {self.log.name}")

    def stop(self):
        if self.proc.poll() is None:  # SIGINT lets the in-memory server save its threads for the replay server
            self.proc.send_signal(signal.SIGINT)
            try:
                self.proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.proc.kill()


def check_of(path):
    from sherlock.checks import load_checks
    return load_checks(ROOT / path)


def passes(checks, output) -> bool:
    from sherlock.checks import evaluate
    return evaluate(checks.assertions, output, checks.base_dir).passed


def record() -> None:
    import shutil
    from exam_grader.stub_llm import serve
    shutil.rmtree(ROOT / ".langgraph_api", ignore_errors=True)
    shutil.rmtree(SHERLOCK, ignore_errors=True)
    SHERLOCK.mkdir()
    stub = None
    if "LLM_BASE_URL" not in os.environ:  # no real model configured: start the local stub
        import threading
        stub = serve(STUB_PORT)
        threading.Thread(target=stub.serve_forever, daemon=True).start()
    server = Server(replay=False)
    runs = {"good": {}, "bugs": {}}

    def run(submission, config):
        tid = http("POST", "/threads", {"metadata": {"assistant_id": SPEC["graph"]}})["thread_id"]
        state = http("POST", f"/threads/{tid}/runs/wait", {
            "assistant_id": SPEC["graph"], "durability": "sync", "context": config,
            "input": {"submission": json.loads((ROOT / "tests/submissions" / f"{submission}.json").read_text())}})
        return tid, state["final_output"]

    try:
        default = check_of("sherlock.yaml")
        for who in ["alice", *dict.fromkeys(b["submission"] for b in SPEC["bugs"])]:
            tid, out = run(who, SPEC["good_config"])
            runs["good"][who] = tid
            ok = passes(default, out) if who == "alice" else None
            print(f"good  {who:6} {tid}" + ("" if ok is None else f"  default check: {'pass' if ok else 'FAIL'}"))
        for b in SPEC["bugs"]:
            tid, out = run(b["submission"], {**SPEC["good_config"], **b["config"]})
            runs["bugs"][b["id"]] = tid
            good = passes(check_of(f"checks/{b['id']}.yaml"), out)
            print(f"bug   {b['id']:28} {tid}  check: {'pass (planted bug has no effect!)' if good else 'fails, as planned'}")
    finally:
        server.stop()
        if stub:
            stub.shutdown()
    RUNS.write_text(json.dumps(runs, indent=2))
    print(f"recorded to {CASSETTE} (thread ids in {RUNS})")


def replay(then=None) -> None:
    server = Server(replay=True)
    try:
        if then:
            then()
        else:
            print(f"replay server on {URL} (Ctrl-C to stop)", flush=True)
            signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
            time.sleep(10 ** 7)
    except KeyboardInterrupt:
        pass
    finally:
        server.stop()


def diagnose_all() -> None:
    runs = json.loads(RUNS.read_text())
    bad = []
    for b in SPEC["bugs"]:
        tid, good = runs["bugs"][b["id"]], runs["good"][b["submission"]]
        proc = subprocess.run(["sherlock-rec", "diagnose", "--thread-id", tid, "--good-run", good, "--url", URL,
                               "--cassette", str(CASSETTE), "-c", str(ROOT / f"checks/{b['id']}.yaml")],
                              env=ENV, capture_output=True, text=True)
        if proc.returncode not in (0, 75):
            sys.exit(f"{b['id']}: sherlock-rec diagnose failed:\n{proc.stderr[-800:]}")
        art = json.loads((SHERLOCK / "diagnoses" / f"{tid}.json").read_text())
        got = sorted(sorted(s) for s in art["minimal_sets"])
        want = sorted(sorted(s) for s in b["expect"]["culprits"])
        ok = art["status"] == b["expect"]["status"] and got == want
        bad += [] if ok else [b["id"]]
        print(f"\n[{'ok' if ok else 'MISMATCH'}] {b['id']} ({b['submission']}): {b['story']}")
        print(f"    Sherlock: {art['status']}: {art['reason']}")
        if art["status"] == "abstain":
            print(f"    reason_code: {art['reason_code']}")
        if not ok:
            print(f"    expected {b['expect']['status']} {want}, got {art['status']} {got}")
    print(f"\n{len(SPEC['bugs']) - len(bad)}/{len(SPEC['bugs'])} diagnoses as expected")
    if bad:
        sys.exit(1)


if __name__ == "__main__":
    {"record": record, "replay": replay, "diagnose": lambda: replay(diagnose_all)}[sys.argv[1]]()
