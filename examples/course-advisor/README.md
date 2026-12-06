# Course advisor: find the broken agent

A student writes what they want to study. A team of 14 agents (three of them language-model calls) returns a registration plan: courses, sections, credit limit, tuition and scholarship. In this example you break the team in seven ways, one at a time, and ask Sherlock which agent is to blame.

Everything runs on your machine. A small stand-in for the university and a small stand-in for the model are included, so there is no account, key or network call.

## The team

```
request_reader* -> student_records -> catalog -> advisor* -> writer* -> prereq_checker -> credit_limit
  -> plan_assembler -> timetable -> section_picker -> clash_checker -> fee_calculator -> scholarship -> formatter
```

`*` calls a language model. `student_records`, `catalog`, `timetable` and `fee_calculator` call the university. The rest are plain code.

Each agent reads its own setting from the run context (`course_advisor/state.py`): the API version it calls, the catalog edition, the credit-limit table and so on. A wrong setting is a broken agent. Sherlock restores a setting through the same context.

`formatter` ends every answer with one `AUDIT` line that recomputes the properties worth checking from the plan itself. `sherlock.yaml` is plain text assertions on that line.

## The ten tests and the seven bugs

`tests/cases.py` has ten students and what each asks for. With every setting right, all ten pass. Each file in `bugs/` changes settings on top of `bugs/good.json`:

| Bug | What is wrong | Tests it breaks | What Sherlock should say |
|---|---|---|---|
| `fee` | Fees API v2.4 returns the price of one credit hour; the agent expects the whole course (plus a harmless change to the writer's tone) | all ten | `fee_calculator` |
| `limits-single` | The 2019 credit-limit table lets a student on probation take 18 credits | Omar | `credit_limit` |
| `limits-joint` | That table, and the assembler stops trimming to the cap | Omar | `credit_limit` and `plan_assembler` together; neither alone |
| `clash` | A June draft timetable still lists a cancelled section | Ayesha, Omar, Sana | `timetable` |
| `scholarship` | The old rule pays the scholarship from GPA 3.0 | five students | `scholarship` |
| `friday` | The picker ignores "no Friday classes" | Hamza | `section_picker` |
| `upstream` | The transcript API moved transfer credits, and an old catalog edition is used | five students | cannot say |

The last one is on purpose. Both broken agents sit before the language model, so each one changes what the model is asked. Restoring only one gives a question that was never recorded, and Sherlock never calls a model to find out. It reports that restoring both fixes the run, and that it could not prove either alone is not enough.

## Run it

You need Python 3.12 and [uv](https://docs.astral.sh/uv/). From the Sherlock repository root:

```sh
uv build --wheel python/sherlock -o /tmp/sherlock-wheel      # 1. build the Sherlock package
cd examples/course-advisor
uv venv --python 3.12 .venv && . .venv/bin/activate
uv pip install /tmp/sherlock-wheel/sherlock-*.whl -e .     #    installs langgraph, pytest and `sherlock-rec`

bash scripts/record-good.sh              # 2. start the advisor under the recorder, run the ten tests: all pass
bash scripts/break-it.sh fee             # 3. plant a bug, run the same tests: some fail
bash scripts/diagnose.sh fee             # 4. ask which agent broke the run
bash scripts/stop.sh                     #    stop everything
```

Run `break-it.sh` for as many bugs as you like before step 4: every run lands on the same recording. `diagnose.sh` then restarts the app in replay mode and stops the stand-ins, so the diagnosis cannot reach a model or the university even by accident.

## The web app

`bash scripts/ui.sh` starts the stand-ins and `sherlock ui` for this folder (`sherlock` on your `PATH`, or `SHERLOCK=/path/to/sherlock`); open http://127.0.0.1:3200 and choose "Connect my app". Setup finds the app, the ten tests and the rules, runs the tests, and opens the pipeline. Ctrl-C stops everything.
To plant a bug while it is open, run `bash scripts/break-it.sh good` once (a passing run with the settings written out, which a diagnosis compares with), then `bash scripts/break-it.sh fee` or any other bug, from a second terminal. Each is a session in the web app; open a failed test and choose "Find the cause".
Ports: `SHERLOCK_PORT` (default 3200) and the three above. It listens on 127.0.0.1 only: the run buttons refuse other interfaces, so use `ssh -L` from another machine.

`bash scripts/e2e.sh` does all of it in a temporary folder outside the repository, checks the table above, and deletes what it made.

Ports 3201, 3211 and 3212 are used by default. If one is taken, the scripts say so; set `APP_PORT`, `LLM_STUB_PORT` or `UNIVERSITY_API_PORT`.

## What `diagnose.sh` runs

```sh
sherlock-rec diagnose --thread-id <the failed run> --good-run <the passing run of the same test> \
  -c sherlock.yaml --node-map checks/node-map.yaml --url http://127.0.0.1:3201
```

- `--good-run` names the passing run of the same test. `tests/harness.py` writes every run's thread id to `.sherlock/runs.jsonl`, and `scripts/pick_runs.py` looks them up. The alternative, `--discover-good`, only looks at the ten newest runs of the graph, and the passing run of a test is often older than that.
- `checks/node-map.yaml` says which agent two settings belong to. The other seven are named after their agent (`credit_limit_table` belongs to `credit_limit`).
- The result is written to `.sherlock/diagnoses/<thread>.json`.

## To use your own model

Set `ADVISOR_LLM_BASE_URL` to any OpenAI-compatible URL (ending in `/v1`) before step 2; the scripts then do not start the stand-in. A real model may word things differently, so the recorded runs, not the stub's answers, are what the diagnosis replays.

## Limits

- Restoration works through the run context only. A bug that is not a setting (a wrong line of code) cannot be put right this way.
- The stand-ins are deterministic and the data is made up.
- The tests call the advisor over HTTP with `durability: sync`, so each run keeps the checkpoints Sherlock needs.
