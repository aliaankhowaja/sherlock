#!/usr/bin/env python3
"""End to end, on any machine with Python 3.12+, the example installed and `sherlock-rec` on the PATH.

For each story: make a throw-away copy of the project, record the ten tests passing, accept them, plant the story's
break, run the ten tests again, ask Sherlock which agent broke Ayesha's run, and check the answer.

    python e2e.py                  all six stories
    python e2e.py settings joint    just these

Standard library only. Leaves nothing behind: the copy is deleted at the end (set KEEP=1 to keep it).
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import signal
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
TARGET = "ayesha-car-loan"  # the headline applicant: every story turns her down or changes her answer
# story -> (the agents Sherlock must name, one list per alternative; the statuses it may end in)
EXPECT = {
    "settings": ([["affordability_calculator"]], {"found"}),
    "joint": ([["affordability_calculator", "policy_checker"]], {"found"}),
    "code-refactor": ([["affordability_calculator", "policy_checker"]], {"found", "abstain"}),
    "outside": ([["credit_score_lookup"]], {"found"}),
    "either": ([["affordability_calculator"], ["policy_checker"]], {"found"}),
    "cannot-tell": ([["application_reader", "letter_writer"]], {"abstain"}),
}


def tool(name: str) -> list[str]:
    """`sherlock-rec`, from this Python's own Scripts/bin folder first, then the PATH."""
    found = shutil.which(name, path=str(Path(sys.executable).parent)) or shutil.which(name)
    if not found:
        sys.exit(f"{name} not found. Install Sherlock into this environment first (see README.md).")
    return [found]


def run(cmd: list[str], cwd: Path, env: dict, ok=(0,)) -> subprocess.CompletedProcess:
    done = subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, encoding="utf-8")
    if done.returncode not in ok:
        sys.exit(f"FAILED ({done.returncode}): {' '.join(cmd)}\n{done.stdout[-1500:]}\n{done.stderr[-1500:]}")
    return done


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_run(project: Path, env: dict) -> dict:
    """`sherlock-rec test` on the project's tests/inputs.jsonl; exit 100 only means some tests failed."""
    done = run([*tool("sherlock-rec"), "test", "--inputs", "tests/inputs.jsonl", "--project", "."], project, env,
               ok=(0, 100))
    return json.loads(done.stdout)


def thread_of(summary: dict, test_id: str) -> str:
    return next(r["thread_id"] for r in summary["results"] if r["id"] == test_id)


def diagnose(project: Path, env: dict, failed: str, good: str, operators: list[str]) -> dict:
    """Start the app in replay mode (it cannot reach any service), diagnose, stop it. Returns the diagnosis."""
    port = free_port()
    launcher = [sys.executable, "-c", "from langgraph_cli.cli import cli; cli()", "dev", "--no-browser",
                "--no-reload", "--host", "127.0.0.1", "--port", str(port)]
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    server = subprocess.Popen([sys.executable, "-m", "sherlock", "run", "--replay", "--cassette",
                               ".sherlock/cassette.db", "--", *launcher], cwd=project, env=env, creationflags=flags,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(120):
            try:
                direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # no system proxy for loopback
                direct.open(f"http://127.0.0.1:{port}/ok", timeout=1)
                break
            except OSError:
                time.sleep(1)
        else:
            sys.exit("the replay server did not start")
        result = {}
        for operator in operators:  # settings first, then the behaviour swap (what `--operator auto` does)
            run([*tool("sherlock-rec"), "diagnose", "--thread-id", failed, "--good-run", good, "-c", "sherlock.yaml",
                 "--node-map", "node-map.yaml", "--url", f"http://127.0.0.1:{port}", "--operator", operator,
                 "--out", ".sherlock"], project, env, ok=(0, 75))
            result = json.loads((project / ".sherlock" / "diagnoses" / f"{failed}.json").read_text(encoding="utf-8"))
            if result["status"] == "found":
                break
        return result
    finally:
        if os.name == "nt":
            server.send_signal(signal.CTRL_BREAK_EVENT)
        else:  # the `sherlock run` wrapper passes only Ctrl-C on to the app; SIGTERM would orphan it
            server.send_signal(signal.SIGINT)
        try:
            server.wait(30)
        except subprocess.TimeoutExpired:
            server.kill()


def named(diagnosis: dict) -> list[list[str]]:
    """The agents a diagnosis names: its minimal sets or, when it abstains, the set it says passes but is not proven
    minimal ("{a, b} passes but is not confirmed minimal")."""
    sets = sorted(sorted(s) for s in diagnosis.get("minimal_sets", []))
    found = re.search(r"\{([^}]*)\} passes but is not confirmed minimal", diagnosis.get("reason", ""))
    return sets or ([sorted(n.strip() for n in found.group(1).split(","))] if found else [])


def operators() -> list[str]:
    """`auto` when this Sherlock has it, else settings then behaviour swap, tried in turn."""
    help_text = run([*tool("sherlock-rec"), "diagnose", "--help"], HERE, os.environ).stdout
    return ["auto"] if "auto" in help_text.split("--operator", 1)[-1][:120] else ["context", "output"]


def main(names: list[str]) -> None:
    names = names or list(EXPECT)
    bad = [n for n in names if n not in EXPECT]
    if bad:
        sys.exit(f"unknown story {bad}; choose from {list(EXPECT)}")
    work = Path(tempfile.mkdtemp(prefix="loans-e2e-"))
    project = work / "app"
    env = {**os.environ, "PYTHONPATH": str(project), "LANGGRAPH_CLI_NO_ANALYTICS": "1", "PYTHONUTF8": "1"}
    failures = []
    try:
        run([sys.executable, str(HERE / "demo.py"), "init", str(project)], HERE, env)
        good = test_run(project, env)
        assert good["counts"]["pass"] == 10, f"the good version must pass all ten tests: {good['counts']}"
        run([*tool("sherlock-rec"), "accept", "--session", good["session"], "--project", "."], project, env)
        good_thread, ops = thread_of(good, TARGET), operators()
        print(f"good: 10 of 10 pass; diagnosing with {ops}")
        for name in names:
            run([sys.executable, "demo.py", "break", name], project, env)
            broken = test_run(project, env)
            outcome = next(r["outcome"] for r in broken["results"] if r["id"] == TARGET)
            diagnosis = diagnose(project, env, thread_of(broken, TARGET), good_thread, ops) if outcome == "fail" else {}
            sets, (want, statuses) = named(diagnosis), EXPECT[name]
            ok = outcome == "fail" and sets == sorted(want) and diagnosis["status"] in statuses
            print(f"{'PASS' if ok else 'FAIL'} {name}: {broken['counts']['fail']} of 10 fail; {TARGET} {outcome}; "
                  f"{diagnosis.get('status')} {sets} {diagnosis.get('reason_code') or ''}")
            if not ok:
                failures.append(name)
            run([sys.executable, "demo.py", "reset"], project, env)
    finally:
        if os.environ.get("KEEP"):
            print(f"kept {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)
    if failures:
        sys.exit(f"stories that did not give the expected diagnosis: {failures}")
    print("every story gives the expected diagnosis")


if __name__ == "__main__":
    main(sys.argv[1:])
