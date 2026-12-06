"""Run one student's request through the advisor served by `langgraph dev`, and score the plan."""

import json
import os
import time
from pathlib import Path

import httpx
from sherlock.checks import evaluate, load_checks

ROOT = Path(__file__).resolve().parent.parent
APP_URL = os.environ.get("ADVISOR_APP_URL", "http://127.0.0.1:3201")
BUG = os.environ.get("ADVISOR_BUG", "good")  # a file in bugs/: its settings go on top of the known-good ones
CHECKS = load_checks(ROOT / "checks" / "sherlock.yaml")


def settings() -> dict:
    good = json.loads((ROOT / "bugs" / "good.json").read_text())
    return {**good, **(json.loads((ROOT / "bugs" / f"{BUG}.json").read_text()) if BUG != "good" else {})}


def advise(student_id: str, request: str) -> tuple[str, str]:
    """Returns (plan text, thread id). The thread id is how Sherlock names this run later."""
    with httpx.Client(base_url=APP_URL, timeout=120) as app:
        thread = app.post("/threads", json={}).json()["thread_id"]
        reply = app.post(f"/threads/{thread}/runs/wait", json={
            "assistant_id": "course_advisor", "input": {"student_id": student_id, "request": request},
            "context": settings(), "durability": "sync"})
        reply.raise_for_status()
        return reply.json()["final_output"], thread


def score(output: str):
    return evaluate(CHECKS.assertions, output, CHECKS.base_dir)


def log_run(case: str, thread: str, passed: bool) -> None:
    """One line per run in .sherlock/runs.jsonl: Sherlock is given the thread of a passing run of the same case."""
    path = ROOT / ".sherlock" / "runs.jsonl"
    path.parent.mkdir(exist_ok=True)
    with path.open("a") as out:
        out.write(json.dumps({"bug": BUG, "case": case, "thread_id": thread, "passed": passed, "at": time.time()}) + "\n")
