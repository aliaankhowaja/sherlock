#!/usr/bin/env python3
"""Demo smoke test for an installed Sherlock (standard library only; `sherlock` and `sherlock-rec` on PATH).

If an example ships `examples/*/e2e.py`, the first one runs and its exit code is ours. Otherwise this drives the
course-advisor example through `sherlock` commands: doctor, init, check (a good and a bad advisor answer) and the web
app. It starts no model and no LangGraph server, so it runs the same on Windows, macOS and Linux.
"""

import json
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GOOD = "AUDIT over_limit=no; fee_per_credit=18000; clashes=0; avoided_day_hits=0; scholarship_ok=yes; blocked=0; unscheduled=0;"
BAD = GOOD.replace("fee_per_credit=18000", "fee_per_credit=1500")  # the course-advisor `fee` bug


def sherlock(*args, cwd, ok=(0,)):
    done = subprocess.run(["sherlock", *args], cwd=cwd, text=True, capture_output=True)
    print(f"$ sherlock {' '.join(args)}  -> exit {done.returncode}\n{done.stdout}{done.stderr}", flush=True)
    assert done.returncode in ok, f"`sherlock {' '.join(args)}` exited {done.returncode}, expected one of {ok}"
    return done


def main():
    e2e = sorted((ROOT / "examples").glob("*/e2e.py"))
    if e2e:
        print(f"running {e2e[0].relative_to(ROOT)}", flush=True)
        sys.exit(subprocess.run([sys.executable, str(e2e[0])], cwd=e2e[0].parent).returncode)

    with tempfile.TemporaryDirectory() as tmp:
        app = Path(tmp) / "course-advisor"
        shutil.copytree(ROOT / "examples" / "course-advisor", app,
                        ignore=shutil.ignore_patterns(".venv", ".sherlock", ".langgraph_api", "__pycache__", "*.egg-info"))

        assert "ok    langgraph.json" in sherlock("doctor", cwd=app).stdout, "doctor did not find langgraph.json"
        sherlock("init", cwd=app)
        (app / "good.txt").write_text(GOOD, encoding="utf-8")
        (app / "bad.txt").write_text(BAD, encoding="utf-8")
        sherlock("check", "--output-file", "good.txt", cwd=app, ok=(0,))
        bad = sherlock("check", "--output-file", "bad.txt", cwd=app, ok=(100,))
        assert "does not contain 'fee_per_credit=18000;'" in bad.stdout, "the check should name the broken fee rule"

        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        server = subprocess.Popen(["sherlock", "ui", "--no-open", "--port", str(port)], cwd=app)
        try:
            for _ in range(60):
                try:
                    info = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/api/info", timeout=2))
                    break
                except OSError:
                    assert server.poll() is None, "sherlock ui exited early"
                    time.sleep(0.5)
            else:
                sys.exit("sherlock ui did not answer in 30 s")
            page = urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5).read().decode()
            assert "<div id=" in page, "the web app page is not served"
            print(f"web app answers on port {port}: /api/info {sorted(info)[:4]}, page {len(page)} bytes", flush=True)
        finally:
            server.terminate()
            server.wait(timeout=15)
    print("smoke passed")


if __name__ == "__main__":
    main()
