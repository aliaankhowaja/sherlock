"""Set up and break the refund assistant for a demo. Standard library only; works the same on Windows, macOS and Linux.

    python demo.py init <folder>     copy the example into <folder> with a short believable git history
    python demo.py stories           list the five stories
    python demo.py break <story>     make the story's edit and commit it, as a teammate would
    python demo.py reset             undo every story's edit (back to the tag `known-good`; accepted answers stay)

`break` and `reset` act on the folder this file is in, so run them inside the folder `init` made.
"""

import shutil
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKIP = {".venv", ".git", ".sherlock", ".langgraph_api", ".pytest_cache", "__pycache__"}
TAG = "known-good"

# story -> (what happened, what Sherlock should say, commit subject, commit body, [(file, old text, new text)])
STORIES = {
    "settings": (
        "Finance raised the restocking fee from 10% to 25%.",
        "refund_calculator",
        "Raise the restocking fee to 25%",
        "Finance asked for a higher fee on returns where the customer changed their mind.",
        [("config.yaml", "restocking_fee_percent: 10", "restocking_fee_percent: 25")]),
    "code": (
        "A developer shortened the return window to 14 days and made the calculator pay only 80% after the first week.",
        "policy_checker and refund_calculator together, named but not proven (Sherlock cannot test either alone)",
        "Follow the marketplace return rules",
        "Returns are now accepted for 14 days, and only 80% is paid back after the first week.",
        [("refund_assistant/nodes.py",
          'if order["days_since_purchase"] > context.return_window_days:',
          'if order["days_since_purchase"] > min(context.return_window_days, 14):  # marketplace rule: 14 days at most'),
         ("refund_assistant/nodes.py",
          '    return {"refund": {"amount": order["price"] - fee + shipping_back, "fee": fee, "shipping_back": shipping_back}}',
          '    amount = order["price"] - fee + shipping_back\n'
          '    if order["days_since_purchase"] > 7:  # marketplace rule: only 80% back after the first week\n'
          '        amount = amount * 80 // 100\n'
          '    return {"refund": {"amount": amount, "fee": fee, "shipping_back": shipping_back}}')]),
    "outside": (
        "The orders service now reports prices in paisa (a hundredth of a rupee) instead of rupees. Nothing in our own code changed.",
        "order_lookup",
        "Simulate: the orders service reports prices in paisa",
        "The orders team shipped a new release; our app has not changed.",
        [("refund_assistant/stubs.py", 'PRICE_UNIT = "pkr"', 'PRICE_UNIT = "paisa"')]),
    "new-policy": (
        "Two teams each tightened one setting: returns now close after 21 days, and refunds go to a person from a fraud score of 15.",
        "policy_checker and fraud_check together, proven: either change alone breaks Omar's test, so both must be put back",
        "Tighten returns and fraud checks",
        "Support shortened the return window and risk lowered the fraud threshold, as two separate changes.",
        [("config.yaml", "return_window_days: 30", "return_window_days: 21"),
         ("config.yaml", "fraud_threshold: 70", "fraud_threshold: 15")]),
    "cant-tell": (
        "Customer care switched the reply to a formal tone and told the writer not to use customers' names.",
        "cannot say (the new instructions were never recorded, so restoring the tone cannot be tested)",
        "Reply writer: formal tone, no personal details",
        "Privacy review: replies should not use the customer's name.",
        [("config.yaml", "reply_tone: friendly", "reply_tone: formal"),
         ("refund_assistant/nodes.py",
          '        "Greet the customer by their first name.\\n"',
          '        "Do not use the customer\'s name or other personal details.\\n"')]),
}


def git(folder: Path, *args: str, when: datetime | None = None) -> None:
    env = None
    if when:
        import os
        stamp = when.strftime("%Y-%m-%dT%H:%M:%S")
        env = {**os.environ, "GIT_AUTHOR_DATE": stamp, "GIT_COMMITTER_DATE": stamp}
    ident = ["-c", "user.name=Store Dev", "-c", "user.email=dev@store.example", "-c", "commit.gpgsign=false"]
    result = subprocess.run(["git", *ident, *args], cwd=folder, env=env, capture_output=True, text=True)
    if result.returncode:
        sys.exit(f"git {' '.join(args)} failed: {result.stderr.strip()}")


def init(folder: Path) -> None:
    if folder.exists() and any(folder.iterdir()):
        sys.exit(f"{folder} is not empty")
    shutil.copytree(HERE, folder, ignore=lambda _dir, names: [n for n in names if n in SKIP or n.endswith(".egg-info")],
                    dirs_exist_ok=True)
    git(folder, "init", "-q", "-b", "main")
    history = [  # what a team would have committed on the way here
        ("Start the refund assistant project", ["pyproject.toml", "langgraph.json", ".gitignore", "refund_assistant/__init__.py",
                                                "refund_assistant/state.py", "refund_assistant/policy.py", "config.yaml"]),
        ("Add the orders and fraud services and a stand-in model", ["refund_assistant/stubs.py", "refund_assistant/services.py"]),
        ("Add the seven agents and the graph", ["refund_assistant/nodes.py", "refund_assistant/graph.py"]),
        ("Check every answer against the written policy", ["sherlock.yaml", "checks"]),
        ("Add ten test customers", ["tests"]),
        ("Add the README and the demo script", ["."]),
    ]
    start = datetime.now() - timedelta(days=len(history))
    for i, (message, paths) in enumerate(history):
        git(folder, "add", "--", *paths)
        git(folder, "commit", "-q", "-m", message, when=start + timedelta(days=i, hours=3 * i))
    git(folder, "tag", TAG)
    print(f"Created {folder} with {len(history)} commits, tagged {TAG}.\nNext: cd {folder}, then follow README.md.")


def edit(story: str) -> None:
    sentence, _expected, subject, body, changes = STORIES[story]
    for name, old, new in changes:
        path = HERE / name
        text = path.read_text(encoding="utf-8")
        if old not in text:
            sys.exit(f"cannot apply '{story}': this text is not in {name} any more:\n  {old}\n(run `python demo.py reset` first)")
        path.write_text(text.replace(old, new, 1), encoding="utf-8", newline="\n")
    git(HERE, "add", "--", *sorted({name for name, _, _ in changes}))
    git(HERE, "commit", "-q", "-m", f"{subject}\n\n{body}")
    print(f"{sentence}\n(committed: {subject})")


def stories() -> None:
    for name, (sentence, expected, *_rest) in STORIES.items():
        print(f"{name:10} {sentence}\n{'':10} Sherlock should say: {expected}\n")


def main(argv: list[str]) -> None:
    command, rest = (argv[0] if argv else ""), argv[1:]
    if command == "init" and len(rest) == 1:
        init(Path(rest[0]).resolve())
    elif command == "stories" and not rest:
        stories()
    elif command == "break" and len(rest) == 1 and rest[0] in STORIES:
        edit(rest[0])
    elif command == "reset" and not rest:
        files = sorted({name for *_, changes in STORIES.values() for name, _, _ in changes})
        git(HERE, "checkout", TAG, "--", *files)  # only the files a story edits, so accepted test answers stay
        if subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=HERE).returncode:
            git(HERE, "commit", "-q", "-m", "Undo the demo edits\n\nBack to the known-good settings and code.")
        print(f"Back to {TAG}.")
    else:
        sys.exit(__doc__ + f"\nstories: {', '.join(STORIES)}")


if __name__ == "__main__":
    main(sys.argv[1:])
