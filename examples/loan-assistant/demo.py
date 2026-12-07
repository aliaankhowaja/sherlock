#!/usr/bin/env python3
"""Presenter's helper for the loan assistant demo. Python 3 standard library only; Windows, macOS and Linux.

    python demo.py init <folder>    copy this example to <folder> as a git project with a short, believable history
    python demo.py stories          list the six stories and what Sherlock should say about each
    python demo.py break <story>    make one real edit and commit it, like a teammate would (run inside the project)
    python demo.py reset            go back to the good version (the recordings in .sherlock stay)
"""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKIP = {".git", ".venv", "__pycache__", ".pytest_cache", ".langgraph_api", ".sherlock"}
START_TAG = "demo-start"

# The first commits of the project, as a teammate would have made them: (author, message, files).
HISTORY = [
    ("Sara Iqbal", "Start the loan assistant project",
     [".gitignore", "pyproject.toml", "langgraph.json", "README.md", "DEMO.md"]),
    ("Sara Iqbal", "Add the bank's settings and the written credit policy",
     ["config.yaml", "node-map.yaml", "loan_assistant/__init__.py", "loan_assistant/state.py",
      "loan_assistant/policy.py"]),
    ("Imran Sheikh", "Add the seven agents and wire them into one graph",
     ["loan_assistant/prompts.py", "loan_assistant/services.py", "loan_assistant/nodes.py",
      "loan_assistant/graph.py"]),
    ("Imran Sheikh", "Add local stand-ins for the payroll API, the credit bureau and the chat model",
     ["loan_assistant/stubs.py", "loan_assistant/data/payroll.json", "loan_assistant/data/bureau.json"]),
    ("Rabia Anwar", "Add ten test applicants and the rules a good answer must meet",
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
    edit("config.yaml", "interest_rate_percent: 18", "interest_rate_percent: 24")


def joint_story() -> None:
    edit("config.yaml", "interest_rate_percent: 18", "interest_rate_percent: 23")
    edit("config.yaml", "max_debt_to_income: 40", "max_debt_to_income: 35")


def code_refactor_story() -> None:
    edit("loan_assistant/nodes.py",
         '    if state["dti_percent"] > ctx.max_debt_to_income:\n',
         '    # keep a safety margin under the debt-to-income ceiling\n'
         '    if state["dti_percent"] > ctx.max_debt_to_income - 5:\n')
    edit("loan_assistant/nodes.py",
         '    debt = state["existing_debt"]\n',
         '    # card bills are rising, so count the existing debt 25% heavier\n'
         '    debt = round(state["existing_debt"] * 1.25)\n')


def outside_story() -> None:
    """The credit bureau now answers 0-100 instead of 300-850: rewrite its sample data the same way."""
    path = Path("loan_assistant/data/bureau.json")
    text = path.read_bytes().decode("utf-8")
    text, n = re.subn(r'"score": (\d+), "scale": "300-850"',
                      lambda m: f'"score": {round((int(m.group(1)) - 300) / 5.5)}, "scale": "0-100"', text)
    if not n:
        sys.exit("the bureau data is not on the 300-850 scale. Run `python demo.py reset` first.")
    path.write_bytes(text.encode("utf-8"))
    TOUCHED.append(str(path.as_posix()))


def either_story() -> None:
    edit("config.yaml", "interest_rate_percent: 18", "interest_rate_percent: 20")
    edit("config.yaml", "max_debt_to_income: 40", "max_debt_to_income: 37")


def cannot_tell_story() -> None:
    edit("loan_assistant/prompts.py", 'HOUSE_STYLE = "Answer in plain English, in full sentences. "',
         'HOUSE_STYLE = "Keep every answer as short as possible. "')


STORIES = {
    "settings": {
        "run": settings_story, "author": "Rabia Anwar",
        "commit": ("Raise the interest rate to 24%",
                   "The State Bank raised the policy rate, so the bank's loan rate moves from 18% to 24%."),
        "says": "The State Bank raised the policy rate, so the interest rate goes from 18% to 24%.",
        "sees": "Two applicants whose repayments only just fit, Ayesha and Bilal, are now turned down. The other eight answers are unchanged.",
        "expect": "Affordability calculator, alone.",
    },
    "joint": {
        "run": joint_story, "author": "Rabia Anwar",
        "commit": ("Risk team: new lending policy",
                   "Rate to 23% and the debt-to-income limit to 35%, agreed together by the risk committee."),
        "says": "The risk team issued a new lending policy: the interest rate goes to 23% and the debt-to-income limit to 35%.",
        "sees": "Five tests fail: Ayesha, Bilal, Usman and Hamza are turned down, and Omar's decline gains a second reason. Either change alone already turns Ayesha down.",
        "expect": "Both together: Affordability calculator and Policy checker. Putting back only one still leaves Ayesha turned down.",
    },
    "code-refactor": {
        "run": code_refactor_story, "author": "Imran Sheikh",
        "commit": ("Tighten the debt-to-income rule",
                   "The risk team wants a 5-point safety margin under the debt-to-income limit, and the calculator "
                   "now counts existing debt 25% heavier because card bills are rising."),
        "says": "The risk team tightened the debt-to-income rule, and a related change was made in the calculator.",
        "sees": "Ayesha, Bilal and Hamza are turned down, and every applicant with debts has them counted 25% heavier (7 of 10 answers change).",
        "expect": "Affordability calculator and Policy checker together. Sherlock names both; it cannot test either one alone, so it says so.",
    },
    "outside": {
        "run": outside_story, "author": "Sara Iqbal",
        "commit": ("Credit bureau sample data: scores are now 0-100",
                   "The bureau switched its scores from the 300-850 scale to 0-100; our stand-in answers the same way."),
        "says": "Simulate: the credit bureau switched its scores from 300-850 to 0-100. Nothing in our code changed.",
        "sees": "Every applicant is turned down for a 'low' score (Ayesha's 720 is now 76).",
        "expect": "Credit score lookup. Only the behaviour swap can say it: no setting changed.",
    },
    "either": {
        "run": either_story, "author": "Rabia Anwar",
        "commit": ("Rate to 20% and debt-to-income limit to 37%",
                   "Two separate decisions on the same day: the rate follows the policy rate, and the risk team "
                   "lowers the debt-to-income limit."),
        "says": "Two settings changed on the same day: the interest rate went to 20% and the debt-to-income limit to 37%.",
        "sees": "Ayesha, Bilal and Hamza are turned down (3 of 10). Either change alone would still have approved them.",
        "expect": "Either one: restoring the Affordability calculator OR the Policy checker fixes the run.",
    },
    "cannot-tell": {
        "run": cannot_tell_story, "author": "Imran Sheikh",
        "commit": ("Prompts: ask for the shortest possible answers",
                   "Shorter answers read better on a phone; this is the house style the letter writer and the "
                   "application reader both start from."),
        "says": "Someone edited the house-style prompt that the letter writer (and the application reader) start from.",
        "sees": "Every letter has lost the loan amount and the term (10 of 10 answers change).",
        "expect": "Cannot say. Restoring the letter writer alone asks the model a question nobody recorded; Sherlock names the pair it could fix and says it cannot go further.",
    },
}


def git(*args: str, author: str = "Sara Iqbal", check: bool = True) -> subprocess.CompletedProcess:
    env = {**os.environ, "GIT_AUTHOR_NAME": author, "GIT_COMMITTER_NAME": author,
           "GIT_AUTHOR_EMAIL": author.lower().replace(" ", ".") + "@bank-demo.example",
           "GIT_COMMITTER_EMAIL": author.lower().replace(" ", ".") + "@bank-demo.example"}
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
    print("Back to the good version. The recordings in .sherlock and the accepted answers are kept.")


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
