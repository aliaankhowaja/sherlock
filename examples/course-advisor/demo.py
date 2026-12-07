#!/usr/bin/env python3
"""Presenter helper for the course advisor demo. Standard library only; works on Windows, macOS and Linux.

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
WHO = ("Course Advisor Team", "advisor-team@example.edu")

# The project's past: (days ago, message, files). The last commit takes every file not listed before it.
HISTORY = [
    (21, "Start the course advisor project\n\nLangGraph project skeleton, the shared state and the written university policy.",
     ["pyproject.toml", "langgraph.json", ".gitignore", "course_advisor/__init__.py", "course_advisor/state.py",
      "course_advisor/policy.py"]),
    (14, "Add local stand-ins for the university and the model\n\nSo the advisor runs on a laptop with no accounts or keys.",
     ["course_advisor/stubs.py", "course_advisor/services.py"]),
    (10, "Add the fourteen agents and wire them into a graph\n\nRequest reader to formatter, one after another.",
     ["course_advisor/nodes.py", "course_advisor/graph.py"]),
    (7, "Move every agent setting into config.yaml\n\nOne readable file instead of values scattered through the code.", ["config.yaml"]),
    (4, "Add ten student test cases and the plan-quality rules\n\nThe rules read the AUDIT line the formatter writes.",
     ["tests/inputs.jsonl", "sherlock.yaml"]),
    (2, "Add the README and the presenter script", None),
]

CFG, NODES, STUBS = "config.yaml", "course_advisor/nodes.py", "course_advisor/stubs.py"

STORIES = {
    "fees-v2-4": dict(
        happens="The university moved its fees service to API v2.4, which quotes one credit hour instead of a whole course.",
        test="ayesha-ai-databases-se",
        expect={"status": "found", "culprits": [["fee_calculator"]]},
        says="one agent: fee_calculator",
        commits=[dict(
            message="config: move the fees service to API v2.4\n\nThe university is retiring v2.3 at the end of term.",
            edits=[(CFG, "fee_calculator_api_version: v2.3", "fee_calculator_api_version: v2.4")])],
        said="config.yaml now asks the fees service for API v2.4 instead of v2.3."),
    "limits-joint": dict(
        happens="Two settings were changed together, to the 2019 credit-limit table and to stop trimming plans. Each looks harmless alone.",
        test="omar-five-courses",
        expect={"status": "found", "culprits": [["credit_limit", "plan_assembler"]]},
        says="two agents together: credit_limit and plan_assembler (neither alone explains it)",
        commits=[dict(
            message="config: go back to the 2019 credit table and keep every course in the plan\n\n"
                    "Probation students asked to register for more; the advisor should not drop their courses.",
            edits=[(CFG, 'credit_limit_table: "2025"', 'credit_limit_table: "2019"'),
                   (CFG, "plan_assembler_overload: trim", "plan_assembler_overload: allow")])],
        said="config.yaml now uses the 2019 credit-limit table and no longer trims plans to the limit."),
    "scholarship-cutoff": dict(
        happens="A code change made the scholarship start at GPA 3.0 instead of the Dean's-list rule, so students on good standing got one.",
        test="hina-se-web-no-friday",
        expect={"status": "found", "culprits": [["scholarship"]]},
        says="one agent: scholarship (a code change, found by putting back its old answer)",
        commits=[dict(
            message="scholarship: start the discount at GPA 3.0\n\nSenate minutes, item 4.",
            edits=[(NODES,
                    '    minimum = policy.SCHOLARSHIP_MIN_GPA[runtime.context.scholarship_rule]\n',
                    '    minimum = 3.0  # Senate: the discount now starts at GPA 3.0\n')])],
        said="The scholarship agent now gives the discount from GPA 3.0, not only to the Dean's list."),
    "timetable-cancelled": dict(
        happens="Nothing in our code changed, but the university's timetable service started listing a cancelled databases section.",
        test="ayesha-ai-databases-se",
        expect={"status": "found", "culprits": [["timetable"]]},
        says="one agent: timetable (the outside service changed, not our code)",
        commits=[dict(
            message="simulate: timetable service now lists a cancelled databases section (B)\n\n"
                    "Edits the stand-in's data only; the advisor's code is untouched.",
            edits=[(STUBS,
                    '    "CS310": [section("A", TT, "11:30", "13:00")],\n',
                    '    "CS310": [section("B", MW, "11:00", "12:30"), section("A", TT, "11:30", "13:00")],\n')])],
        said="The stand-in timetable service now lists a cancelled databases section first; no advisor code changed."),
    "friday-either": dict(
        happens="Two harmless-looking settings changed on different days. Together they put a student with 'no Friday classes' in a Friday class.",
        test="hamza-networks-no-friday",
        expect={"status": "found", "culprits": [["section_picker"], ["timetable"]]},
        says="either agent: section_picker or timetable (undoing either one is enough)",
        commits=[
            dict(message="config: read the June timetable snapshot while August is being corrected",
                 edits=[(CFG, 'timetable_snapshot: "2025-08"', 'timetable_snapshot: "2025-06"')]),
            dict(message="config: pick the first section offered (simpler and faster)",
                 edits=[(CFG, "section_picker_rule: avoid_days", "section_picker_rule: first")])],
        said="config.yaml now reads the June timetable and picks the first section offered."),
    "upstream-moved": dict(
        happens="A release reworded the advisor's prompt and moved to transcript API v2.2 (transfer credits moved elsewhere).",
        test="sana-ai-databases",
        expect={"status": "abstain", "culprits": []},
        says="cannot say: fixing the transcript alone needs a model answer nobody recorded",
        commits=[
            dict(message="advisor: clearer prompt wording",
                 edits=[(NODES,
                         '        "Pick the catalog courses that match the wanted topics, best match first, skipping completed courses. "\n'
                         '        "Reply with JSON: courses.",\n',
                         '        "From the catalog, choose the courses that best match the wanted topics, most relevant first. "\n'
                         '        "Leave out anything the student has already completed. Reply with JSON: courses.",\n')]),
            dict(message="config: move transcripts to API v2.2\n\nv2.1 is deprecated.",
                 edits=[(CFG, "student_records_api_version: v2.1", "student_records_api_version: v2.2")])],
        said="The advisor's prompt is reworded and the transcript service is now API v2.2."),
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
