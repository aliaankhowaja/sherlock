# Demo on a laptop (Windows or macOS)

The whole demo runs on the presenter's laptop, in VS Code. No VM, no cloud, no account, no API key: the example apps use a small local stand-in for the language model.

CI runs steps 3 and 4 on Windows, macOS and Linux for every pull request (workflow `laptop`). Step 5 (`make example`, `scripts/example.py`) is not run in CI.

## 1. Install these once

| Tool | Version | Windows | macOS |
|---|---|---|---|
| Git (includes Git Bash) | any | https://git-scm.com/download/win | `xcode-select --install` |
| Python | 3.12 or 3.13 | https://www.python.org/downloads/ (tick "Add python.exe to PATH") | `brew install python@3.12` |
| uv | any | `winget install astral-sh.uv` | `brew install uv` |
| Node.js | 20 or newer | `winget install OpenJS.NodeJS.LTS` | `brew install node` |
| Rust | stable | https://rustup.rs (choose the default; it asks for Visual Studio Build Tools with the C++ workload) | https://rustup.rs |
| VS Code | any | https://code.visualstudio.com | `brew install --cask visual-studio-code` |

Homebrew is https://brew.sh. Open a NEW terminal after installing, so the tools are found.

## 2. Clone

```
git clone https://github.com/aliaankhowaja/sherlock.git
cd sherlock
```

## 3. Install Sherlock (one command)

```
python scripts/install.py
```

Windows PowerShell, cmd and macOS zsh all work. It checks your tools (and says what is missing), builds the web app, builds the `sherlock` program with the web app inside, installs the engine `sherlock-rec`, copies `sherlock` next to it, and ends with `sherlock doctor`. The first run takes about 5 to 10 minutes (Rust compiles); a second run takes under a minute.

If it ends with "One more step", run the line it prints (it adds a folder to PATH), then open a new terminal.

## 4. Check it

```
sherlock doctor
```

Every line should say `ok`. `note langgraph.json` is fine here: it only means this folder is not an app.

## 5. Run the demo

From the repository folder, in two terminals:

```
make example                     # terminal 1: sets up ~/sherlock-examples/exam-grader once, then opens the web app
make break STORY=strict-grader   # terminal 2: plants the story's bug and runs the tests; some fail
```

In the browser: open the failed test `eli-no-examples`, "Find the cause". Sherlock should name `answer_grader`.
`make stories` lists every story, `make why T=eli-no-examples` gives the same answer in the terminal, and `make reset`
undoes the break and runs the tests again (run it before the next story). `examples/exam-grader/DEMO.md` says what to tell
the panel. No `make`: `python scripts/example.py exam-grader` (then `break strict-grader`, `why eli-no-examples`, `reset`).
Another example: add `NAME=lunch-order` to each command.

## Night before the panel

- [ ] On the demo laptop, not another machine: `git pull`, then `python scripts/install.py`, then `sherlock doctor`: all `ok`.
- [ ] Run the whole story once, start to finish (step 5), on the laptop, on the venue's kind of network or none. It needs no network once installed.
- [ ] Turn Wi-Fi off and run it again. It must still work.
- [ ] Charger plugged in, power mode "best performance", notifications off, VS Code zoom large (Ctrl/Cmd and +).
- [ ] These ports are free: 3000 (web app), 7101 and 7102 (the example's stand-ins). Close other servers.
- [ ] Keep a screen recording of a working run as a backup.
- [ ] Do not update Windows, Python, Node or Rust the night before.

## If something fails

| Symptom | Fix |
|---|---|
| `python scripts/install.py` lists missing tools | Install them from step 1, open a NEW terminal, run it again. |
| `sherlock` or `sherlock-rec` not found after install | Run the PATH line the installer printed, open a new terminal. Or call `~/.local/bin/sherlock` (Windows: `%USERPROFILE%\.local\bin\sherlock.exe`) directly. |
| `sherlock doctor` says FAIL web app | Run `python scripts/install.py` again; do not build with plain `cargo build` before `npm run build`. |
| Windows: linker error `link.exe not found` | Install Visual Studio Build Tools with "Desktop development with C++", or run `rustup default stable-x86_64-pc-windows-gnu` with MSYS2 gcc on PATH. |
| Windows: `cannot overwrite sherlock.exe` | A Sherlock is still running. Close it (Ctrl-C), run the installer again. |
| Windows: `make` or `bash` is not recognised | Use `python scripts/example.py ...` (step 5): it needs neither. |
| Port already in use | `make example PORT=3300`, or close the program using it. |
| Web app shows no runs | `make example`, then `make break STORY=strict-grader`. |
| `uv` not installed and you cannot install it | `python scripts/install.py --pip` (installs the engine into `~/.sherlock/venv`). |
| Anything else | `sherlock doctor` and `bash scripts/doctor.sh` print what is wrong and how to fix it. |
