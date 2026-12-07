#!/usr/bin/env python3
"""Install Sherlock on this machine: `python scripts/install.py` (Windows, macOS, Linux; standard library only).

Builds the web app, builds the `sherlock` binary with the web app inside it, installs the engine
(`sherlock-rec`), puts both on PATH, and ends with `sherlock doctor`. Safe to run again.

    python scripts/install.py          # normal
    python scripts/install.py --pip    # ignore uv; engine goes in ~/.sherlock/venv
"""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIN = os.name == "nt"
EXE = ".exe" if WIN else ""
HOME = Path.home()
ORIGINAL_PATH = os.environ["PATH"]  # what the user's terminal has, before this script adds anything
# rustup and uv put their programs here; a fresh terminal may not have them on PATH yet.
os.environ["PATH"] = os.pathsep.join([str(HOME / ".cargo" / "bin"), str(HOME / ".local" / "bin"), os.environ["PATH"]])


def say(text=""):
    print(text, flush=True)


def run(cmd, cwd=None, capture=False):
    """Run a command, showing its output. Stops the install with a clear message if it fails."""
    say("  $ " + " ".join(str(c) for c in cmd))
    try:
        done = subprocess.run([str(c) for c in cmd], cwd=cwd, text=True, capture_output=capture)
    except OSError as e:
        sys.exit(f"\nERROR: could not run {cmd[0]}: {e}")
    if done.returncode:
        sys.exit(f"\nERROR: `{' '.join(str(c) for c in cmd)}` failed (exit {done.returncode}). Fix the error above and run this again.")
    return done.stdout if capture else None


def version_of(program, *args):
    try:
        out = subprocess.run([program, *args], capture_output=True, text=True, timeout=30)
        return (out.stdout or out.stderr).strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def check_tools(use_uv):
    """Every missing tool is listed with how to get it; nothing is built until they are all there."""
    missing = []
    if not use_uv and not ((3, 12) <= sys.version_info[:2] < (3, 14)):
        missing.append(f"Python 3.12 or 3.13 (this is {sys.version_info.major}.{sys.version_info.minor}; the engine needs 3.12+): "
                       "https://www.python.org/downloads/, or install uv (below), which fetches Python for you")
    node = shutil.which("node")
    node_v = version_of(node, "-v").lstrip("v") if node else ""
    if not node_v or int(node_v.split(".")[0]) < 20:
        missing.append(f"Node.js 20 or newer (found: {node_v or 'nothing'}): https://nodejs.org"
                       + ("  (or: winget install OpenJS.NodeJS.LTS)" if WIN else "  (or: brew install node)"))
    if not shutil.which("npm"):
        missing.append("npm (comes with Node.js): https://nodejs.org")
    cargo = shutil.which("cargo")
    if not cargo:
        missing.append("Rust: https://rustup.rs  (then open a new terminal)"
                       + ("  On Windows pick the default MSVC option, which needs Visual Studio Build Tools (C++)." if WIN else ""))
    elif WIN:
        host = next((l.split(":", 1)[1].strip() for l in version_of("rustc", "-vV").splitlines() if l.startswith("host:")), "")
        if "gnu" in host and not shutil.which("gcc"):
            missing.append("gcc for the Rust gnu toolchain: install MSYS2 (https://www.msys2.org) and add its ucrt64/bin to PATH, "
                           "or run: rustup default stable-x86_64-pc-windows-msvc")
    if missing:
        say("Missing tools. Install these, open a NEW terminal, then run `python scripts/install.py` again:\n")
        for m in missing:
            say("  - " + m)
        sys.exit(1)
    say(f"  node {node_v}, cargo {version_of('cargo', '--version').split(' ')[1]}, "
        + (f"uv {version_of('uv', '--version').split(' ')[-1]}" if use_uv else f"python {sys.version.split()[0]} (pip)"))


def target_dir():
    meta = run(["cargo", "metadata", "--format-version", "1", "--no-deps"], cwd=ROOT, capture=True)
    return Path(json.loads(meta)["target_directory"])


def on_path(folder, path):
    return any(os.path.normcase(p) == os.path.normcase(str(folder)) for p in path.split(os.pathsep) if p)


def main():
    pip_only = "--pip" in sys.argv[1:]
    use_uv = bool(shutil.which("uv")) and not pip_only
    say("== 1/6 checking tools")
    if not use_uv and not pip_only:
        say("  uv not found: using pip and a venv instead (uv is faster: https://docs.astral.sh/uv/getting-started/installation/)")
    check_tools(use_uv)

    say("\n== 2/6 building the web app")
    npm = shutil.which("npm")
    run([npm, "ci", "--no-audit", "--no-fund"], cwd=ROOT / "ui")
    run([npm, "run", "build"], cwd=ROOT / "ui")

    say("\n== 3/6 building the sherlock binary, web app inside (first build takes a few minutes)")
    run(["cargo", "build", "--release", "-p", "cli"], cwd=ROOT)
    built = target_dir() / "release" / f"sherlock{EXE}"
    if not built.is_file():
        sys.exit(f"ERROR: expected {built} after the build, but it is not there.")

    say("\n== 4/6 installing the engine (sherlock-rec)")
    engine = ROOT / "python" / "sherlock"
    if use_uv:
        # --reinstall: uv keys a local folder on pyproject.toml only, so without it edited sources are not picked up.
        run(["uv", "tool", "install", "--force", "--reinstall", engine])
        bin_dir = Path(run(["uv", "tool", "dir", "--bin"], capture=True).strip())
        extra_path = [bin_dir]
    else:
        venv = HOME / ".sherlock" / "venv"
        run([sys.executable, "-m", "venv", venv])
        vbin = venv / ("Scripts" if WIN else "bin")
        run([vbin / f"python{EXE}", "-m", "pip", "install", "--quiet", "--upgrade", engine])
        bin_dir, extra_path = HOME / ".local" / "bin", [vbin]

    say(f"\n== 5/6 putting sherlock{EXE} in {bin_dir}")
    bin_dir.mkdir(parents=True, exist_ok=True)
    dest = bin_dir / f"sherlock{EXE}"
    try:
        shutil.copy2(built, dest)
    except PermissionError:
        sys.exit(f"ERROR: cannot overwrite {dest}: a sherlock is still running. Close it (Ctrl-C in its terminal) and run this again.")
    say(f"  copied {built}")
    wanted = [bin_dir, *extra_path]
    for folder in wanted:  # so the self-check below works before the user's PATH is fixed
        if not on_path(folder, os.environ["PATH"]):
            os.environ["PATH"] = str(folder) + os.pathsep + os.environ["PATH"]

    say("\n== 6/6 self-check (sherlock doctor)")
    done = subprocess.run([str(dest), "doctor"], cwd=ROOT)
    if done.returncode:
        sys.exit("\nERROR: `sherlock doctor` reports a problem (above). Fix it and run this again.")

    # Compare against the PATH the user's terminal will have, not the one this script just extended.
    missing = [f for f in wanted if not on_path(f, ORIGINAL_PATH)]
    say("\nSherlock is installed.")
    if missing:
        say("\nOne more step: these folders are not on your PATH yet, so a new terminal will not find `sherlock`:")
        for f in missing:
            say(f"  {f}")
        if WIN:
            joined = ";".join(str(f) for f in missing)
            say("Run this once in PowerShell, then open a new terminal:")
            say(f"  [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';{joined}', 'User')")
        else:
            joined = ":".join(str(f) for f in missing)
            say("Run this once, then open a new terminal:")
            say(f"  echo 'export PATH=\"{joined}:$PATH\"' >> ~/.zshrc     # bash users: ~/.bashrc")
    say("\nNext: cd examples/course-advisor   (see docs/demo-laptop.md)")


if __name__ == "__main__":
    main()
