# Sherlock

Sherlock finds which agent in a multi-agent LangGraph team broke a run. You give it a failed run and a run that passed.
It replays the recorded run offline (no live model calls), swaps one agent's behaviour at a time, and tells you the smallest set of agents to blame, or says "cannot say".

## Quickstart

```sh
git clone <repo-url> sherlock && cd sherlock
make setup     # once: checks tools, installs dependencies, builds everything (first run: several minutes)
make demo      # starts the demo teams and the web app, opens http://127.0.0.1:3000
```

No `make` (common on Windows)? Use Git Bash and run the scripts it wraps: `bash scripts/setup.sh`, then `bash scripts/demo.sh`.
Stop with `make demo-stop` (`bash scripts/demo-stop.sh`). Not sure what is missing? `make doctor`.

## Run the demo

The exam-grader example on your laptop: an 11-agent team that marks programming exams. From this folder:

```sh
make prep                    # once: builds Sherlock and the demo app, records its good runs (a few minutes)
make ui                      # terminal 1: the web app on http://127.0.0.1:3000 (leave it open)
make story S=strict-grader   # terminal 2: plants a bug and runs the tests; some fail
```

In the browser, open the failed test `eli-no-examples` and choose **Find the cause**: Sherlock names `answer_grader`.

| Command | What it does |
|---|---|
| `make stories` | every story, the test to open, and what Sherlock should say |
| `make story S=<name>` | play another story (it resets first) |
| `make why T=<test-id>` | the same answer in the terminal |
| `make reset` | back to the good version |
| `make check` | play every story and check Sherlock's answers (close `make ui` first) |

Another example: `EXAMPLE=loan-assistant make prep` (and the same `EXAMPLE=` on each command). No `make`:
`python scripts/panel.py <command>` (`story strict-grader`, `why eli-no-examples`). What to say: `examples/exam-grader/DEMO.md`.
Setup help: `docs/demo-laptop.md`.

## What you will see

The demo records several example agent teams with injected faults, then opens the web app. It walks through four steps:

1. **Pick runs**: choose a team, a failed run and a run that passed.
2. **Pipeline and replay**: watch the failed run replayed node by node, with what each agent received and produced.
3. **Diagnose**: press the button; Sherlock re-runs the team with one agent at a time restored to known-good behaviour.
4. **Verdict**: the smallest set of agents that fixes the run (for example, "retriever and extractor together; neither alone"), with the evidence.

## Commands

One command, `sherlock`:

```sh
sherlock rec python app.py        # record any command (add --replay to serve it from the recording)
sherlock test                     # record pytest
sherlock why <run-id>             # which agents broke this run? A test id works too (--good-run ID, --project DIR, --json)
sherlock check -c sherlock.yaml   # score an output against your check
sherlock ui                       # the web app
sherlock list                     # diagnoses so far; `sherlock show <id>` for one
```

`rec`, `test`, `why` and `check` run the Python engine `sherlock-rec` for you. If it is not on `PATH`, set `SHERLOCK_REC` or pass `--sherlock-rec`.

## Tests

```sh
make test-fast   # a few minutes: unit tests, lint, build, clippy, fmt
make test        # full gate, adds the ~5 minute evaluation (docs/eval)
```

## Optional: G1 trial ordering with Laya

Off by default. `sherlock-rec diagnose --g1 laya --g1-allow-remote` asks the Laya System One API, zero-shot, how likely each remaining agent is to need restoring, and tests the likeliest first. It only changes the order of trials: the answer is the same with it on or off, and if the API fails the run continues as if it were off.

- **Key:** set `LAYA_API_KEY` in the environment or in a `.env` file in the directory you run from. It is never a flag and is never written to results, logs or the cache. Not needed with `LOCAL=true`.
- **Local inference:** set `LOCAL=true` (with `--g1 laya`) to run the open-weight checkpoint in this process instead of calling the API. For a normal `sherlock-rec` run install it first with `pip install laya` (or `uv pip install laya`); `make g1-eval` fetches it transiently with `uv run --with laya`. The first run downloads `convaiinnovations/laya-typed-decisions` unless `--g1-model` points at a local checkpoint directory. Nothing leaves the machine except that one-time model download, and no key or `--g1-allow-remote` is needed. Local G1 gets a 10-minute total budget by default (`--g1-total-timeout-ms` to change). If loading hangs, set `USE_TF=0`.
- **Privacy:** in HTTP mode the endpoint (default `https://api.laya.studio`, or `--g1-endpoint` / `LAYA_API_BASE`) is remote, so a short, redacted card per agent leaves your machine. That is why `--g1-allow-remote` is required; a local endpoint (`localhost`) needs neither the flag nor a key.
- **Check first:** `sherlock-rec g1-check --g1-allow-remote` (or `LOCAL=true sherlock-rec g1-check`) runs the built-in sample card twice and prints the model, token use and every answer.
- **Model:** `typed-decisions` by default (English, 1,024-token context; `--g1-model` to change). Without a model name the service guesses the language and can pick its multilingual model.
- **Reproducible:** answers are cached in `.sherlock/g1_cache/`, so a re-run gives the same order offline. `--g1-no-cache` always calls the model again.
- **Expect little:** Laya is used zero-shot (never trained on these questions), and zero-shot results for such models are reported close to chance. Treat its order as a weak hint.

## Where things are

`AGENTS.md` has the layout, commands and team rules. `docs/README.md` explains the docs; `docs/internal/notes/status.md` is the working tracker (orientation only).
In short: `crates/` (Rust engine, CLI, web server), `ui/` (React app), `python/sherlock/` (recorder, replay, diagnose), `eval/` (evaluation scripts, with the demo teams in `eval/harness/`).

## Troubleshooting

| Problem | Fix |
|---|---|
| `port 3000 is already in use` | `PORT=3100 make demo` |
| `uv not found` | Install uv: https://docs.astral.sh/uv/ (Windows: `winget install astral-sh.uv`), then open a new terminal |
| `cargo not found` | Install Rust from https://rustup.rs, open a new terminal |
| `make: command not found` (Windows) | Use Git Bash and `bash scripts/setup.sh`, `bash scripts/demo.sh`, `bash scripts/demo-stop.sh` |
| Demo hangs or fails to start | Read `.sherlock-demo/lab.log` and `.sherlock-demo/serve.log`; then `make demo-stop` and retry |
| Rebuild fails with "access denied" on Windows | A running server locks its binary; `make demo` runs a private copy, so only your own `cargo run` serve causes this: stop it |
| Anything else | `make doctor` lists missing tools with fixes |

`make help` lists every target.
