# Exam grader: eleven agents that mark a programming exam

A student hands in an exam: two coding questions and two written answers. A team of 11 agents marks it and returns the
marks per question, a late penalty, a plagiarism check, a total out of 100 and two sentences of feedback for the student.
Three of the agents are language-model calls, three call course services (the rubric, a code sandbox, a similarity
checker), and the rest are plain code.

This is the kind of project an AI engineer maintains. When a student writes "my total is one mark lower than the
spreadsheet says", eleven agents touched her submission and nothing crashed. **Sherlock tells you which agent changed
her mark.** It replays the recorded runs offline (no model calls, no service calls), puts one agent's known-good
behaviour back at a time, and names the smallest set of agents whose repair makes the report correct again. When the
evidence is not enough it says "cannot say" instead of guessing.

Everything runs on your machine. Small stand-ins for the course services and for the grading model start inside the app,
so there is no account, key or network call.

## The team

| # | Agent | Kind | What it does |
|---|---|---|---|
| 1 | `submission_reader` | language model | copies each answer out of the student's file |
| 2 | `rubric_reader` | course service | asks the rubric service for the questions, weights and deadline |
| 3 | `question_splitter` | code | sorts answers into code and written |
| 4 | `code_runner` | course service | runs the test cases in a sandbox |
| 5 | `test_scorer` | code | turns test results into points, with or without partial credit |
| 6 | `answer_grader` | language model | marks written answers against the rubric criteria |
| 7 | `plagiarism_checker` | course service | asks the similarity service; a flag holds the marks |
| 8 | `late_penalty` | code | days late to penalty percentage |
| 9 | `mark_aggregator` | code | weights, penalty, rounding, caps |
| 10 | `feedback_writer` | language model | two sentences for the student |
| 11 | `formatter` | code | the final report |

Every setting an agent has (the sandbox timeout, how strict the grader is, the late-penalty policy, ...) is one
plain-named line in `config.yaml`; the agent reads it from the run context, so Sherlock can put a setting back too.
`sherlock.yaml` lists the rules a good report follows, each with a plain-English comment.

## Run it

You need Python 3.12, git, [VS Code](https://code.visualstudio.com/), and Sherlock installed (follow the install step
of the Sherlock repository; afterwards `sherlock --help` works in a new terminal).

**Windows (PowerShell)**, from this folder:

```powershell
python demo.py init $HOME\sherlock-demo\exam-grader       # a git project with a believable history
cd $HOME\sherlock-demo\exam-grader
uv venv --python 3.12 .venv
.venv\Scripts\Activate.ps1                                 # if blocked: Set-ExecutionPolicy -Scope Process RemoteSigned
uv pip install -e .
code .                                                     # open it in VS Code; use its terminal from here on
```

**macOS (Terminal)**, from this folder:

```sh
python3 demo.py init ~/sherlock-demo/exam-grader
cd ~/sherlock-demo/exam-grader
python3.12 -m venv .venv && source .venv/bin/activate
pip install -e .
code .
```

Then, in the project folder with the environment active (the same on both systems):

```
sherlock test             # grade the 8 students: all pass (about half a minute)
sherlock accept           # keep today's reports as the expected answers
python demo.py stories    # the stories you can play, in plain words
python demo.py break strict-grader
sherlock test             # now a test fails
sherlock ui               # open the failed test and choose "Find the cause"
python demo.py reset      # back to the last good commit, ready for the next story
```

`demo.py break` makes a real edit and commits it like an engineer would (look at the commit in VS Code's Source Control
panel). `DEMO.md` is the presenter script for each story.

`langgraph dev` alone also runs the whole app, stand-ins included, for example to try it in LangGraph Studio.

## The stories

| Story | What an engineer or the outside world changes | What Sherlock says |
|---|---|---|
| `strict-grader` | a setting: the written-answer grader is told to be strict | `answer_grader` |
| `weights-and-late` | two settings together: last year's weights and a harsher late policy | `late_penalty` and `rubric_reader` together |
| `late-cap-removed` | a code change in one agent | `late_penalty` |
| `rubric-weights-changed` | nothing in our code: the rubric service returns different weights | `rubric_reader` |
| `slow-sandbox` | two settings changed, only one does harm | `code_runner` |
| `feedback-and-plagiarism` | a lower plagiarism threshold and terse feedback | cannot say, and why |

`python e2e.py` plays every story in a throwaway folder and checks that Sherlock names the expected agent(s). It needs
this example's dependencies and Sherlock importable in the active environment (`python -m sherlock`), and deletes
everything it makes.

## Settings

| Environment variable | Default | What |
|---|---|---|
| `EXAM_SERVICES_PORT` | 7201 | port of the stand-in rubric, sandbox and similarity services |
| `LLM_STUB_PORT` | 7202 | port of the stand-in grading model |
| `EXAM_SERVICES_URL` | unset | use real course services instead (the stand-in is then not started) |
| `LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY` | unset | use a real OpenAI-compatible model instead (the key is sent as a header and never printed) |

Keep the ports the same for recording and replay: the port is part of every recorded request.

## Limits

- The stand-ins are deterministic and the data is made up. A real model may word things differently, so Sherlock
  replays the recorded runs, never a fresh model answer.
- The sandbox stand-in `exec`s student code in-process. Never do that with real submissions.
- Fan-in uses plain edges from the branch that finishes last, not LangGraph's list-edge joins, which Sherlock cannot
  fork yet (see the comment in `exam_grader/graph.py`).
- A diagnosis needs a passing run of the same test recorded earlier, so run `sherlock test` before you break anything.
