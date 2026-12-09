#!/usr/bin/env python3
"""End to end, on any machine with Python 3.12+, the example installed and `sherlock-rec` on the PATH.

For each story: make a throw-away copy of the project, record the fourteen tests passing, accept them, plant the story's
break, run the fourteen tests again, ask Sherlock which agent broke the story's headline patient, and check the answer.

    python e2e.py                  all five stories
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
# story -> (the headline patient, the agents Sherlock must name (one list per alternative), the statuses it may end in)
EXPECT = {
    "settings": ("junaid-sore-throat", [["insurance_checker"]], {"found"}),
    "joint": ("hina-child-fever", [["children_desk", "fee_calculator"]], {"found"}),
    "outside": ("hina-child-fever", [["insurance_checker"]], {"found"}),
    "either": ("hina-child-fever", [["children_desk"], ["fee_calculator"]], {"found"}),
    "cannot-tell": ("hina-child-fever", [["confirmation_writer", "intake_reader"]], {"abstain"}),
    "far-downstream": ("hina-child-fever", [["triage_router"]], {"found"}),
    "one-branch": ("zainab-rash", [["skin_desk"]], {"found"}),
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
    summary = json.loads(done.stdout)
    wait_persisted(project, *[r["thread_id"] for r in summary["results"] if r.get("thread_id")])
    stop_app_servers(project)
    return summary


def stop_app_servers(project: Path) -> None:
    """Stop the app servers still running in `project` once their threads are saved. `sherlock-rec test` and the replay
    wrapper leave the app running; a leftover server keeps writing its older thread store over the newer one, so the next
    replay server would not find the new run ("Thread ... not found"). Best effort: Linux (/proc) and macOS (lsof)."""
    if os.name == "nt":
        return
    pids = []
    if Path("/proc/self/cwd").exists():
        for entry in Path("/proc").iterdir():
            try:
                if entry.name.isdigit() and (entry / "cwd").resolve() == project.resolve() \
                        and b"langgraph_cli" in (entry / "cmdline").read_bytes():
                    pids.append(int(entry.name))
            except OSError:
                pass
    elif shutil.which("lsof"):
        found = subprocess.run(["lsof", "-a", "-d", "cwd", "-Fpn"], capture_output=True, text=True).stdout.split("\n")
        pids = [int(a[1:]) for a, b in zip(found, found[1:]) if b == f"n{project.resolve()}" and a.startswith("p")]
    for pid in pids:
        try:
            os.killpg(pid, signal.SIGKILL)  # the app is its own process group
        except OSError:
            try:
                os.kill(pid, signal.SIGKILL)
            except OSError:
                pass


def wait_persisted(project: Path, *threads: str, seconds: int = 120) -> None:
    """The app writes its threads to .langgraph_api a while after the run ends; a replay server started before that
    does not know them ("Thread ... not found"). Wait until every thread id is in the saved store."""
    store = project / ".langgraph_api" / ".langgraph_ops.pckl"
    for _ in range(seconds):
        if store.exists() and all(t.encode() in store.read_bytes() for t in threads):
            return
        time.sleep(1)
    sys.exit(f"the app never saved thread(s) {threads} to {store}")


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
        stop_app_servers(project)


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
    work = Path(tempfile.mkdtemp(prefix="clinic-e2e-"))
    project = work / "app"
    env = {**os.environ, "PYTHONPATH": str(project), "LANGGRAPH_CLI_NO_ANALYTICS": "1", "PYTHONUTF8": "1"}
    failures = []
    try:
        run([sys.executable, str(HERE / "demo.py"), "init", str(project)], HERE, env)
        good = test_run(project, env)
        assert good["counts"]["pass"] == 14, f"the good version must pass all fourteen tests: {good['counts']}"
        run([*tool("sherlock-rec"), "accept", "--session", good["session"], "--project", "."], project, env)
        ops = operators()
        print(f"good: 14 of 14 pass; diagnosing with {ops}")
        for name in names:
            run([sys.executable, "demo.py", "break", name], project, env)
            broken = test_run(project, env)
            target, want, statuses = EXPECT[name]
            outcome = next(r["outcome"] for r in broken["results"] if r["id"] == target)
            diagnosis = (diagnose(project, env, thread_of(broken, target), thread_of(good, target), ops)
                         if outcome == "fail" else {})
            sets = named(diagnosis)
            ok = outcome == "fail" and sets == sorted(want) and diagnosis["status"] in statuses
            print(f"{'PASS' if ok else 'FAIL'} {name}: {broken['counts']['fail']} of 14 fail; {target} {outcome}; "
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
