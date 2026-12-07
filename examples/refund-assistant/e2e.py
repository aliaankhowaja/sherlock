"""Run every story end to end in a temporary folder and check what Sherlock says. Standard library only; the same on Windows,
macOS and Linux. For CI and for rehearsing before a demo.

    python e2e.py                  all five stories
    python e2e.py settings new-policy  only these

Needs `sherlock-rec` and `langgraph` (pip install sherlock, then pip install -e . here) on the same Python. It copies the example
with `demo.py init`, records the ten tests, accepts them, then for each story: break, test again, diagnose, undo. The folder is deleted at
the end (set KEEP=1 to keep it).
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
LAUNCHER = "from langgraph_cli.cli import cli; cli()"
CHANGE = "refund_calculator"


class Unproven(frozenset):
    """These agents together fix the run, but Sherlock could not test each alone, so it does not call the set minimal."""

ALL_TESTS = {"ayesha-broken-blender", "bilal-shoes-dont-fit", "hina-headphones-died", "omar-jacket-changed-mind",
             "sana-laptop-too-late", "usman-speaker-risky", "zainab-opened-perfume", "hamza-wrong-airfryer",
             "maryam-tablet-too-late", "daniyal-bicycle-parts"}

# story -> (operator to use when this Sherlock has no `auto`, tests it breaks,
#            test -> the agents Sherlock must name (a set), name without proof (Unproven) or None for "cannot say")
EXPECT = {
    "settings": ("context", {"bilal-shoes-dont-fit", "omar-jacket-changed-mind", "usman-speaker-risky"},
                 {"bilal-shoes-dont-fit": {CHANGE}, "omar-jacket-changed-mind": {CHANGE}, "usman-speaker-risky": {CHANGE}}),
    "code": ("output", {"bilal-shoes-dont-fit", "hina-headphones-died", "omar-jacket-changed-mind", "hamza-wrong-airfryer"},
             {"bilal-shoes-dont-fit": {CHANGE}, "hina-headphones-died": Unproven({"policy_checker", CHANGE}),
              "omar-jacket-changed-mind": Unproven({"policy_checker", CHANGE}),
              "hamza-wrong-airfryer": Unproven({"policy_checker", CHANGE})}),
    "outside": ("output", ALL_TESTS, {t: {"order_lookup"} for t in ("ayesha-broken-blender", "sana-laptop-too-late",
                                                                    "daniyal-bicycle-parts")}),
    "new-policy": ("context", {"hina-headphones-died", "omar-jacket-changed-mind", "hamza-wrong-airfryer"},
               {"hina-headphones-died": {"fraud_check"}, "omar-jacket-changed-mind": {"policy_checker", "fraud_check"}}),
    "cant-tell": ("context", ALL_TESTS, {"ayesha-broken-blender": None, "omar-jacket-changed-mind": None}),
}


def tool(name: str) -> str:
    return shutil.which(name, path=str(Path(sys.executable).parent) + os.pathsep + os.environ.get("PATH", "")) or sys.exit(
        f"{name} not found: install Sherlock into this Python first (see README.md)")


def run(args, cwd, ok=(0,), **kw) -> subprocess.CompletedProcess:
    done = subprocess.run(args, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)
    if done.returncode not in ok:
        sys.exit(f"FAILED ({done.returncode}): {' '.join(map(str, args))}\n{done.stdout[-1500:]}\n{done.stderr[-1500:]}")
    return done


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class ReplayApp:
    """The app under `sherlock-rec run --replay`: it can only answer from the recording, so a diagnosis cannot reach any service."""

    def __init__(self, project: Path):
        self.port = free_port()
        self.url = f"http://127.0.0.1:{self.port}"
        cmd = [tool("sherlock-rec"), "run", "--replay", "--cassette", str(project / ".sherlock" / "cassette.db"), "--",
               sys.executable, "-c", LAUNCHER, "dev", "--no-browser", "--no-reload", "--host", "127.0.0.1", "--port", str(self.port)]
        self.log = (project / ".sherlock" / "replay.log").open("w")
        flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
        self.proc = subprocess.Popen(cmd, cwd=project, stdout=self.log, stderr=subprocess.STDOUT, creationflags=flags,
                                     env={**os.environ, "LANGGRAPH_CLI_NO_ANALYTICS": "1"})
        for _ in range(120):
            try:
                urllib.request.urlopen(self.url + "/ok", timeout=1)
                return
            except OSError:
                if self.proc.poll() is not None:
                    sys.exit(f"the replay app exited while starting; see {self.log.name}")
                time.sleep(1)
        self.stop()
        sys.exit("the replay app did not start in 120 s")

    def stop(self):
        if self.proc.poll() is None:
            self.proc.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGINT)
            try:
                self.proc.wait(30)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.log.close()


def test_session(project: Path) -> dict:
    """Run the ten tests (recorded). Returns {test id: row} with the outcome and the run's thread id."""
    done = run([tool("sherlock-rec"), "test", "--inputs", "tests/inputs.jsonl", "--project", "."], project, ok=(0, 100))
    summary = json.loads(done.stdout)
    return {"session": summary["session"], **{r["id"]: r for r in summary["results"]}}


def diagnose(project: Path, app: ReplayApp, failed: str, good: str, operator: str | None) -> dict:
    cmd = [tool("sherlock-rec"), "diagnose", "--thread-id", failed, "--good-run", good, "--url", app.url,
           "--cassette", ".sherlock/cassette.db", "-c", "sherlock.yaml", "--node-map", "checks/node-map.yaml",
           "--out", ".sherlock"]
    done = run([*cmd, *(["--operator", operator] if operator else [])], project, ok=(0, 75))
    return json.loads(done.stdout)


def named(result: dict) -> set | None:
    """The agents of the one minimal set found, the one set it names without proof, or None when Sherlock cannot say."""
    if result["status"] == "found" and len(result["minimal_sets"]) == 1:
        return set(result["minimal_sets"][0])
    if result["status"] == "abstain" and not result["minimal_sets"] and len(result["unverified_sets"]) == 1:
        return Unproven(result["unverified_sets"][0])
    return None


def main(stories: list[str]) -> None:
    unknown = [s for s in stories if s not in EXPECT]
    if unknown:
        sys.exit(f"unknown story {unknown}; choose from {', '.join(EXPECT)}")
    auto = "auto" in run([tool("sherlock-rec"), "diagnose", "--help"], HERE).stdout
    work = Path(tempfile.mkdtemp(prefix="refund-e2e-"))
    project = work / "refund-assistant"
    failures = []
    try:
        run([sys.executable, str(HERE / "demo.py"), "init", str(project)], HERE)
        demo = [sys.executable, "demo.py"]
        print("recording the ten tests with every setting right ...")
        good = test_session(project)
        bad_ones = [t for t in ALL_TESTS if good[t]["outcome"] != "pass"]
        if bad_ones:
            sys.exit(f"these should pass with good settings but did not: {sorted(bad_ones)}")
        run([tool("sherlock-rec"), "accept", "--session", good["session"], "--inputs", "tests/inputs.jsonl", "--project", "."], project)
        run(["git", "-c", "user.name=Store Dev", "-c", "user.email=dev@store.example", "commit", "-qam",
             "Accept the ten answers as expected"], project)
        for story in stories:
            fallback_operator, breaks, expected = EXPECT[story]
            print(f"\n== {story}: {run([*demo, 'break', story], project).stdout.splitlines()[0]}")
            after = test_session(project)
            failed = {t for t in ALL_TESTS if after[t]["outcome"] != "pass"}
            ok = failed == breaks
            print(f"   breaks {len(failed)} of 10 tests {'as expected' if ok else 'BUT EXPECTED ' + str(sorted(breaks)) + ' got ' + str(sorted(failed))}")
            if not ok:
                failures.append(f"{story}: broke {sorted(failed)}")
            app = ReplayApp(project)
            try:
                for test, want in expected.items():
                    result = diagnose(project, app, after[test]["thread_id"], good[test]["thread_id"], None if auto else fallback_operator)
                    got = named(result)
                    ok = got == want and isinstance(got, Unproven) == isinstance(want, Unproven)
                    said = "cannot say" if got is None else " and ".join(sorted(got)) + (" (not proven minimal)" if isinstance(got, Unproven) else "")
                    print(f"   {test}: {said}" + ("" if ok else f"   <-- expected {'cannot say' if want is None else sorted(want)} ({result['reason']})"))
                    if not ok:
                        failures.append(f"{story}/{test}: got {said}")
            finally:
                app.stop()
            run([*demo, "reset"], project)
    finally:
        if os.environ.get("KEEP"):
            print(f"kept {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)
    if failures:
        sys.exit("\nFAILED:\n  " + "\n  ".join(failures))
    print("\nevery story gives the diagnosis it should")


if __name__ == "__main__":
    main(sys.argv[1:] or list(EXPECT))
