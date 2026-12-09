#!/usr/bin/env python3
"""Presenter's helper for the trip-planner demo. Python 3 standard library only; Windows, macOS and Linux.

    python demo.py init <folder>    copy this example to <folder> as a git project with a short, believable history
    python demo.py stories          list the seven stories and what Sherlock should say about each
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
    ("Sara Iqbal", "Start the trip-planner project",
     [".gitignore", "pyproject.toml", "langgraph.json", "README.md", "DEMO.md"]),
    ("Sara Iqbal", "Add the desk's settings and its printed rate board",
     ["config.yaml", "node-map.yaml", "trip_planner/__init__.py", "trip_planner/state.py", "trip_planner/policy.py"]),
    ("Imran Sheikh", "Add the ten agents and wire them into one graph",
     ["trip_planner/prompts.py", "trip_planner/services.py", "trip_planner/nodes.py", "trip_planner/graph.py"]),
    ("Imran Sheikh", "Add local stand-ins for the weather, transport and hotel services and the chat model",
     ["trip_planner/stubs.py", "trip_planner/data/weather.json", "trip_planner/data/fares.json",
      "trip_planner/data/hotels.json"]),
    ("Rabia Anwar", "Add fourteen test trips and the rules a good answer must meet",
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
    edit("config.yaml", "hotel_tax_percent: 10", "hotel_tax_percent: 16")


def joint_story() -> None:
    edit("config.yaml", "group_discount_percent: 10", "group_discount_percent: 5")
    edit("config.yaml", "fuel_surcharge_percent: 5", "fuel_surcharge_percent: 10")


def either_story() -> None:
    edit("config.yaml", "food_per_person_per_day: 1500", "food_per_person_per_day: 1550")
    edit("config.yaml", "service_charge_percent: 5", "service_charge_percent: 6")


def outside_story() -> None:
    """The transport service now quotes the return fare (there and back), not the one-way fare: rewrite its sample
    data the same way. The agent still doubles the fare for the way back."""
    path = Path("trip_planner/data/fares.json")
    data = json.loads(path.read_bytes().decode("utf-8"))
    if data["basis"] != "one_way":
        sys.exit("the fare data is not one-way. Run `python demo.py reset` first.")
    data["basis"] = "return"
    data["fares"] = {route: fare * 2 for route, fare in data["fares"].items()}
    path.write_bytes((json.dumps(data, indent=2) + "\n").encode("utf-8"))
    TOUCHED.append(path.as_posix())


def far_downstream_story() -> None:
    edit("config.yaml", "nights_rule: days_minus_one", "nights_rule: days")


def one_branch_story() -> None:
    edit("config.yaml", "activity_per_person_per_day: 1000", "activity_per_person_per_day: 1500")


def cannot_tell_story() -> None:
    edit("trip_planner/prompts.py", 'HOUSE_STYLE = "Answer in plain English, in full sentences. "',
         'HOUSE_STYLE = "Keep every answer as short as possible. "')


STORIES = {
    "settings": {
        "run": settings_story, "author": "Rabia Anwar",
        "commit": ("Raise the hotel tax to 16%",
                   "The government raised the hotel tax, so the setting goes from 10% to 16%."),
        "says": "The hotel tax went up, so the hotel finder now adds 16 percent instead of 10.",
        "sees": "Three overnight trips that fitted by a small margin (Ayesha, Farhan, Imran) now say 'OVER BUDGET'. The day trips and the long trips are unchanged.",
        "expect": "Hotel finder, alone.",
    },
    "joint": {
        "run": joint_story, "author": "Rabia Anwar",
        "commit": ("Halve the group discount, fuel costs more",
                   "The agency halved its group discount (10% to 5%) and raised the fuel surcharge (5% to 10%), agreed together."),
        "says": "One commit, two changes: the group discount goes from 10 to 5 percent and the fuel surcharge from 5 to 10.",
        "sees": "Two big-group trips (Ayesha and Noor) now say 'OVER BUDGET'. Either change alone already turns Ayesha down.",
        "expect": "Both together: Budget planner and Transport finder. Putting back only one still leaves Ayesha over budget.",
    },
    "either": {
        "run": either_story, "author": "Rabia Anwar",
        "commit": ("Meals to PKR 1,550 a day, service charge to 6%",
                   "Two small tweaks on the same day: food up by PKR 50 a person a day and the desk's service charge up a point."),
        "says": "Two small settings changed on the same day: meals went from 1,500 to 1,550 a day and the service charge from 5 to 6 percent.",
        "sees": "Ayesha, Farhan and Imran now say 'OVER BUDGET' (3 of 14). Farhan and Imran would each survive one change alone.",
        "expect": "Either one, for Farhan: restoring the Food estimator OR the Budget planner fixes the run.",
    },
    "outside": {
        "run": outside_story, "author": "Sara Iqbal",
        "commit": ("Fare sample data: the service now quotes return fares",
                   "The transport service switched from one-way to return fares; our stand-in answers the same way."),
        "says": "Simulate: the transport service started quoting the fare there and back instead of one way. Nothing in our code changed.",
        "sees": "Every transport cost is doubled, so the audit says prices_ok=no on all fourteen, and several trips flip to 'OVER BUDGET'.",
        "expect": "Transport finder. Only the behaviour swap can say it: no setting changed.",
    },
    "far-downstream": {
        "run": far_downstream_story, "author": "Imran Sheikh",
        "commit": ("Count a 2-day trip as 2 nights",
                   "Hotels bill by the night and customers say 'days', so the request reader now counts one night per day."),
        "says": "Someone changed how the request reader counts nights: a 2-day trip is now 2 nights, not 1.",
        "sees": "Three trips asked for in days (Ayesha, Imran, Omar) show one night too many, and the audit says nights_ok=no. The wrong cost only shows at the end.",
        "expect": "Request reader, the first agent, not the budget planner or the plan writer where the wrong answer appears.",
    },
    "one-branch": {
        "run": one_branch_story, "author": "Rabia Anwar",
        "commit": ("Sightseeing tickets to PKR 1,500 a day",
                   "The park and museum entry prices went up, so the setting goes from PKR 1,000 to PKR 1,500 a person a day."),
        "says": "The sightseeing tickets cost more. Only long trips book sightseeing.",
        "sees": "Only the long trips (Usman, Maryam, Hina) break: 3 of 14. The day and overnight branches are untouched.",
        "expect": "Activity finder, alone.",
    },
    "cannot-tell": {
        "run": cannot_tell_story, "author": "Imran Sheikh",
        "commit": ("Prompts: ask for the shortest possible answers",
                   "Shorter answers read better on a phone; this is the house style the plan writer and the "
                   "request reader both start from."),
        "says": "Someone edited the house-style prompt that the plan writer (and the request reader) start from.",
        "sees": "Every note has lost the trip details (14 of 14 answers change).",
        "expect": "Cannot say. Restoring the plan writer alone asks the model a question nobody recorded; Sherlock names the pair it could fix and says it cannot go further.",
    },
}


def git(*args: str, author: str = "Sara Iqbal", check: bool = True) -> subprocess.CompletedProcess:
    env = {**os.environ, "GIT_AUTHOR_NAME": author, "GIT_COMMITTER_NAME": author,
           "GIT_AUTHOR_EMAIL": author.lower().replace(" ", ".") + "@travel-demo.example",
           "GIT_COMMITTER_EMAIL": author.lower().replace(" ", ".") + "@travel-demo.example"}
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
