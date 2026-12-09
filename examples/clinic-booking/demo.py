#!/usr/bin/env python3
"""Presenter's helper for the clinic-booking demo. Python 3 standard library only; Windows, macOS and Linux.

    python demo.py init <folder>    copy this example to <folder> as a git project with a short, believable history
    python demo.py stories          list the five stories and what Sherlock should say about each
    python demo.py break <story>    make one real edit and commit it, like a teammate would (run inside the project)
    python demo.py reset            go back to the good version (the recordings in .sherlock stay)
"""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKIP = {".git", ".venv", "__pycache__", ".pytest_cache", ".langgraph_api", ".sherlock"}
START_TAG = "demo-start"

# The first commits of the project, as a teammate would have made them: (author, message, files).
HISTORY = [
    ("Sara Iqbal", "Start the clinic-booking project",
     [".gitignore", "pyproject.toml", "langgraph.json", "README.md", "DEMO.md"]),
    ("Sara Iqbal", "Add the clinic's settings and its printed rules and timetable",
     ["config.yaml", "node-map.yaml", "clinic_booking/__init__.py", "clinic_booking/state.py", "clinic_booking/policy.py"]),
    ("Imran Sheikh", "Add the eleven agents and wire them into one graph",
     ["clinic_booking/prompts.py", "clinic_booking/services.py", "clinic_booking/nodes.py", "clinic_booking/graph.py"]),
    ("Imran Sheikh", "Add local stand-ins for the timetable service, the insurer service and the chat model",
     ["clinic_booking/stubs.py", "clinic_booking/data/insurers.json"]),
    ("Rabia Anwar", "Add fourteen test patients and the rules a good answer must meet",
     ["tests/inputs.jsonl", "tests/test_baseline.py", "sherlock.yaml"]),
    ("Rabia Anwar", "Add the demo and end-to-end scripts", ["demo.py", "e2e.py"]),
]


TOUCHED: list[str] = []  # the files a story edited, so a commit takes only those


def edit(path: str, old: str, new: str) -> None:
    """Replace `old` with `new` in a file, keeping its line endings. Fails if `old` is not there."""
    file = Path(path)
    text = file.read_bytes().decode("utf-8")
    crlf = "\r\n" in text
    text = text.replace("\r\n", "\n")
    if old not in text:
        sys.exit(f"{path} no longer contains the text this story edits. Run `python demo.py reset` first.")
    text = text.replace(old, new, 1)
    file.write_bytes((text.replace("\n", "\r\n") if crlf else text).encode("utf-8"))
    TOUCHED.append(path)


def settings_story() -> None:
    edit("config.yaml", "coverage_cap_percent: 80", "coverage_cap_percent: 75")


def joint_story() -> None:
    edit("config.yaml", "children_discount_percent: 10", "children_discount_percent: 5")
    edit("config.yaml", "tax_percent: 5", "tax_percent: 7")


def outside_story() -> None:
    """The insurer's service now answers with a fraction (0.6) instead of a percent (60): rewrite its sample data the same way."""
    path = Path("clinic_booking/data/insurers.json")
    data = json.loads(path.read_bytes().decode("utf-8"))
    if data["unit"] != "percent":
        sys.exit("the insurer data is not in percent. Run `python demo.py reset` first.")
    data["unit"] = "fraction"
    data["plans"] = {name: value / 100 for name, value in data["plans"].items()}
    path.write_bytes((json.dumps(data, indent=2) + "\n").encode("utf-8"))
    TOUCHED.append(path.as_posix())


def either_story() -> None:
    edit("config.yaml", "children_discount_percent: 10", "children_discount_percent: 9")
    edit("config.yaml", "tax_percent: 5", "tax_percent: 6")


def cannot_tell_story() -> None:
    edit("clinic_booking/prompts.py", 'HOUSE_STYLE = "Answer in plain English, in full sentences. "',
         'HOUSE_STYLE = "Keep every answer as short as possible. "')


def far_downstream_story() -> None:
    edit("config.yaml", "urgent_after_days: 3", "urgent_after_days: 5")


def one_branch_story() -> None:
    edit("config.yaml", 'skin_days: "tue,thu"', 'skin_days: "wed,thu"')


STORIES = {
    "settings": {
        "run": settings_story, "author": "Rabia Anwar",
        "commit": ("Insurer cover accepted up to 75%, not 80%",
                   "The insurers' new contract pays at most 75% of a fee, so the clinic lowers the most it will count from 80% to 75%."),
        "says": "The most the clinic counts from an insurance plan went from 80 to 75 percent.",
        "sees": "TODO",
        "expect": "Insurance checker, alone.",
    },
    "joint": {
        "run": joint_story, "author": "Rabia Anwar",
        "commit": ("Budget update: children's discount 5%, sales tax 7%",
                   "One budget update changes two things together: the children's discount is halved to 5% and the sales tax goes to 7%."),
        "says": "One commit, two changes: the children's discount goes from 10 to 5 percent and the sales tax from 5 to 7 percent.",
        "sees": "TODO",
        "expect": "Both together: Children's desk and Fee calculator. Putting back only one still leaves Hina's fee wrong.",
    },
    "outside": {
        "run": outside_story, "author": "Sara Iqbal",
        "commit": ("Insurer sample data: cover is now a fraction",
                   "The insurer's service switched from percent (60) to a fraction (0.6); our stand-in answers the same way."),
        "says": "Simulate: the insurer's service started answering with a fraction (0.6) instead of a percent (60). Nothing in our code changed.",
        "sees": "TODO",
        "expect": "Insurance checker. Only the behaviour swap can say it: no setting changed.",
    },
    "either": {
        "run": either_story, "author": "Rabia Anwar",
        "commit": ("Children's discount to 9%, tax to 6%",
                   "Two small tweaks on the same day: the children's discount trimmed by a point and the sales tax up by a point."),
        "says": "Two small settings changed on the same day: the children's discount went from 10 to 9 percent and the sales tax from 5 to 6.",
        "sees": "TODO",
        "expect": "Either one: restoring the Children's desk OR the Fee calculator fixes the run.",
    },
    "cannot-tell": {
        "run": cannot_tell_story, "author": "Imran Sheikh",
        "commit": ("Prompts: ask for the shortest possible answers",
                   "Shorter answers read better on a phone; this is the house style the confirmation writer and the "
                   "intake reader both start from."),
        "says": "Someone edited the house-style prompt that the confirmation writer (and the intake reader) start from.",
        "sees": "TODO",
        "expect": "Cannot say. Restoring the confirmation writer alone asks the model a question nobody recorded; Sherlock names the pair it could fix and says it cannot go further.",
    },
    "far-downstream": {
        "run": far_downstream_story, "author": "Rabia Anwar",
        "commit": ("Urgent only after five days",
                   "Too many patients were marked urgent and took the reserved slots, so a symptom now counts as urgent only after five days instead of three."),
        "says": "The triage rule changed: a symptom counts as urgent after 5 days, not 3. The effect only shows at the very end, as a later slot.",
        "sees": "TODO",
        "expect": "Triage router, the second agent. The wrong slot is only seen by the slot picker and the answer, eight steps later.",
    },
    "one-branch": {
        "run": one_branch_story, "author": "Imran Sheikh",
        "commit": ("Skin clinic moves from Tuesday to Wednesday",
                   "The skin doctors now see patients on Wednesday and Thursday instead of Tuesday and Thursday."),
        "says": "The skin doctors' days changed from Tuesday and Thursday to Wednesday and Thursday.",
        "sees": "TODO",
        "expect": "Skin desk. Only skin patients are affected: children and general patients still pass.",
    },
}


def git(*args: str, author: str = "Sara Iqbal", check: bool = True) -> subprocess.CompletedProcess:
    env = {**os.environ, "GIT_AUTHOR_NAME": author, "GIT_COMMITTER_NAME": author,
           "GIT_AUTHOR_EMAIL": author.lower().replace(" ", ".") + "@clinic-demo.example",
           "GIT_COMMITTER_EMAIL": author.lower().replace(" ", ".") + "@clinic-demo.example"}
    return subprocess.run(["git", *args], env=env, check=check, capture_output=True, text=True)


def init(folder: str) -> None:
    dest = Path(folder).resolve()
    if dest.exists() and any(dest.iterdir()):
        sys.exit(f"{dest} is not empty. Choose a new folder.")
    shutil.copytree(HERE, dest, dirs_exist_ok=True, ignore=lambda _d, names: [n for n in names if n in SKIP])
    os.chdir(dest)
    git("init")
    git("symbolic-ref", "HEAD", "refs/heads/main")
    for author, message, files in HISTORY:
        git("add", "--", *files, author=author)
        git("commit", "-m", message, author=author)
    git("tag", START_TAG)
    print(f"Created {dest} with {len(HISTORY)} commits. Next:\n  cd {dest}\n  python demo.py stories")


def in_project() -> None:
    os.chdir(HERE)
    top = git("rev-parse", "--show-toplevel", check=False).stdout.strip()
    if not top or Path(top).resolve() != HERE:
        sys.exit("Run this inside a project made by `python demo.py init <folder>`, so no real repository is edited.")


def stories() -> None:
    for name, s in STORIES.items():
        print(f"{name}\n  say:     {s['says']}\n  panel:   {s['sees']}\n  Sherlock: {s['expect']}\n")


def break_(name: str) -> None:
    in_project()
    story = STORIES.get(name) or sys.exit(f"No story called {name!r}. Choose one of: {', '.join(STORIES)}")
    story["run"]()
    subject, why = story["commit"]
    git("commit", "-m", f"{subject}\n\n{why}", "--", *dict.fromkeys(TOUCHED), author=story["author"])
    print(f"Committed: {subject}\n{story['says']}\nNow run the tests again: sherlock test")


def reset() -> None:
    in_project()
    tests = Path("tests/inputs.jsonl")
    kept = tests.read_bytes()  # `sherlock accept` writes the accepted answers here; a reset keeps them
    git("reset", "--hard", START_TAG)
    tests.write_bytes(kept)
    print("Back to the good version. The recordings in .sherlock and the accepted answers are kept.\n"
          "Run `sherlock test` once now: Sherlock compares a failed run with the latest passing run of the same test.")


def main(argv: list[str]) -> None:
    usage = __doc__
    if len(argv) >= 2 and argv[0] == "init":
        init(argv[1])
    elif argv == ["stories"]:
        stories()
    elif len(argv) == 2 and argv[0] == "break":
        break_(argv[1])
    elif argv == ["reset"]:
        reset()
    else:
        sys.exit(usage)


if __name__ == "__main__":
    main(sys.argv[1:])
