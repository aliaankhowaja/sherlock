#!/usr/bin/env python3
"""Presenter's helper for the lunch-order demo. Python 3 standard library only; Windows, macOS and Linux.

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
    ("Sara Iqbal", "Start the lunch-order project",
     [".gitignore", "pyproject.toml", "langgraph.json", "README.md", "DEMO.md"]),
    ("Sara Iqbal", "Add the cafe's settings and its printed menu and rules",
     ["config.yaml", "node-map.yaml", "lunch_order/__init__.py", "lunch_order/state.py", "lunch_order/policy.py"]),
    ("Imran Sheikh", "Add the six agents and wire them into one graph",
     ["lunch_order/prompts.py", "lunch_order/services.py", "lunch_order/nodes.py", "lunch_order/graph.py"]),
    ("Imran Sheikh", "Add local stand-ins for the menu service and the chat model",
     ["lunch_order/stubs.py", "lunch_order/data/menu.json"]),
    ("Rabia Anwar", "Add ten test orders and the rules a good answer must meet",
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
    edit("config.yaml", "delivery_fee: 150", "delivery_fee: 250")


def joint_story() -> None:
    edit("config.yaml", "discount_percent: 10", "discount_percent: 5")
    edit("config.yaml", "delivery_fee: 150", "delivery_fee: 200")


def outside_story() -> None:
    """The menu service now answers in paisa (1/100 of a rupee): rewrite its sample data the same way."""
    path = Path("lunch_order/data/menu.json")
    menu = json.loads(path.read_bytes().decode("utf-8"))
    if menu["unit"] != "rupees":
        sys.exit("the menu data is not in rupees. Run `python demo.py reset` first.")
    menu["unit"] = "paisa"
    menu["items"] = {name: price * 100 for name, price in menu["items"].items()}
    path.write_bytes((json.dumps(menu, indent=2) + "\n").encode("utf-8"))
    TOUCHED.append(path.as_posix())


def either_story() -> None:
    edit("config.yaml", "discount_percent: 10", "discount_percent: 9")
    edit("config.yaml", "delivery_fee: 150", "delivery_fee: 170")


def cannot_tell_story() -> None:
    edit("lunch_order/prompts.py", 'HOUSE_STYLE = "Answer in plain English, in full sentences. "',
         'HOUSE_STYLE = "Keep every answer as short as possible. "')


STORIES = {
    "settings": {
        "run": settings_story, "author": "Rabia Anwar",
        "commit": ("Raise the delivery fee to PKR 250",
                   "The rider company raised its price, so the delivery fee goes from PKR 150 to PKR 250."),
        "says": "The riders raised their price, so the delivery fee goes from PKR 150 to 250.",
        "sees": "Four customers who are close to the limit of their card (Ayesha, Bilal, Usman, Hamza) now get 'card does not cover it'. The other six answers are unchanged.",
        "expect": "Delivery fee, alone.",
    },
    "joint": {
        "run": joint_story, "author": "Rabia Anwar",
        "commit": ("End the lunch promotion, riders cost more",
                   "The lunch discount goes from 10% to 5% and the delivery fee from PKR 150 to PKR 200, agreed together."),
        "says": "One commit, two changes: the lunch discount goes from 10 to 5 percent and the delivery fee from 150 to 200.",
        "sees": "Three customers (Ayesha, Usman, Hamza) now get 'card does not cover it'. Either change alone already turns Ayesha down.",
        "expect": "Both together: Discount applier and Delivery fee. Putting back only one still leaves Ayesha turned down.",
    },
    "outside": {
        "run": outside_story, "author": "Sara Iqbal",
        "commit": ("Menu sample data: prices are now in paisa",
                   "The menu service switched from rupees to paisa (1/100 of a rupee); our stand-in answers the same way."),
        "says": "Simulate: the menu service started quoting prices in paisa instead of rupees. Nothing in our code changed.",
        "sees": "Every order costs a hundred times too much, so every card is refused (a 2-burger order shows 'card does not cover it', and the audit says prices_ok=no).",
        "expect": "Menu lookup. Only the behaviour swap can say it: no setting changed.",
    },
    "either": {
        "run": either_story, "author": "Rabia Anwar",
        "commit": ("Discount to 9% and delivery fee to PKR 170",
                   "Two small tweaks on the same day: the discount trimmed by a point and the rider fee up by PKR 20."),
        "says": "Two small settings changed on the same day: the discount went from 10 to 9 percent and the delivery fee from 150 to 170.",
        "sees": "Ayesha and Hamza now get 'card does not cover it' (2 of 10). Either change alone would still have covered them.",
        "expect": "Either one: restoring the Discount applier OR the Delivery fee fixes the run.",
    },
    "cannot-tell": {
        "run": cannot_tell_story, "author": "Imran Sheikh",
        "commit": ("Prompts: ask for the shortest possible answers",
                   "Shorter answers read better on a phone; this is the house style the receipt writer and the "
                   "order reader both start from."),
        "says": "Someone edited the house-style prompt that the receipt writer (and the order reader) start from.",
        "sees": "Every note has lost the list of what was ordered (10 of 10 answers change).",
        "expect": "Cannot say. Restoring the receipt writer alone asks the model a question nobody recorded; Sherlock names the pair it could fix and says it cannot go further.",
    },
}


def git(*args: str, author: str = "Sara Iqbal", check: bool = True) -> subprocess.CompletedProcess:
    env = {**os.environ, "GIT_AUTHOR_NAME": author, "GIT_COMMITTER_NAME": author,
           "GIT_AUTHOR_EMAIL": author.lower().replace(" ", ".") + "@cafe-demo.example",
           "GIT_COMMITTER_EMAIL": author.lower().replace(" ", ".") + "@cafe-demo.example"}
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
