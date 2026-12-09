#!/usr/bin/env python3
"""Run an example app with Sherlock in one command (Windows, macOS, Linux; standard library only).

    python scripts/example.py                         list the examples
    python scripts/example.py <name>                  set it up once (project, venv, passing tests), then open the web app
    python scripts/example.py <name> break <story>    plant a story's break and run the tests (they fail)
    python scripts/example.py <name> reset            undo the break and run the tests (they pass again)
    python scripts/example.py <name> why <test-id>    explain a failed test in the terminal (same answer as the web app)
    python scripts/example.py <name> stories          list the stories

Options: --port N (web app, default 3000), --no-open, --dir FOLDER (default ~/sherlock-examples/<name>).
`make example`, `make break STORY=<story>`, `make why T=<test-id>`, `make stories` and `make reset` wrap this
(default NAME=exam-grader).
The project gets its own venv with the engine and the app installed, and that venv goes first on PATH for every
command here, so an older `sherlock-rec` elsewhere on PATH never wins.
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIN = os.name == "nt"
EXE = ".exe" if WIN else ""


def say(text=""):
    print(text, flush=True)


def run(cmd, cwd=None, env=None):
    say("  $ " + " ".join(str(c) for c in cmd))
    done = subprocess.run([str(c) for c in cmd], cwd=cwd, env=env)
    return done.returncode


def must(cmd, cwd=None, env=None):
    code = run(cmd, cwd, env)
    if code:
        sys.exit(f"\nERROR: `{' '.join(str(c) for c in cmd)}` failed (exit {code}). Fix the error above and run this again.")


def examples():
    return sorted(p.name for p in (ROOT / "examples").iterdir() if (p / "demo.py").is_file())


def sherlock_binary():
    """The `sherlock` built from this checkout (install.py or make setup), else the one on PATH."""
    for build in ("release", "debug"):
        exe = ROOT / "target" / build / f"sherlock{EXE}"
        if exe.is_file():
            return exe
    found = shutil.which("sherlock")
    if not found:
        sys.exit("ERROR: no sherlock binary. Run `make install` (or `python scripts/install.py`) once, then try again.")
    return Path(found)


def venv_env(project: Path) -> dict:
    vbin = project / ".venv" / ("Scripts" if WIN else "bin")
    env = {**os.environ, "VIRTUAL_ENV": str(project / ".venv"), "PATH": str(vbin) + os.pathsep + os.environ["PATH"]}
    env.pop("PYTHONHOME", None)
    return env


def setup(name: str, project: Path) -> None:
    """Make the project, its venv and a passing baseline, once. Safe to run again."""
    if (project / "demo.py").is_file() and any((project / ".sherlock" / "tests").glob("*.json")):
        say(f"== {name} is already set up in {project} (delete that folder to start over)")
        return
    if not (project / "demo.py").is_file():
        say(f"== making the project in {project}")
        must([sys.executable, ROOT / "examples" / name / "demo.py", "init", project])
    vpy = project / ".venv" / ("Scripts" if WIN else "bin") / f"python{EXE}"
    if not (project / ".venv" / ("Scripts" if WIN else "bin") / f"sherlock-rec{EXE}").is_file():
        say("== installing the engine and the app in the project's venv")
        if shutil.which("uv"):
            must(["uv", "venv", "--python", "3.12", project / ".venv"])
            must(["uv", "pip", "install", "--python", vpy, ROOT / "python" / "sherlock", "-e", project])
        else:
            if sys.version_info < (3, 12) or sys.version_info >= (3, 14):
                sys.exit("ERROR: the examples need Python 3.12 or 3.13 (or install uv: https://docs.astral.sh/uv/).")
            must([sys.executable, "-m", "venv", project / ".venv"])
            must([vpy, "-m", "pip", "install", "--quiet", ROOT / "python" / "sherlock", "-e", project])
    if not any((project / ".sherlock" / "tests").glob("*.json")):
        say("== recording the tests once with everything right, and keeping those answers as the expected ones")
        env = venv_env(project)
        must([sherlock_binary(), "test"], project, env)
        must([sherlock_binary(), "accept"], project, env)


def main(argv: list[str]) -> None:
    opts = {"--port": "3000", "--dir": None}
    args, no_open = [], False
    it = iter(argv)
    for a in it:
        if a in opts:
            opts[a] = next(it, None)
        elif a == "--no-open":
            no_open = True
        else:
            args.append(a)
    if not args or args[0] not in examples():
        if args:
            say(f"No example called {args[0]!r}.")
        say("Examples: " + ", ".join(examples()))
        say(__doc__.split("\n\n")[1])
        sys.exit(1 if args else 0)
    name, verb = args[0], (args[1] if len(args) > 1 else "start")
    project = Path(opts["--dir"] or Path.home() / "sherlock-examples" / name).expanduser().resolve()
    setup(name, project)
    env, sherlock = venv_env(project), sherlock_binary()
    if verb == "start":
        say(f"\n== Sherlock for {name}: http://127.0.0.1:{opts['--port']}   (Ctrl-C stops it and the app)")
        say(f"   In another terminal:  make break NAME={name} STORY=<story>   |   make why NAME={name} T=<test-id>   |   make reset NAME={name}")
        cmd = [sherlock, "ui", "--port", opts["--port"], *(["--no-open"] if no_open else [])]
        try:
            sys.exit(subprocess.call([str(c) for c in cmd], cwd=project, env=env))
        except KeyboardInterrupt:
            sys.exit(0)
    elif verb == "stories":
        must([sys.executable, "demo.py", "stories"], project, env)
    elif verb == "break" and len(args) > 2:
        must([sys.executable, "demo.py", "break", args[2]], project, env)
        run([sherlock, "test"], project, env)  # fails on purpose: that is the story
    elif verb == "reset":
        must([sys.executable, "demo.py", "reset"], project, env)
        must([sherlock, "test"], project, env)  # a fresh passing run, so the next story compares with the good settings
    elif verb == "why" and len(args) > 2:
        sys.exit(run([sherlock, "why", args[2]], project, env))
    else:
        sys.exit("Usage: python scripts/example.py <name> [start | stories | break <story> | why <test-id> | reset]")


if __name__ == "__main__":
    main(sys.argv[1:])
