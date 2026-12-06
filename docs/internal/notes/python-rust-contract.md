> **Working note (tier 3). Not authoritative.** It may be stale or wrong. Facts come from the code and from docs/eval. Never cite this file in anything submitted to the university.

# The contract between the Python engine and the Rust app

## The rule

- **Python owns everything that runs inside or next to the user's app:** record, replay, checks, diagnosis. Code: `python/sherlock`, console script `sherlock-rec`.
- **Rust owns the command people type, the web server and GUI, and reading saved results.** Code: `crates/cli` (`sherlock`), `crates/api`, `crates/app-core`.
- **The only link:** Rust starts `sherlock-rec <verb> ...` as a subprocess (an argv list, never a shell) and reads JSON: the diagnosis file, `--progress` lines on stderr, the stdout of `outcomes` and `intake`, and the exit code.
- Rust never imports Python. Python never calls Rust. Nothing else is shared: no ports, no database, no environment protocol.

`sherlock rec`, `test`, `why` and `check` are thin: they build an argv and run `sherlock-rec`. `sherlock-rec` is found by `--sherlock-rec`, then the env var `SHERLOCK_REC`, then `PATH`.

## Verbs Rust runs

Argv builders live in `crates/app-core/src/runner.rs` (`Project`, `diagnose_argv`, `intake_argv`, `outcomes_argv`). Free text is one argv element, never parsed by a shell.

| Verb | Who runs it | Argv (after `sherlock-rec`) | Output Rust reads |
|---|---|---|---|
| `diagnose` | server's Run button, `sherlock why` | `diagnose --progress --thread-id FAILED --good-run GOOD --url LANGGRAPH_URL --cassette <project>/.sherlock/cassette.db -c CHECK --out SHERLOCK_DIR [--node-map MAP]` | the diagnosis file; progress lines on stderr |
| `outcomes` | server's runs list | `outcomes --graph-id G -c CHECK --url LANGGRAPH_URL --limit N [--thread-id ID]` | stdout: JSON array |
| `intake` | server's "Wrong" button | `intake --thread-id ID --dir SHERLOCK_DIR [--expected TEXT] [--note TEXT]` | stdout: JSON object (also saved as a file) |
| `run` | `sherlock rec`, `sherlock test` | `run [--replay] [--cassette PATH] <command...>` | none; stdio passes through, exit code is the command's |
| `check` | `sherlock check` | whatever the user typed after `check` | none; stdio passes through |

`sherlock why` without `--good-run` passes `--discover-good` instead of `--good-run GOOD`: the engine finds a passing run of the same input itself (choosing the reference is a diagnosis decision). If none qualifies it abstains with `no_known_good` (exit 75) and `why` adds a line saying how to name one.

`diagnose` also prints the artifact on stdout, but Rust ignores that and reads the file.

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
| `<project>/checks/<graph_id>.yaml`, else `<project>/sherlock.yaml` | the user | `sherlock-rec`; Rust only picks the path |
| `<project>/checks/<graph_id>.node-map.json` | the user, optional | `sherlock-rec` |
| `<sherlock-dir>/diagnoses/<thread_id>.json` | `diagnose` | Rust (`app-core/src/diagnosis.rs`): `sherlock list`, `show`, the web app |
| `<sherlock-dir>/intake/<thread_id>.json` | `intake` | `diagnose`; Rust reads only its `kind` |

`<sherlock-dir>` is `--sherlock-dir` for `serve`, `list` and `show`, `--out` for `why`. Default `.sherlock`.

## Data shapes, and the tests that hold them

JSON Schema (draft 2020-12) and real samples live in `contract/` at the repo root:

- `diagnosis.schema.json`, `progress-event.schema.json`, `outcomes.schema.json`, `intake.schema.json`
- `samples/`: real output (diagnoses from the demo, outcomes from the demo lab, progress from a real diagnose run, trimmed)

Both suites read those same files:

- Python, `python/sherlock/tests/test_contract.py`: real engine output validates against the schemas.
- Rust, `crates/app-core/tests/contract.rs` and `contract` tests in `crates/api/src/summary.rs`: every sample parses with the code the app really uses.

Change what Python writes: update the schema and a sample in the same commit, or one of the two suites fails. The diagnosis `schema` number is 1 and additive; Rust refuses any other number.

## Not part of the contract

The cassette format, the replay server, G1/G3 internals, and every field Rust does not read. Rust keeps the raw artifact as JSON and shows unknown fields untouched.
