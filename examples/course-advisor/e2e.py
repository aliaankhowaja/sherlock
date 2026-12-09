#!/usr/bin/env python3
"""End-to-end check of the demo: record a good baseline, make each story's edit, and assert that Sherlock names the
expected agent(s). Standard library only; runs on Windows, macOS and Linux, in a throwaway folder it deletes.

    python e2e.py                  all stories
    python e2e.py fees-v2-4        only some stories

Needs, in the current Python environment: this example's dependencies and Sherlock (`python -m sherlock`).
E2E_OPERATOR=output|context|auto picks how Sherlock restores an agent (default: Sherlock's own default).
"""

import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import demo  # noqa: E402  (the same stories the presenter uses)

SHERLOCK = [sys.executable, "-m", "sherlock"]
NEW_GROUP = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0


def run(args, cwd, check=True):
    done = subprocess.run(args, cwd=cwd, text=True, capture_output=True, encoding="utf-8")
    if check and done.returncode:
        sys.exit(f"FAILED: {' '.join(map(str, args))}\n{done.stdout[-1500:]}\n{done.stderr[-1500:]}")
    return done


def test_run(project):
    """One `sherlock test` over tests/inputs.jsonl: {test id: (outcome, thread id)} and the session id."""
    done = run([*SHERLOCK, "test", "--inputs", "tests/inputs.jsonl"], project, check=False)
    if done.returncode not in (0, 100):
        # the app's own log says why it would not start; the work folder is deleted on exit, so print it now
        logs = "".join(f"\n--- {f.name}\n{f.read_text(encoding='utf-8', errors='replace')[-3000:]}"
                       for f in sorted((Path(project) / ".sherlock" / "tests").glob("*.server.log")))
        sys.exit(f"FAILED: sherlock test (exit {done.returncode})\n{done.stderr[-2000:]}{logs}")
    summary = json.loads(done.stdout)
    return summary["session"], {r["id"]: (r["outcome"], r["thread_id"]) for r in summary["results"]}


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ReplayApp:
    """The app under `sherlock run --replay`: it answers from the recording and can reach nothing live."""

    def __init__(self, project):
        port = free_port()
        self.url = f"http://127.0.0.1:{port}"
        cmd = [*SHERLOCK, "run", "--replay", "--cassette", ".sherlock/cassette.db", "--", sys.executable, "-c",
               "from langgraph_cli.cli import cli; cli()", "dev", "--no-browser", "--no-reload", "--port", str(port)]
        self.log = open(Path(project) / ".sherlock" / "replay.log", "w")
        self.proc = subprocess.Popen(cmd, cwd=project, stdout=self.log, stderr=subprocess.STDOUT, creationflags=NEW_GROUP,
                                     env={**os.environ, "LANGGRAPH_CLI_NO_ANALYTICS": "1"})
        for _ in range(120):
            try:
                urllib.request.urlopen(self.url + "/ok", timeout=1)
                return
            except OSError:
                if self.proc.poll() is not None:
                    sys.exit(f"FAILED: the replay app exited while starting, see {self.log.name}")
                time.sleep(1)
        self.stop()
        sys.exit("FAILED: the replay app did not start within 120 s")

    def stop(self):
        if self.proc.poll() is None:
            self.proc.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGINT)
            try:
                self.proc.wait(30)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.log.close()


def diagnose(project, failed, good):
    app = ReplayApp(project)
    try:
        cmd = [*SHERLOCK, "diagnose", "--thread-id", failed, "--good-run", good, "--url", app.url]
        if os.environ.get("E2E_OPERATOR"):
            cmd += ["--operator", os.environ["E2E_OPERATOR"]]
        done = run(cmd, project, check=False)  # exit 0 means a verdict was reached; "cannot say" is a verdict too
        if not done.stdout.strip():
            sys.exit(f"FAILED: diagnose printed nothing\n{done.stderr[-1500:]}")
        return json.loads(done.stdout)
    finally:
        app.stop()


def main(names):
    unknown = [n for n in names if n not in demo.STORIES]
    if unknown:
        sys.exit(f"No such story: {', '.join(unknown)}. Stories: {', '.join(demo.STORIES)}")
    # Free ports for the stand-ins, the same for recording and replay (the port is part of every recorded request).
    os.environ.setdefault("UNIVERSITY_API_PORT", str(free_port()))
    os.environ.setdefault("LLM_STUB_PORT", str(free_port()))
    work = Path(tempfile.mkdtemp(prefix="sherlock-e2e-"))
    project = work / "project"
    rows, failures = [], 0
    try:
        run([sys.executable, str(HERE / "demo.py"), "init", str(project)], HERE)
        tool = [sys.executable, str(project / "demo.py")]
        session, baseline = test_run(project)
        bad = [i for i, (outcome, _) in baseline.items() if outcome != "pass"]
        if bad:
            sys.exit(f"FAILED: the untouched project fails its own tests: {', '.join(bad)}")
        run([*SHERLOCK, "accept", "--session", session], project)
        print(f"baseline: {len(baseline)} tests pass, answers accepted")
        for name in names or demo.STORIES:
            story = demo.STORIES[name]
            run([*tool, "reset"], project)
            run([*tool, "break", name], project)
            _, after = test_run(project)
            outcome, thread = after[story["test"]]
            if outcome != "fail":
                rows.append((name, "FAIL", f"{story['test']} should fail after the edit, but it is {outcome}"))
                failures += 1
                print(*rows[-1], flush=True)
                continue
            result = diagnose(project, thread, baseline[story["test"]][1])
            found = sorted(sorted(s) for s in result["minimal_sets"])
            wanted = sorted(sorted(s) for s in story["expect"]["culprits"])
            ok = result["status"] == story["expect"]["status"] and all(w in found for w in wanted) and (wanted or not found)
            failures += not ok
            extra = [f for f in found if f not in wanted]
            broken = sum(o != "pass" for o, _ in after.values())
            rows.append((name, "ok" if ok else "FAIL", f"{broken} of {len(after)} tests fail; {story['test']}: {result['status']} {found}"
                         + ("" if ok else f"  (expected {story['expect']['status']} {wanted})")
                         + (f"  [also reported, not expected: {extra}]" if ok and extra else "")))
            print(*rows[-1], flush=True)
        run([*tool, "reset"], project)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print(f"\n{len(rows) - failures} of {len(rows)} stories name the expected agent(s).")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
