> **Working note (tier 3). Not authoritative.** It may be stale or wrong. Facts come from the code and from docs/eval. Never cite this file in anything submitted to the university.

# The contract between the Python engine and the Rust app

## The rule

- **Python owns everything that runs inside or next to the user's app:** record, replay, checks, diagnosis. Code: `python/sherlock`, console script `sherlock-rec`.
- **Rust owns the command people type, the web server and GUI, and reading saved results.** Code: `crates/cli` (`sherlock`), `crates/api`, `crates/app-core`.
- **The only link:** Rust starts `sherlock-rec <verb> ...` as a subprocess (an argv list, never a shell) and reads JSON: the diagnosis file, `--progress` lines on stderr, the stdout of `outcomes` and `intake`, and the exit code.
- Rust never imports Python. Python never calls Rust. Nothing else is shared: no ports, no database, no environment protocol.

`sherlock rec`, `test`, `accept`, `why` and `check` are thin (`sherlock init` is Rust only: it writes the starter files, no engine call): they build an argv and run `sherlock-rec`. `sherlock-rec` is found by `--sherlock-rec`, then the env var `SHERLOCK_REC`, then `PATH`.

## Verbs Rust runs

Argv builders live in `crates/app-core/src/runner.rs` (`Project`, `diagnose_argv`, `intake_argv`, `outcomes_argv`). Free text is one argv element, never parsed by a shell.

| Verb | Who runs it | Argv (after `sherlock-rec`) | Output Rust reads |
|---|---|---|---|
| `diagnose` | server's Run button, `sherlock why` | `diagnose --progress --thread-id FAILED --good-run GOOD --url LANGGRAPH_URL --cassette <project>/.sherlock/cassette.db -c CHECK --out SHERLOCK_DIR [--node-map MAP] [--operator context\|output]` | the diagnosis file; progress lines on stderr |
| `outcomes` | server's runs list | `outcomes --graph-id G -c CHECK --url LANGGRAPH_URL --limit N [--thread-id ID]` | stdout: JSON array |
| `calls` | server's `GET /api/runs/{id}/calls` | `calls --thread-id ID --cassette <project>/.sherlock/cassette.db [--against GOOD_ID]` | stdout: JSON object (`calls.schema.json`) |
| `intake` | server's "Wrong" button | `intake --thread-id ID --dir SHERLOCK_DIR [--expected TEXT] [--note TEXT]` | stdout: JSON object (also saved as a file) |
| `test` | `sherlock test` (tests file), server's `POST /api/tests/run` | `test --inputs FILE [--graph G] [--project DIR] [-c CHECK] [--progress]` | stdout: JSON (`test-summary.schema.json`, also saved as `.sherlock/tests/<session>.json`); `--progress` lines on stderr (`test-progress-event.schema.json`): one `{"event":"node","index","total","id","thread_id","node"}` as each agent of a test finishes (in graph order), then the `test` line for it. A server that cannot stream sends no `node` lines, only `test` lines. Exit 0 all pass, 100 some fail, 1 error, 2 unusable inputs file (line-numbered messages on stderr) |
| `rules` | the web app's Checks page | `rules [--project DIR] [-c CHECK]` | stdout: JSON (`rules.schema.json`): `file` (relative to the project), `output_key`, and `rules`, each assertion as written plus `note`, the YAML comment on its line or null. The check file is found like `test` does (`-c`, else `sherlock.yaml` upward from the project). Exit 0; 2 no check file (message on stderr); 1 unusable file |
| `prune` | the web app's Storage page | `prune --older-than-days N [--dry-run] [--force] [--project DIR]` | stdout: JSON (`prune.schema.json`). Deletes recordings from `<project>/.sherlock/cassette.db` only, never threads on the LangGraph server (`"threads": "not touched"`). Keeps every run that is a test id's newest passing run (`.sherlock/tests/*.json`) or that a saved diagnosis names (`.sherlock/diagnoses/*.json`), at any age; they replay as before. Runs recorded in a session with no `.sherlock/tests/` summary (pytest, `sherlock rec`) have an unknown baseline status: when any would go, the JSON gets `unprotected: {runs, reason}`, and a real delete without `--force` deletes nothing and exits 2. Vacuums after a real run. Exit 0; 1 no cassette or an unreadable saved result (nothing deleted); 2 bad argument or a refused delete |
| `accept` | `sherlock accept`, server's `POST /api/tests/accept` | `accept --session S [--ids a,b] [--inputs FILE] [--project DIR]` | stdout: JSON (`test-accept.schema.json`); rewrites FILE, adding `expected` to the named tests |
| `run` | `sherlock rec`, `sherlock test` (pytest) | `run [--replay \| --append] [--cassette PATH] <command...>` | none; stdio passes through, exit code is the command's |
| `check` | `sherlock check` | whatever the user typed after `check` | none; stdio passes through |

`sherlock why` without `--good-run` passes `--discover-good` instead of `--good-run GOOD`: the engine finds a passing run of the same input itself (choosing the reference is a diagnosis decision). If none qualifies it abstains with `no_known_good` (exit 75) and `why` adds a line saying how to name one.

`--operator` comes from `sherlock why --operator` or the `operator` field of `POST /api/diagnose`; without it the engine uses `auto`: the `context` operator first, and when that ends `no_candidates` (no run setting differs between the failed and the passing run) the `output` operator on the same pair. `context` and `output` by name are never second-guessed. The artifact records the operator that gave the result at the top level and on every trial (`operator`, additive; absent in older files means `context`) and, equal to the top-level one, as `operator_used` (the UI banner reads it: settings put back, or what it returned in the passing run). A progress line `{"event":"operator","operator":"output","why":...}` marks the fallback.

**Run settings.** `sherlock.yaml` may say `context_file: config.yaml` (relative to the project; a YAML or JSON mapping). `sherlock-rec test` sends it as the LangGraph run `context` on every run, with the test line's own `"context": {...}` merged over it, key by key. It is recorded like any run context, so editing the file and re-running `test` gives runs the `context` operator can diagnose. `rules` prints it as `context_file` when set.

**The app starts itself.** `sherlock ui` and `sherlock why` run from a project folder (the nearest `langgraph.json`) with no `--langgraph-url` start the app as `sherlock-rec run --replay --cassette <project>/.sherlock/cassette.db --app-port <free port>` (the engine finds `langgraph` as `test` does), with the environment they were started with, and stop it on exit. `sherlock-rec test` starts its own recording server on a free port. The web server keeps the replay app up while a recording exists, steps it aside while a web-started test run goes, and restarts it when a test run has finished. Process handling is `app_core::appproc`: own process group, Ctrl-C to the group (`CTRL_BREAK_EVENT` on Windows), then a kill of the whole tree (`taskkill /T` on Windows). No shell anywhere. `sherlock-rec test` claims its free port with a file under the system temp folder (`sherlock-ports/<port>`, released at the end) so two overlapping runs never share one.

**Replay serves the run being replayed.** An identical request recorded more than once (an outside service that answered differently in the failed and the passing run) is answered from the run being replayed: each trial row in the cassette names the failed run, the passing run and the restored nodes (`trials.failed_thread`, `good_thread`, `restore`); inside a trial the failed run's own recording is served first, the passing run's for a node being restored, and the oldest recording of the request only when neither made it. Outside a trial the run the call is made in comes first. Cassettes written before the columns still open.

**Compatibility limit.** The recorder does not start under `langgraph-api` 0.19 (the Go core). Pin `langgraph-api<0.17` in the app's dependencies, as the examples do.

`test` starts the app itself (`langgraph dev` under `run --append`, a free port, a new session) and tags each run's thread `{"sherlock_test": id}`; `diagnose --discover-good` pairs a failed run with passing runs of the same `sherlock_test` across all threads, and falls back to the newest same-graph runs when none of those can serve. The test file format is `test-inputs.schema.json`. Each test is run with `POST /threads/{id}/runs/stream` (`stream_mode: ["updates"]`); the summary and outcomes are the same as with `runs/wait`, which is the fallback when streaming fails.

`diagnose` also prints the artifact on stdout, but Rust ignores that and reads the file.

**Why `calls` is a verb and Rust does not open the cassette.** The "reading saved results" rule covers files Python writes *for* Rust (diagnoses). The cassette is Python's working store (format not in the contract, see below), and turning its request and response bytes into a model name, messages, a reply and a diff needs the same parsing the engine uses. So Python reads it and prints JSON; Rust passes that through unchanged (it refuses a `schema` other than 1). Rust has no SQLite dependency and never sees a cassette column.

**What the cassette keeps per call** (so `calls` can say who made it): `thread_id`, `node`, `step`, `task_id`, `checkpoint_ns`, `graph_id`, all read from LangGraph's runnable config at call time (NULL outside a node, and in cassettes recorded before this existed), and `session`. A session is one `sherlock-rec run` in record mode; it stores the project's git commit and dirty flag (`sessions`) and each graph node's source, file and lines (`node_code`, source text once per hash in `code`). Recording replaces the cassette unless `run --append` is given; `--append` keeps the old calls and adds a new session, so a passing run recorded earlier can be compared with a failing one recorded later. Replay matching hashes the request only, so none of this changes what replay serves (first recorded call that matches wins, across sessions).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | success: `diagnose` found a cause, `check` passed, `run` command succeeded (otherwise the command's own code) |
| 100 | `check` failed (the output does not meet the check) |
| 1 | infrastructure error: bad input, server unreachable, file unreadable. The last stderr line says why |
| 75 | "cannot say": `diagnose` abstained, or `run --replay` met a call that was never recorded. Not an error |
| 2 | usage error (bad flags; argparse) |

The job board treats 0 and 75 as a finished diagnosis only when a `done` event arrived too. Anything else is a failed job.

## Where files live

| File | Written by | Read by |
|---|---|---|
| `<project>/.sherlock/cassette.db` | `sherlock-rec run` | `sherlock-rec` only (Rust only checks it exists) |
| the check: first that exists of `<project>/checks/<graph_id>.yaml`, `<project>/checks/sherlock.yaml`, `<project>/sherlock.yaml` | the user | `sherlock-rec`; Rust only picks the path |
| the node map: first that exists of `<project>/checks/<graph_id>.node-map.{json,yaml,yml}`, `<project>/checks/node-map.{json,yaml,yml}`, `<project>/node-map.{json,yaml,yml}` | the user, optional | `sherlock-rec`; Rust picks the path and passes `--node-map` whenever one exists (the server and `sherlock why` alike) |
| `<project>/tests/inputs.jsonl` | `sherlock init` (starter), the web import, `sherlock-rec accept` | `sherlock-rec test`; Rust counts tests and `expected` for the setup screens |
| `<sherlock-dir>/diagnoses/<thread_id>.json` | `diagnose` | Rust (`app-core/src/diagnosis.rs`): `sherlock list`, `show`, the web app |
| `<sherlock-dir>/intake/<thread_id>.json` | `intake` | `diagnose`; Rust reads only its `kind` |

`<sherlock-dir>` is `--sherlock-dir` for `serve`, `list` and `show`, `--out` for `why`. Default `.sherlock`.

## Data shapes, and the tests that hold them

JSON Schema (draft 2020-12) and real samples live in `contract/` at the repo root:

- `diagnosis.schema.json`, `progress-event.schema.json`, `outcomes.schema.json`, `intake.schema.json`, `calls.schema.json`
- `samples/`: real output (diagnoses from the demo, outcomes from the demo lab, progress from a real diagnose run, trimmed)

Both suites read those same files:

- Python, `python/sherlock/tests/test_contract.py`: real engine output validates against the schemas.
- Rust, `crates/app-core/tests/contract.rs` and `contract` tests in `crates/api/src/summary.rs`: every sample parses with the code the app really uses.

Change what Python writes: update the schema and a sample in the same commit, or one of the two suites fails. The diagnosis `schema` number is 1 and additive; Rust refuses any other number.

## Not part of the contract

The cassette format, the replay server, G1/G3 internals, and every field Rust does not read. Rust keeps the raw artifact as JSON and shows unknown fields untouched.
