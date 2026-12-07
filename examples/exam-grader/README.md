# Exam grader: find which agent broke the marks

A small team of eleven agents marks a student's programming-exam submission and returns total marks, marks per
question and written feedback. It is a standalone LangGraph project, the kind a course team might write. Sherlock
is pointed at it to answer one question when a mark is wrong: **which agent changed it?**

## The story

On Monday a student complains that her total is one mark lower than the spreadsheet says. Nothing crashed, and eleven
agents touched the submission (some are language models, some call services, some are plain code). Reading the logs
is slow. Instead you give Sherlock two recorded runs of the same submission, one correct and one wrong. It replays the
wrong run offline, puts one agent's approved behaviour back at a time, and reports the smallest set of agents whose
repair makes the report correct. When it cannot know, it says so.

## The pipeline

| # | Agent | Kind | What it does |
|---|---|---|---|
| 1 | `submission_reader` | LLM | copies each answer out of the student's file |
| 2 | `rubric_reader` | tool | asks the course rubric API for questions and weights |
| 3 | `question_splitter` | code | sorts answers into code and written |
| 4 | `code_runner` | tool | runs the test cases in a sandbox (stub) |
| 5 | `test_scorer` | code | turns test results into points, with or without partial credit |
| 6 | `answer_grader` | LLM | marks written answers against the rubric criteria |
| 7 | `plagiarism_checker` | tool | asks the similarity API; a flag holds the marks |
| 8 | `late_penalty` | code | days late to penalty percentage |
| 9 | `mark_aggregator` | code | weights, penalty, rounding, caps |
| 10 | `feedback_writer` | LLM | two sentences for the student |
| 11 | `formatter` | code | the final report |

Every behaviour a team could change by mistake is a run-context setting named after its agent
(`mark_aggregator_rounding`, `code_runner_timeout_s`, ...). The approved values are in `bugs.json` (`good_config`).

## Five-minute quickstart

You need `uv` (Python 3.12) and, only for the web app, the `sherlock` binary built in this repository (`make setup`).

```sh
cd examples/exam-grader
uv venv --python 3.12 && source .venv/bin/activate
uv pip install ../../python/sherlock        # stand-in until Sherlock is packaged; later: uv pip install sherlock
uv pip install -e . pytest
pytest -q                                   # 41 checks on 8 submissions, no network
bash scripts/record.sh                      # ~30 s: one recording session, every run
bash scripts/diagnose.sh                    # ~40 s: diagnose the 6 planted bugs, compare with the expected agents
```

`bash e2e.sh` does all of that in a throwaway copy under `/tmp`, outside this repository, and deletes it.

Look at the result in the web app:

```sh
bash scripts/ui.sh                          # stub model + `sherlock ui` on http://127.0.0.1:3204 (binary: SHERLOCK=...)
# ports: LG_PORT (app, 2310), STUB_PORT (stub model, 5188), UI_PORT (web app, 3204); stop with Ctrl-C
```

It exports the app's environment first, because `sherlock test` and the app button start the app themselves.

## The six planted bugs

Each is a changed run-context setting, so Sherlock can put the approved value back and re-run offline.

| Bug | Student | What changed | Sherlock reports |
|---|---|---|---|
| `a_rounding` | Amir | total rounds down instead of half-up | `mark_aggregator` |
| `b_weights_and_late` | Bilal | last year's rubric weights **and** a harsher late policy; both needed | `rubric_reader` + `late_penalty` |
| `c_timeout_or_partial_credit` | Carol | sandbox timeout 1 s **and** no partial credit; either fix alone is enough | `code_runner`, or `test_scorer` |
| `d_cannot_tell` | Dana | plagiarism threshold too low **and** terse feedback prompt; both change what the feedback model is asked | cannot say (`unrecorded_call`) |
| `e_strict_grader` | Eli | grader told to demand an example per criterion | `answer_grader` |
| `f_plagiarism_threshold` | Dana | threshold 0.80 down to 0.30; an honest student is flagged | `plagiarism_checker` |

In `d`, repairing one fault gives the feedback model a prompt that was never recorded, and Sherlock never calls a model
live, so it abstains. It still notes that fixing both passes, without claiming that is minimal.

## What the scripts do

- `scripts/record.sh`: starts `langgraph dev` under `sherlock-rec run` (which wipes and fills `.sherlock/cassette.db`),
  then runs the six good student runs and six failed runs in that one session.
- `scripts/diagnose.sh`: restarts the server under `sherlock-rec run --replay` (nothing live), runs
  `sherlock-rec diagnose --thread-id FAILED --good-run GOOD -c checks/<bug>.yaml` for each bug, prints the diagnosis
  and exits non-zero if the answer differs from `bugs.json`.
- `sherlock.yaml` (default check) and `checks/*.yaml` (one per bug): promptfoo-style `assert:` plus `output_key`.
- Ports: `LG_PORT` (default 2310), `STUB_PORT` (default 5188). Use the same values for record and diagnose.

## The models and services

The three LLM agents call an OpenAI-compatible endpoint. By default that is a local, deterministic stub
(`exam_grader/stub_llm.py`), so runs repeat exactly. The rubric API, sandbox and similarity API are stubs in
`exam_grader/tools.py`. To try a real model, export `LLM_BASE_URL`, `LLM_MODEL` and `LLM_API_KEY` before both
`record.sh` and `diagnose.sh` (the key is sent as a header and never printed). The checks are written for the stub's
wording, so a real model may need them loosened.

## Limits

- Sherlock is installed from the repo path above; it is not packaged yet.
- Fan-in uses plain edges from the last branch rather than LangGraph's list-edge joins, which Sherlock cannot fork yet
  (see the comment in `exam_grader/graph.py`).
- The sandbox stub `exec`s student code in-process. Never do that with real submissions.
