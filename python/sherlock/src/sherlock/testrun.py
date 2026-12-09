"""`sherlock-rec test`: run a project's tests/inputs file against its app, recorded, and score each answer.

The app is `langgraph dev` under the recorder (append mode, a new session, a free port). Each input becomes a new
thread tagged `{"sherlock_test": id}` so a later diagnosis can pair a failed run with the passing run of the same
test. The summary is also saved to `<project>/.sherlock/tests/<session>.json`, which `accept` reads.
"""

import importlib.util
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
import uuid
from pathlib import Path

import yaml

from sherlock.checks import DEFAULT_OUTPUT_KEY, CheckError, discover, evaluate, load_checks
from sherlock.g3 import Client, G3Error
from sherlock.inputs import accept, load_cases, resolve_graphs
from sherlock.intake import write_intake

LAUNCHER = "from langgraph_cli.cli import cli; cli()"


class RunnerError(Exception):
    """The server or the recording could not be set up (exit 1)."""


def results_dir(project: Path) -> Path:
    return project / ".sherlock" / "tests"


def _langgraph_cmd(port: int) -> list[str]:
    if importlib.util.find_spec("langgraph_cli"):
        base = [sys.executable, "-c", LAUNCHER]
    elif shutil.which("langgraph"):
        base = [shutil.which("langgraph")]
    else:
        raise RunnerError("langgraph-cli is not installed here: pip install 'langgraph-cli[inmem]'")
    return [*base, "dev", "--no-browser", "--no-reload", "--host", "127.0.0.1", "--port", str(port)]


CLAIMS = Path(tempfile.gettempdir()) / "sherlock-ports"
CLAIM_HOURS = 1  # a run that died without releasing its port blocks only that port, for this long


def _free_port() -> int:
    """A free port that no other Sherlock run is about to take.

    Binding to port 0 and closing leaves a gap before the app binds, and two overlapping runs can land in the same
    one (the second then talks to the first's server). A claim file, created exclusively, closes the gap."""
    CLAIMS.mkdir(exist_ok=True)
    for _ in range(100):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        claim = CLAIMS / str(port)
        if claim.exists() and time.time() - claim.stat().st_mtime < CLAIM_HOURS * 3600:
            continue
        claim.unlink(missing_ok=True)
        try:
            os.close(os.open(claim, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
        except FileExistsError:  # another run claimed it a moment ago
            continue
        return port
    raise RunnerError("no free port to start the app on")


def _release_port(url: str) -> None:
    (CLAIMS / url.rsplit(":", 1)[1]).unlink(missing_ok=True)


def _start(project: Path, session: str, log: Path):
    port = _free_port()
    cmd = [sys.executable, "-m", "sherlock", "run", "--append", "--session", session,
           "--cassette", str(project / ".sherlock" / "cassette.db"), "--", *_langgraph_cmd(port)]
    log.parent.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "LANGGRAPH_CLI_NO_ANALYTICS": "1"}
    flags = subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    with log.open("w") as out:
        proc = subprocess.Popen(cmd, cwd=project, env=env, stdout=out, stderr=subprocess.STDOUT, creationflags=flags)
    url = f"http://127.0.0.1:{port}"
    for _ in range(120):
        try:
            urllib.request.urlopen(url + "/ok", timeout=1)
            return proc, url
        except OSError:
            if proc.poll() is not None:
                _release_port(url)
                raise RunnerError(f"the app exited while starting (exit {proc.returncode}); see {log}")
            time.sleep(1)
    _stop(proc)
    _release_port(url)
    raise RunnerError(f"the app did not answer on {url} within 120 s; see {log}")


def _wait_saved(project: Path, threads: list[str], seconds: float = 60) -> bool:
    """Wait until the dev server has saved every thread to `.langgraph_api`. It saves a while after a run ends, and on
    Windows Ctrl-Break ends it with no final save, so a replay server started next would answer "Thread ... not found".
    True once saved, or when the app keeps no such store; False after `seconds`."""
    folder = project / ".langgraph_api"
    if not threads or not folder.is_dir():
        return True
    store, end = folder / ".langgraph_ops.pckl", time.monotonic() + seconds
    while True:
        try:
            if all(t.encode() in store.read_bytes() for t in threads):
                return True
        except OSError:
            pass  # not written yet
        if time.monotonic() >= end:
            return False
        time.sleep(0.5)


def _stop(proc) -> None:
    """Ctrl-C, so the app flushes its runs to disk; kill after 30 s."""
    if proc.poll() is None:
        proc.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGINT)
        try:
            proc.wait(30)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def load_settings(project: Path, checks) -> dict:
    """The run settings of `context_file:` (a YAML or JSON mapping, relative to the project); {} when there is none."""
    if not (checks and checks.context_file):
        return {}
    path = project / checks.context_file  # an absolute name stays itself
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))  # JSON is YAML
    except (OSError, yaml.YAMLError) as exc:
        raise RunnerError(f"cannot read the settings file {path}: {exc}") from exc
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise RunnerError(f"{path}: the settings file must be a mapping of setting names to values")
    return data


def _run_case(client: Client, case, on_node=None, settings: dict | None = None) -> tuple[str, dict]:
    """(thread id, the finished thread). Raises G3Error when the run itself fails.

    Streams `updates` so each finished agent is reported to `on_node(thread_id, node)`. When the stream cannot be
    used, the run is made with `runs/wait` instead (no node events); after a stream that broke midway that is a
    fresh thread, so the same input is never run twice on one thread.
    """
    meta = {"metadata": {"sherlock_test": case.id}}
    tid = client.request("POST", "/threads", meta)["thread_id"]
    body = {"assistant_id": case.graph, "input": case.input, "durability": "sync"}
    context = {**(settings or {}), **(case.context or {})}
    if context:  # recorded with the run, so a diagnosis can tell what each run's settings were
        body["context"] = context
    started = False
    try:
        for event, data in client.stream(f"/threads/{tid}/runs/stream", {**body, "stream_mode": ["updates"]}):
            started = True
            if event == "error":
                raise G3Error(f"the graph raised: {json.loads(data)}")
            if event == "updates" and on_node:
                for node in json.loads(data):
                    if not node.startswith("__"):  # `__interrupt__` and the like are not agents
                        on_node(tid, node)
    except (OSError, ValueError):  # streaming not available or cut short
        if started:
            tid = client.request("POST", "/threads", meta)["thread_id"]
        reply = client.request("POST", f"/threads/{tid}/runs/wait", body)
        if isinstance(reply, dict) and "__error__" in reply:
            raise G3Error(f"the graph raised: {reply['__error__']}") from None
    return tid, client.request("GET", f"/threads/{tid}")


def run_tests(project: Path, inputs: Path, graph: str | None = None, config: str | None = None,
              progress=None) -> tuple[dict, int]:
    """Returns (summary, exit code). Raises InputsError (bad file) or RunnerError (no server)."""
    cases = resolve_graphs(load_cases(inputs), project, graph)
    found = Path(config) if config else discover(project)
    try:
        checks = load_checks(found) if found else None
    except CheckError as exc:
        raise RunnerError(str(exc)) from exc
    key = checks.output_key if checks else DEFAULT_OUTPUT_KEY
    settings = load_settings(project, checks)  # before the app starts: a bad file fails fast
    session = uuid.uuid4().hex[:12]
    # A marker for `sherlock ui`: while it exists the web app keeps its own replay app down, because two servers in one
    # project folder overwrite each other's saved threads.
    marker = results_dir(project) / f"{session}.running"
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(str(os.getpid()), encoding="utf-8")
    try:
        proc, url = _start(project, session, results_dir(project) / f"{session}.server.log")
    except BaseException:
        marker.unlink(missing_ok=True)
        raise
    client, results = Client(url, timeout=600), []
    try:
        for i, case in enumerate(cases, 1):
            on_node = progress and (lambda tid, node: progress(
                {"event": "node", "index": i, "total": len(cases), "id": case.id, "thread_id": tid, "node": node}))
            row = {"id": case.id, "graph": case.graph, "thread_id": None, "outcome": "error", "output": None}
            try:
                row["thread_id"], thread = _run_case(client, case, on_node, settings)
                if thread.get("status") == "error":
                    raise G3Error("the run ended in error status")
                out = (thread.get("values") or {}).get(key)
                row["output"] = out
                assertions = [{"type": "equals", "value": case.expected}] if case.has_expected \
                    else checks.assertions if checks else None
                if case.has_expected:
                    exp = case.expected
                    write_intake(project / ".sherlock", row["thread_id"],
                                 expected=exp if isinstance(exp, str) else json.dumps(exp, sort_keys=True),
                                 note=f"sherlock test {case.id}")
                if assertions is None:
                    row["outcome"] = "unchecked"
                else:
                    report = evaluate(assertions, out if out is not None else "", checks.base_dir if checks else ".")
                    row["outcome"] = "pass" if report.passed else "fail"
                    if not report.passed:
                        row["failed"] = [r.reason for r in report.results if not r.pass_]
            except (G3Error, CheckError, OSError) as exc:
                row["error"] = str(exc)
            results.append(row)
            if progress:
                progress({"event": "test", "index": i, "total": len(cases), "id": case.id,
                          "thread_id": row["thread_id"], "outcome": row["outcome"]})
        _wait_saved(project, [r["thread_id"] for r in results if r["thread_id"]])
    finally:
        _stop(proc)
        _release_port(url)
        marker.unlink(missing_ok=True)
    counts = {o: sum(r["outcome"] == o for r in results) for o in ("pass", "fail", "error", "unchecked")}
    summary = {"session": session, "output_key": key, "counts": counts, "results": results}
    path = results_dir(project) / f"{session}.json"
    path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary, 100 if counts["fail"] else 1 if counts["error"] else 0


def accept_session(project: Path, session: str, inputs: Path, ids: list[str] | None) -> dict:
    """Write each recorded output of `session` into the inputs file as `expected`. Returns what was done."""
    path = results_dir(project) / f"{session}.json"
    if not path.is_file():
        raise RunnerError(f"no test session {session!r}: {path} does not exist")
    results = {r["id"]: r for r in json.loads(path.read_text(encoding="utf-8"))["results"]}
    in_file = {c.id for c in load_cases(inputs)}
    values, accepted, skipped = {}, [], []
    for cid in ids or list(results):
        r = results.get(cid)
        reason = ("not in this session" if r is None else "the run has no output" if r["output"] is None
                  else "not in the inputs file" if cid not in in_file else None)
        if reason:
            skipped.append({"id": cid, "reason": reason})
        else:
            values[cid] = r["output"]
            accepted.append({"id": cid, "thread_id": r["thread_id"], "expected": r["output"]})
    if values:
        accept(inputs, values)
    return {"session": session, "inputs": str(inputs), "accepted": accepted, "skipped": skipped}
