#!/usr/bin/env python3
"""Presenter helper for the exam grader demo. Standard library only; works on Windows, macOS and Linux.

    python demo.py init <dir>       copy this example to <dir> as a git project with a believable history
    python demo.py stories          list the stories in plain words
    python demo.py break <story>    make one REAL edit, commit it like an engineer would, say what changed
    python demo.py reset            go back to the last good commit (your accepted answers are kept)

`break` and `reset` only work inside a project made by `init`, never inside the Sherlock repository itself.
"""

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKIP = {".git", ".venv", ".sherlock", ".langgraph_api", "__pycache__", ".pytest_cache", "e2e.py"}
WHO = ("Exam Grader Team", "grader-team@example.edu")

# The project's past: (days ago, message, files). The last commit takes every file not listed before it.
HISTORY = [
    (24, "Start the exam grader project\n\nLangGraph project skeleton and the shared setting names.",
     ["pyproject.toml", "langgraph.json", ".gitignore", "exam_grader/__init__.py"]),
    (17, "Add local stand-ins for the course services and the grading model\n\nSo the grader runs on a laptop with no accounts or keys.",
     ["exam_grader/stubs.py", "exam_grader/tools.py", "exam_grader/llm.py"]),
    (11, "Add the eleven grading agents and wire them into a graph\n\nReaders, test runner, grader, penalties, aggregator, feedback.",
     ["exam_grader/graph.py"]),
    (8, "Move every agent setting into config.yaml\n\nOne readable file instead of values scattered through the code.", ["config.yaml"]),
    (4, "Add eight student submissions and the report-quality rules\n\nThe rules check the shape of every report.",
     ["tests/inputs.jsonl", "sherlock.yaml"]),
    (2, "Add the README and the presenter script", None),
]

CFG, GRAPH, STUBS = "config.yaml", "exam_grader/graph.py", "exam_grader/stubs.py"

STORIES = {
    "strict-grader": dict(
        happens="Someone set the written-answer grader to 'strict', which demands a concrete example for every point.",
        test="eli-no-examples",
        expect={"status": "found", "culprits": [["answer_grader"]]},
        says="one agent: answer_grader",
        commits=[dict(
            message="config: grade written answers strictly\n\nThe course lead wants a concrete example for every point.",
            edits=[(CFG, "answer_grader_strictness: fair", "answer_grader_strictness: strict")])],
        said="config.yaml now tells the answer grader to be strict."),
    "weights-and-late": dict(
        happens="Two settings changed in one commit: last year's question weights and a harsher late-penalty policy.",
        test="bilal-three-days-late",
        expect={"status": "found", "culprits": [["late_penalty", "rubric_reader"]]},
        says="two agents together: late_penalty and rubric_reader (fixing only one leaves the total wrong)",
        commits=[dict(
            message="config: use the 2025.1 question weights and a 10% a day late penalty\n\nAligning with the paper rules.",
            edits=[(CFG, 'rubric_reader_weights_version: "2026.2"', 'rubric_reader_weights_version: "2025.1"'),
                   (CFG, "late_penalty_policy: 5pct_per_day_cap_25", "late_penalty_policy: 10pct_per_day_no_cap")])],
        said="config.yaml now asks for the 2025.1 weights and the 10%-a-day late policy."),
    "rubric-weights-changed": dict(
        happens="Nothing in our code changed, but the course's rubric service started returning different question weights.",
        test="alice-strong-on-time",
        expect={"status": "found", "culprits": [["rubric_reader"]]},
        says="one agent: rubric_reader (the outside service changed, not our code)",
        commits=[dict(
            message="simulate: rubric service now returns equal weights for 2026.2\n\nEdits the stand-in's data only; the grader's code is untouched.",
            edits=[(STUBS,
                    '    "2026.2": {"Q1": 20, "Q2": 25, "Q3": 30, "Q4": 25},\n',
                    '    "2026.2": {"Q1": 25, "Q2": 25, "Q3": 25, "Q4": 25},\n')])],
        said="The stand-in rubric service now returns equal weights for 2026.2; no grader code changed."),
    "late-cap-removed": dict(
        happens="A code change removed the 25% limit on the late penalty, so a student ten days late loses half the marks.",
        test="gus-ten-days-late-blank-answers",
        expect={"status": "found", "culprits": [["late_penalty"]]},
        says="one agent: late_penalty (a code change, found by putting back its old answer)",
        commits=[dict(
            message="late_penalty: drop the 25% cap\n\nThe regulations no longer name a maximum.",
            edits=[(GRAPH,
                    'pct = min(5 * days, 25) if',
                    'pct = 5 * days if')])],
        said="The late_penalty agent no longer limits the penalty to 25%."),
    "slow-sandbox": dict(
        happens="Two settings changed on the same day: the sandbox timeout dropped to 1 second and partial credit was switched off. Only the timeout does harm.",
        test="carol-slow-fibonacci",
        expect={"status": "found", "culprits": [["code_runner"]]},
        says="one agent: code_runner (the other changed setting is harmless on its own)",
        commits=[
            dict(message="config: shorten the sandbox timeout to 1 second\n\nThe sandbox queue was backing up.",
                 edits=[(CFG, "code_runner_timeout_s: 5", "code_runner_timeout_s: 1")]),
            dict(message="config: score code questions all-or-nothing",
                 edits=[(CFG, "test_scorer_partial_credit: proportional", "test_scorer_partial_credit: all_or_nothing")])],
        said="config.yaml now has a 1-second sandbox timeout and all-or-nothing code scoring."),
    "feedback-and-plagiarism": dict(
        happens="Two settings changed: the plagiarism threshold was lowered and the feedback was made terse. Both change what the feedback model is asked.",
        test="dana-honest-answers",
        expect={"status": "abstain", "culprits": []},
        says="cannot say: fixing one alone needs a model answer nobody recorded",
        commits=[
            dict(message="config: lower the plagiarism threshold to 0.3\n\nCatch more copying.",
                 edits=[(CFG, "plagiarism_checker_threshold: 0.8", "plagiarism_checker_threshold: 0.3")]),
            dict(message="config: make feedback terse",
                 edits=[(CFG, "feedback_writer_style: detailed", "feedback_writer_style: terse")])],
        said="config.yaml now has a 0.3 plagiarism threshold and terse feedback."),
}


def git(*args, env=None, cwd=None):
    out = subprocess.run(["git", *args], cwd=cwd or HERE, env=env, text=True, capture_output=True)
    if out.returncode:
        sys.exit(f"git {' '.join(args)} failed:\n{out.stderr.strip()}")
    return out.stdout


def init(dest: Path) -> None:
    if dest.exists() and any(dest.iterdir()):
        sys.exit(f"{dest} is not empty. Pick a new folder.")
    shutil.copytree(HERE, dest, dirs_exist_ok=True,
                    ignore=lambda _d, names: [n for n in names if n in SKIP or n.endswith(".egg-info")])
    git("init", "-q", "-b", "main", cwd=dest)
    git("config", "user.name", WHO[0], cwd=dest)
    git("config", "user.email", WHO[1], cwd=dest)
    git("config", "core.autocrlf", "false", cwd=dest)
    git("config", "core.safecrlf", "false", cwd=dest)
    listed = {f for _, _, files in HISTORY if files for f in files}
    for days, message, files in HISTORY:
        files = files or sorted(str(p.relative_to(dest).as_posix()) for p in dest.rglob("*")
                                if p.is_file() and ".git" not in p.relative_to(dest).parts and p.relative_to(dest).as_posix() not in listed)
        when = time.strftime("%Y-%m-%dT10:30:00", time.localtime(time.time() - days * 86400))
        env = {**os.environ, "GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}
        git("add", "--", *files, cwd=dest)
        git("commit", "-q", "-m", message, env=env, cwd=dest)
    git("tag", "known-good", cwd=dest)
    print(f"Created {dest} with {len(HISTORY)} commits. Next: cd {dest}")


def project() -> None:
    if not (HERE / ".git").exists():
        sys.exit("This is not a demo project yet. Run `python demo.py init <folder>`, then use demo.py inside that folder.")


def read(path: Path):
    raw = path.read_bytes().decode("utf-8")
    return raw.replace("\r\n", "\n"), "\r\n" in raw


def write(path: Path, text: str, crlf: bool) -> None:
    path.write_bytes((text.replace("\n", "\r\n") if crlf else text).encode("utf-8"))


def break_it(name: str) -> None:
    project()
    if name not in STORIES:
        sys.exit(f"No story called {name!r}. Run `python demo.py stories`.")
    story = STORIES[name]
    for commit in story["commits"]:
        for rel, old, new in commit["edits"]:
            path = HERE / rel
            text, crlf = read(path)
            if text.count(old) != 1:
                sys.exit(f"Cannot apply this edit to {rel}: the line it changes is not there. Run `python demo.py reset` first.")
            write(path, text.replace(old, new), crlf)
        git("commit", "-q", "-m", commit["message"], "--", *sorted({rel for rel, _, _ in commit["edits"]}))
    print(story["said"])


def reset() -> None:
    project()
    answers = HERE / "tests" / "inputs.jsonl"  # the answers you accepted are not code: keep them
    keep = answers.read_bytes() if answers.exists() else None
    git("reset", "-q", "--hard", "known-good")
    if keep is not None:
        answers.write_bytes(keep)
    print("Back to the last good commit.")


def stories() -> None:
    for name, s in STORIES.items():
        print(f"{name}\n    {s['happens']}\n    Open the failed test: {s['test']}\n    Sherlock should say: {s['says']}\n")


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) == 2 and args[0] == "init":
        init(Path(args[1]).resolve())
    elif len(args) == 1 and args[0] == "stories":
        stories()
    elif len(args) == 2 and args[0] == "break":
        break_it(args[1])
    elif args == ["reset"]:
        reset()
    else:
        print(__doc__)
        sys.exit(2)
