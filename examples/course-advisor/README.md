# Course advisor: a registration assistant made of 14 agents

A student writes, in plain words, what they want to study ("AI, databases and software engineering, no Friday classes").
A team of 14 agents answers with a registration plan: which courses, which sections, how many credit hours, what it
costs and whether a scholarship applies. Three of the agents are language-model calls; the rest read the university's
systems or apply university policy in plain code.

This is the kind of project an AI engineer maintains. When a plan comes out wrong on Monday, fourteen agents touched it
and nothing crashed. **Sherlock tells you which agent broke it.** It replays the recorded runs offline (no model calls,
no university calls), puts one agent's known-good behaviour back at a time, and names the smallest set of agents whose
repair fixes the plan. When the evidence is not enough it says "cannot say" instead of guessing.

Everything runs on your machine. A small stand-in for the university and a small stand-in for the language model start
inside the app, so there is no account, key or network call.

## The team

```
request_reader* -> student_records -> catalog -> advisor* -> writer* -> prereq_checker -> credit_limit
  -> plan_assembler -> timetable -> section_picker -> clash_checker -> fee_calculator -> scholarship -> formatter
```

`*` calls a language model. `student_records`, `catalog`, `timetable` and `fee_calculator` call the university. The rest
are plain code. Every setting an agent has (which API version it calls, which credit table it applies, ...) is one
plain-named line in `config.yaml`; the agent reads it from the run context, so Sherlock can put a setting back too.

`formatter` ends every plan with one `AUDIT` line that recomputes the properties worth checking from the plan itself
(not over the credit limit, no clashes, fees at the university rate, ...). `sherlock.yaml` lists those rules, each with
a plain-English comment.

## Run it

You need Python 3.12, git, [VS Code](https://code.visualstudio.com/), and Sherlock installed (follow the install step
of the Sherlock repository; afterwards `sherlock --help` works in a new terminal).

**Windows (PowerShell)**, from this folder:

```powershell
python demo.py init $HOME\sherlock-demo\course-advisor    # a git project with a believable history
cd $HOME\sherlock-demo\course-advisor
uv venv --python 3.12 .venv
.venv\Scripts\Activate.ps1                                 # if blocked: Set-ExecutionPolicy -Scope Process RemoteSigned
uv pip install -e .
code .                                                     # open it in VS Code; use its terminal from here on
```

**macOS (Terminal)**, from this folder:

```sh
python3 demo.py init ~/sherlock-demo/course-advisor
cd ~/sherlock-demo/course-advisor
python3.12 -m venv .venv && source .venv/bin/activate
pip install -e .
code .
```

Then, in the project folder with the environment active (the same on both systems):

```
sherlock test             # run the 10 student tests: all pass (about half a minute)
sherlock accept           # keep today's plans as the expected answers
python demo.py stories    # the stories you can play, in plain words
python demo.py break fees-v2-4
sherlock test             # now the tests fail
sherlock ui               # open the failed test and choose "Find the cause"
python demo.py reset      # back to the last good commit, ready for the next story
```

`demo.py break` makes a real edit and commits it like an engineer would (look at the commit in VS Code's Source Control
panel). `DEMO.md` is the presenter script for each story.

`langgraph dev` alone also runs the whole app, stand-ins included, for example to try it in LangGraph Studio.

## The stories

| Story | What an engineer or the outside world changes | What Sherlock says |
|---|---|---|
| `fees-v2-4` | a setting: the university's fees service moved to API v2.4 | `fee_calculator` |
| `limits-joint` | two settings together: the old credit table and no trimming | `credit_limit` and `plan_assembler` together |
| `scholarship-cutoff` | a code change in one agent | `scholarship` |
| `timetable-cancelled` | nothing in our code: the timetable service lists a cancelled section | `timetable` |
| `friday-either` | two settings that only fail together | either `section_picker` or `timetable` |
| `upstream-moved` | a reworded prompt and a new transcript API in one release | cannot say, and why |

`python e2e.py` plays every story in a throwaway folder and checks that Sherlock names the expected agent(s). It needs
this example's dependencies and Sherlock importable in the active environment (`python -m sherlock`), and deletes
everything it makes.

## Settings

| Environment variable | Default | What |
|---|---|---|
| `UNIVERSITY_API_PORT` | 7101 | port of the stand-in university |
| `LLM_STUB_PORT` | 7102 | port of the stand-in language model |
| `UNIVERSITY_API_URL`, `ADVISOR_LLM_BASE_URL` | unset | use a real university service or an OpenAI-compatible model instead (the stand-in is then not started) |

Keep the ports the same for recording and replay: the port is part of every recorded request.

## Limits

- The stand-ins are deterministic and the data is made up. A real model may word things differently, so Sherlock
  replays the recorded runs, never a fresh model answer.
- Putting a setting back works through `config.yaml`. A wrong line of code is found by putting back that agent's
  answer from a passing run (Sherlock's behaviour swap) instead.
- A diagnosis needs a passing run of the same test recorded earlier, so run `sherlock test` before you break anything.
