#!/usr/bin/env python3
"""The panel demo, one command per step (Windows, macOS, Linux; standard library only).

    python scripts/panel.py setup                          # once: install Sherlock, make the demo project, record and accept good runs
    python scripts/panel.py ui                             # the web app on the demo project (Ctrl-C stops it)
    python scripts/panel.py stories                        # the stories you can play, and which test to open for each
    python scripts/panel.py story fees-v2-4                # back to good, run the tests, plant that story's bug, run them again
    python scripts/panel.py why ayesha-ai-databases-se     # the diagnosis of a failed test, in the terminal
    python scripts/panel.py reset                          # back to the last good commit
    python scripts/panel.py check                          # play every story in a throwaway folder and check what Sherlock names

--example NAME picks another folder of examples/ (default course-advisor). The demo project is ~/sherlock-demo/NAME.
Do not run `check` while `ui` is open: both start the example's stand-in services on the same ports.
"""

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOME = Path.home()
BIN = "Scripts" if os.name == "nt" else "bin"
# rustup, uv and the installer put their programs here; a fresh terminal may not have them on PATH yet.
os.environ["PATH"] = os.pathsep.join([str(HOME / ".local" / "bin"), str(HOME / ".cargo" / "bin"), os.environ["PATH"]])


def say(text=""):
    print(text, flush=True)


def run(cmd, cwd, env=None, ok=(0,)):
    """Run a command and show its output. Stop with its exit code unless that code is one of `ok`."""
    env = env or os.environ
    say("  $ " + " ".join(str(c) for c in cmd))
    # Windows looks a program up on this process's PATH, not the child's: find it on the child's PATH ourselves.
    program = shutil.which(str(cmd[0]), path=env["PATH"]) or str(cmd[0])
    try:
        code = subprocess.run([program, *map(str, cmd[1:])], cwd=cwd, env=env).returncode
    except OSError as e:
        sys.exit(f"ERROR: could not run {cmd[0]}: {e}. Run `python scripts/panel.py setup` first.")
    if code not in ok:
        sys.exit(code)
    return code


def venv_env(venv):
    """The environment an activated venv would give."""
    env = dict(os.environ, VIRTUAL_ENV=str(venv))
    env["PATH"] = os.pathsep.join([str(venv / BIN), env["PATH"]])
    env.pop("PYTHONHOME", None)
    return env


def python_of(venv):
    return venv / BIN / ("python.exe" if os.name == "nt" else "python")


def make_venv(venv, *packages):
    run(["uv", "venv", "--python", "3.12", "--allow-existing", "-q", venv], cwd=ROOT)
    # --reinstall: uv keys a local folder on pyproject.toml only, so without it edited sources are not picked up.
    run(["uv", "pip", "install", "-q", "--reinstall", "--python", python_of(venv), *packages], cwd=ROOT)


def setup(example, project, venv):
    run([sys.executable, ROOT / "scripts" / "install.py"], cwd=ROOT)
    if project.exists():
        say(f"\n{project} exists: using it, back at its last good commit.")
        run([sys.executable, "demo.py", "reset"], cwd=project)
    else:
        run([sys.executable, "demo.py", "init", project], cwd=example)
    make_venv(venv, "-e", project)
    env = venv_env(venv)
    if run(["sherlock", "test"], cwd=project, env=env, ok=(0, 100)):
        sys.exit("\nSome tests fail on the good commit, so their answers were not accepted. Look at the crosses above.")
    run(["sherlock", "accept"], cwd=project, env=env)
    say(f"\nReady: {project}\nNext: python scripts/panel.py ui   (and in another terminal: python scripts/panel.py story <name>)")


def main():
    examples = sorted(p.parent.name for p in (ROOT / "examples").glob("*/demo.py"))
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--example", default="course-advisor", choices=examples)
    parser.add_argument("command", choices=["setup", "ui", "stories", "story", "why", "reset", "check"])
    parser.add_argument("args", nargs=argparse.REMAINDER, help="passed on (story: its name; why: a test id)")
    a = parser.parse_args()

    example = ROOT / "examples" / a.example
    project = HOME / "sherlock-demo" / a.example
    venv = project / ".venv"
    if a.command == "setup":
        return setup(example, project, venv)
    if a.command == "check":
        e2e = HOME / "sherlock-demo" / f".{a.example}-e2e"
        make_venv(e2e, example, ROOT / "python" / "sherlock")
        return run([python_of(e2e), "e2e.py", *a.args], cwd=example, env=venv_env(e2e))
    if not python_of(venv).exists():
        sys.exit(f"No demo project at {project} yet. Run: python scripts/panel.py setup")
    if a.command in ("story", "why") and len(a.args) < 1:
        sys.exit(f"Which one? python scripts/panel.py {a.command} <{'name' if a.command == 'story' else 'test-id'}>"
                 "   (python scripts/panel.py stories lists them)")
    env = venv_env(venv)
    py = python_of(venv)
    if a.command == "ui":
        run(["sherlock", "ui", *a.args], cwd=project, env=env)
    elif a.command == "why":
        run(["sherlock", "why", *a.args], cwd=project, env=env, ok=(0, 75))
    elif a.command == "story":
        run([py, "demo.py", "reset"], cwd=project, env=env)
        # Sherlock compares with the latest passing run: record one now, or it shows the previous story's settings.
        run(["sherlock", "test"], cwd=project, env=env, ok=(0, 100))
        run([py, "demo.py", "break", a.args[0]], cwd=project, env=env)
        run(["sherlock", "test"], cwd=project, env=env, ok=(0, 100))
        say("\nOpen a failed test in the web app and choose Find the cause, or: python scripts/panel.py why <test-id>")
    else:  # stories, reset
        run([py, "demo.py", a.command], cwd=project, env=env)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
