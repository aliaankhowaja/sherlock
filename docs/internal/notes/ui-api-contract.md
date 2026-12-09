> **Working note (tier 3). Not authoritative.** It may be stale or wrong. Facts come from the code and from docs/eval. Never cite this file in anything submitted to the university.

# Web API (contract for the UI)

`sherlock serve [--project DIR] [--sherlock-rec PATH] [--sherlock-dir DIR] [--langgraph-url URL] [--app-command CMD]`. Same-origin `/api/*`,
JSON. Errors are `{"error": "plain words"}` with 400 (bad input/id), 403 (refused by the guard), 404, 409 (busy),
422 (invalid artifact / project incomplete), 502 (LangGraph failed), 503 (run button off). Ids: `[A-Za-z0-9._-]`,
at most 64, no leading `.`/`-`. Views over checkpoints and graphs need the LangGraph source (400 on LangSmith).

Read endpoints:

- `GET /api/info` -> `{source, url, sherlock_dir, token, run: {enabled, project, program, running_job}}`.
  `token` is random per `serve` process; send it back as `X-Sherlock-Token` on `POST`.
- `GET /api/teams` -> `[{assistant_id, graph_id, name}]`; `GET /api/runs?assistant_id=&limit=&offset=` ->
  `[{thread_id, status, assistant_id, created_at, metadata}]` (`metadata.sherlock_fork_of` = Sherlock's own trial run);
  `GET /api/logs?thread_id=` -> `{thread_id, events: [{checkpoint_id, step, node, writes, error, run_id, created_at}]}`.
- `GET /api/runs/summary?assistant_id=&thread_id=&limit=` (limit default 200, max 1000) -> the runs list in one request,
  newest first as LangGraph returns them, Sherlock's own forks left out (LangGraph source only, else 400). The server
  pages past forks, so `limit` counts real runs and the check covers the same `limit` runs per team. With `thread_id`
  it returns just that run, whatever its age (404 if the server has no such thread; 400 for a bad id):
  `[{thread_id, assistant_id, graph_id, created_at, status, input: {key: value}, outcome, output_key, marked_wrong, failed: [string]}]`.
  `input` = what the run was started with (writes of its `__start__` task, values size-capped like `/steps`; one history
  call per run, server side, 8 at a time). `outcome` = `"pass" | "fail" | "error" | "no_output"`, `output_key` = the state
  key the team's check reads, and `failed` = the failed assertions' reasons, from `sherlock-rec outcomes` (one process
  per team, 30 s cap); `null` / `[]` when the run button is off, the team has no check file, or that command fails.
  `marked_wrong` = the kind of the run's intake record (`"wrong" | "expected" | "check"`), `null` when it was not marked
  wrong. Diagnoses are not joined: read `/api/diagnoses`.
- Sessions, agent stats, overview (LangGraph source only, else 400; all `GET`, read-only). Each reads the newest 200 runs
  (`/api/runs/summary` rows, so outcomes need the run button on; without them runs count but are neither passed nor failed).
  Schemas: `contract/sessions.schema.json` (the file line), `contract/api-sessions.schema.json`,
  `contract/api-session.schema.json`, `contract/api-agents-stats.schema.json`, `contract/api-overview.schema.json`.
  - A *session* is one line of `<sherlock_dir>/sessions.jsonl`, appended by `sherlock test` / `sherlock rec` when the command
    ends: `{id, command, started_at, finished_at, exit_code, cwd, git_sha}` (`git_sha` null outside git; the dir is
    `--sherlock-dir`, `$SHERLOCK_DIR`, else `.sherlock`). **Membership:** a run is in the session whose window
    `[started_at, finished_at]` holds the run's `created_at` (latest-started wins on overlap); runs in no window are in no session.
    Run times and session times must come from the same clock (same machine).
  - `GET /api/sessions?assistant_id=` -> newest first: `[{id, command, started_at, finished_at, exit_code, cwd, git_sha,
    runs, passed, failed, broke, fixed}]`. `passed` = outcome `pass`; `failed` = `fail`/`error`/`no_output`; unchecked runs
    are only in `runs`. **Broke / fixed:** a test input = `graph_id` + the run's input; its outcome in a session is its newest
    run's. It *broke* when it passed the last time an earlier session ran it and fails now; *fixed* is the reverse. Inputs
    not run before, or only unchecked, are not compared. So a `-k` subset session compares only what it ran.
  - `GET /api/sessions/{id}` -> `{session: <row above>, runs: [<runs/summary row>] (newest first), broke: [Change], fixed: [Change]}`,
    `Change = {thread_id, graph_id, input, previous_thread_id}` (404 unknown id).
  - `GET /api/agents/stats?assistant_id=` -> `{assistant_id, runs_sampled, agents: [{node, times_blamed, runs_seen, avg_duration_ms,
    last_blamed_at, flaky}]}`, most blamed first. `times_blamed` / `last_blamed_at` = found diagnoses (of the team's graphs) with the
    node in any minimal set, and their `created`. `runs_seen`, `avg_duration_ms` (mean step `duration_ms`, null if none) and `flaky`
    come from the steps of the newest 50 runs (`runs_sampled`; `__start__`/`__end__` left out). **Flaky** = in at least two steps the
    node received the same input state and returned different outputs (values the API cut short are never compared). A node blamed
    but not in the sampled runs is listed with `runs_seen` 0. `times_changed_as_result` is not offered: diagnosis artifacts do not
    keep the downstream outputs of a trial, so it cannot be derived honestly.
  - `GET /api/overview?assistant_id=` -> `{assistant_id, pass_rate: [{session_id, started_at, runs, passed, failed, pass_rate}]
    (last 12 sessions, oldest first; `pass_rate` = passed/(passed+failed), null when nothing was checked),
    top_blamed: [{node, times_blamed}] (5), recent_diagnoses: [diagnosis summary] (5, newest first)}`.
- `GET /api/runs/{thread_id}/steps` -> a recorded run replayed (`app_core::steps`):
  ```
  {thread_id, graph_id, assistant_id, note,          // note: e.g. graph unavailable -> no kinds, hand-offs by order
   final_state: {key: value},
   steps: [{index, step,                             // step = LangGraph superstep; -1 = run input; parallel nodes share it
            checkpoint_id, node, kind,               // kind: "deterministic" | "llm" | "tool" | null
            input: {key: value},                     // state the node received
            changed: [key],                          // keys just handed over (differ from the previous step)
            input_from: [{node, keys: [key]}],       // which upstream node last wrote which input key
            output: {key: value} | null,             // tasks[].result; becomes later steps' input
            error: string | null, started_at, finished_at, duration_ms,
            log: ["retriever received source=\"compliance_db\"", "retriever produced documents=[2 items] in 3 ms"]}],
   edges: [{source, target, keys: [key]}]}          // hand-offs seen (source ran in the step before target), on the topology
  ```
  Values are size-capped: strings over 400 chars cut (`... (+N chars)`), lists/maps over 20 items shortened
  (`"... (+N more)"`, key `"..."`).
- `GET /api/runs/{thread_id}/calls[?against=GOOD_THREAD_ID]` -> the run's recorded calls per node and each node's setup
  (`contract/calls.schema.json`; Python reads the cassette via `sherlock-rec calls`, the server passes the JSON through).
  `steps[]` = one per node run that made calls: `{step, checkpoint_step, node, occurrence, task_id, setup: {code: {file,
  lines, source_hash, source}, git_sha, git_dirty}, calls: [{kind, name, status, ok, duration_ms, headers, llm: {model,
  settings, messages, reply, tokens} | null, tool: {name, args, result} | null}], diff?}`. Join a step to `/steps` by
  `(node, checkpoint_step == step)`. `nodes{}` = setup of every node of the graph (also nodes with no calls). With
  `against`, each step has `diff: {matched, code_changed, git_changed, prompt_changed, model_changed, settings_changed,
  headers_changed, tools_changed, reply_changed}` (null = not recorded on one side) and the response has `node_diff{node:
  {code_changed, git_changed}}`. 404: no `--project` or no recording; 502: the engine failed.
- `GET /api/teams/{assistant_id}/graph` -> `GraphView` with no verdict (the pick step).
- `GET /api/diagnoses` -> `{dir, diagnoses: [summary], invalid: [{file, error}]}`; `GET /api/diagnoses/{thread_id}` ->
  `{summary: {thread_id, graph_id, created, status, reason_code, reason, minimal_sets, complete, trials_used, fewer_pct},
  nodes: [NodeVerdict], artifact}`.
- `GET /api/diagnoses/{thread_id}/graph` -> `GraphView` joined to that verdict:
  ```
  {nodes: [{id, role: "start"|"end"|"node", kind, status: "culprit"|"cleared"|"unverified"|"abstained"|null, reason,
            layer, row,                              // x = layer (column, left to right), y = row (may be fractional)
            verdict: NodeVerdict | null,             // {node, status, reason, sets, clues, trials: [n], restore, pruned,
                                                     //  tested, on_path}; restore = known-good context difference
            faults: [string]}],                      // run-context fault flags attributed to the node
   edges: [{source, target, conditional, back, on_path}], layers, rows, note, known_good_source}  // thread id
  ```

The run button (live diagnosis):

- `POST /api/diagnose`, headers `Content-Type: application/json` + `X-Sherlock-Token: <token>`, body
  `{assistant_id (alias team), failed_thread_id, good_thread_id, operator?}` -> 202 `{job_id, command}`. `operator` is
  `auto`, `context` or `output` (passed as `--operator`; absent keeps the engine default, `auto`; anything else is 422). In auto mode (below) the server starts the replay app first when it is down, so the request can take a few seconds. 400 when an id is
  malformed, the team or a run is not on the server's lists, a run is Sherlock's own trial, or failed == good;
  409 while another job runs; 422 when the project lacks the recording or the team's check; 503 when the button is off.
- `GET /api/jobs/{id}` (poll about once a second) -> `{id, graph_id, failed, good, command,
  state: "running"|"done"|"failed", events: [...], log: [string], exit_code, error, artifact_id, started_ms,
  finished_ms, kind: "diagnose"|"test", result}`. `kind` `test` = a run of the tests (see "First-run setup"):
  `graph_id`/`failed`/`good` are empty, `result` is the engine's `{session, results}`, `artifact_id` stays null. `done` = a verdict was written: open `GET /api/diagnoses/{artifact_id}` (and `/graph`). `failed` =
  no verdict; `error` says why. `GET /api/jobs` -> every kept job, newest first (find a running one after a reload).
- `events` are the `sherlock-rec diagnose --progress` JSON lines, each with `event` and `at_ms` (ms since start):
  `start {thread_id, graph_id, nodes_on_path, clues}`, `check {pass, failed: [reason]}`, `sources {sources: [...]}`,
  `plan {source, candidates, pruned: {node: why}, max_trials, max_size, exhaustive_trials}`, then per trial
  `trial_start {n, restored}`, `fork {restored, fork_node, fork_thread}`, `resume {fork_thread}`,
  `rerun {restored, fork_node, fork_thread, steps: [{node, step, restored, input, output, error}]}` (each node that
  ran again, oldest first; `restored` marks the nodes given known-good behaviour; capped like `/steps`),
  `trial {n, restored, verdict, label, reason, fork_node, fork_thread, elapsed_s, ...}`; always last
  `done {status: "found"|"abstain", reason_code, reason, minimal_sets, trials_used}`. Unknown events: ignore.
- Security (decided, see docs/internal/history/status-log.md decision log): `serve` refuses `--project` on a non-loopback `--host`; when the button
  is on, every request must carry a loopback `Host` (127.0.0.1, localhost, [::1]; port = serve's), so a DNS-rebound
  page cannot read the token; `POST` also needs the token, an `Origin` (when sent) of `http://` + loopback + port,
  and no `Sec-Fetch-Site: cross-site`. Only the fixed `sherlock-rec diagnose --progress` argv from `app_core::runner`
  is spawned (no shell), for ids the server lists; one job at a time; stopped after 15 minutes.
- Project layout (`--project DIR`, default `<sherlock-dir>/lab` or the parent of a project's `.sherlock`, whichever
  holds a recording): `DIR/.sherlock/cassette.db`, `DIR/checks/<graph_id>.yaml` (else `DIR/checks/sherlock.yaml`, else `DIR/sherlock.yaml`), optional node map
  (`DIR/checks/<graph_id>.node-map.{json,yaml,yml}`, else `DIR/checks/node-map.*`, else `DIR/node-map.*`; passed as `--node-map`); the verdict goes to `<sherlock-dir>/diagnoses/`. The live demo
  (`eval/live_demo.py OUTDIR`) writes exactly this: `sherlock serve --langgraph-url <SERVER> --sherlock-dir OUTDIR
  --sherlock-rec <python/sherlock/.venv/Scripts/sherlock-rec(.exe)>`.

## First-run setup (the setup screens)

All four need `serve --project DIR`, where DIR holds `langgraph.json` (or is under it). The directory comes only from
that flag, never from a request. The three `POST`s are guarded like `/api/diagnose` (loopback Host, token, Origin), answer
503 with the button off, and 409 while a job runs. Files, relative to DIR: `tests/inputs.jsonl`, `sherlock.yaml`.

- `GET /api/project` -> with the button off, `{enabled: false, dir: null}`; otherwise
  ```
  {enabled: true, dir,
   langgraph_json: {found, path, error},            // searched in DIR and its parents; error = unreadable JSON
   graphs: [{name, agents}],                        // names from langgraph.json (sorted), else the server's graph ids;
                                                    // agents = nodes of the drawn graph without start/end, null when
                                                    // the server is down or has no team for that graph
   langgraph_server: {url, reachable},              // reachable = POST /assistants/search answered
   check: {present, path, output_key},              // sherlock.yaml / sherlock.yml in DIR; output_key defaults to final_output
   inputs: {present, path, tests, with_expected},   // tests = lines with an id, with_expected = those with `expected`
   latest_session: {id, command, started_at, finished_at, exit_code, result: "pass"|"fail"|"error"} | null}
  ```
  `latest_session` is the newest `test` row of `<sherlock-dir>/sessions.jsonl`; `result` comes from the exit code (0, 100, other).
- `POST /api/tests/import` `{format: "jsonl"|"csv", text, replace?: false}` -> 200 `{added, total, path}`. Writes
  `tests/inputs.jsonl`: `replace` overwrites, otherwise it appends and refuses an id already there. Test line:
  `{"id" (id charset), "graph"?, "input": {...}, "expected"?}`. CSV: first row names the columns; `id`, an optional
  `expected` (empty cell = none), every other column becomes a string in `input`. Nothing is written unless every
  test is valid: 400 `{error, errors: [{line, message}]}` (1-based lines of the pasted text; at most 50), 413 when the
  text or the resulting file is over 5 MB, 409 while a job runs.
- `POST /api/tests/remove` `{ids}` -> 200 `{removed, total}`: drops those tests from `tests/inputs.jsonl`, other lines untouched. 404 naming ids that are
  not in the file (nothing removed), 409 while a job runs. `GET /api/project` `inputs.ids` lists every test id in file order.
- `POST /api/tests/run` `{graph?}` (body optional) -> 202 `{job_id, command}`; the command is
  `sherlock-rec test --inputs DIR/tests/inputs.jsonl --project DIR --progress [--graph G]`, run in DIR. Poll
  `GET /api/jobs/{job_id}` (kind `test`): progress lines that are JSON with `event` land in `events` (the rest in `log`);
  the engine's per-agent lines `{event: "node", index, total, id, thread_id, node}` arrive in `events` unchanged (next to
  the `test` events), so the page can light agents up live as the run goes. At most 2000
  events are kept per job; later ones are dropped (the final `result` is not affected);
  `done` = the engine printed its result, with exit 0 (all pass) or 100 (some fail) and `result` = `{session, results:
  [{id, graph, thread_id, outcome: pass|fail|error|unchecked, output}]}`; `failed` = anything else, `error` says why.
  A finished run is logged as a session (id = the engine's `session`) in `<sherlock-dir>/sessions.jsonl`.
  422 when `tests/inputs.jsonl` is missing or `graph` is not a valid name; 409 while a job runs.
- `POST /api/tests/accept` `{ids?}` (body optional; absent or empty = all) -> 200 `{command, session, accepted}`:
  runs `sherlock-rec accept --session S --inputs DIR/tests/inputs.jsonl [--ids a,b]`, with S = the latest `test` session
  and `accepted` = the engine's JSON (or its text). 422 when no test run exists yet or the engine refuses;
  400 for an id outside the id charset.

## Pages (rules, app server, export, recordings, trials)

Same guard as the run button: needs `serve --project DIR`; the `POST`s need the loopback Host, the token and a local Origin
(403 otherwise), and answer 503 with the button off. Engine failures are 502 with the engine's last line.

- `GET /api/rules[?graph=ID]` -> the engine's `sherlock-rec rules --project DIR [-c CHECK]` JSON, unchanged:
  `{file, output_key, rules: [{type, value, note}]}`. `graph` reads that team's `checks/<graph>.yaml` (else `checks/sherlock.yaml`, else `sherlock.yaml`).
  404 `{error}` when there is no check file or no `--project`; 400 for a bad `graph`.
- `GET /api/diagnoses/{id}/trials` -> `[{n, restored: [node], verdict, label, fork_node, fork_thread}]`, from the artifact's
  `trials[]` in trial order (`[]` when it has none; a field the artifact lacks is `null`). `fork_thread` is the run
  Sherlock forked on the LangGraph server for that trial; `GET /api/runs/{fork_thread}/steps` reads it like any run (same
  shape; the parent's steps up to the fork point are copied into it, and it has no `__start__` row). The server keeps
  the fork only while it keeps the thread; once the server no longer has it, `/steps` answers 502.
- `GET /api/runs/{id}/export` -> `{schema: 1, run, steps, calls, diagnosis}`, sent as a download
  (`Content-Disposition: attachment; filename="sherlock-run-<id>.json"`). `run` = the `/api/runs/summary` row, `steps` =
  `/api/runs/{id}/steps`, `calls` = `/api/runs/{id}/calls`, `diagnosis` = `/api/diagnoses/{id}`. A part that is missing is
  `null` (no recording or engine failure -> `calls`; never diagnosed -> `diagnosis`). 404 when the server has no such run,
  400 for a bad id or a LangSmith source.
- `GET /api/recordings` -> `{cassette: {path, bytes} | null, sessions: [<row of GET /api/sessions>]}`, sessions newest
  first. `cassette` is `null` without `--project` or before anything was recorded. If the LangGraph server cannot be read,
  the sessions still list, with 0 runs counted.
- `POST /api/recordings/prune` `{older_than_days: 1..36500, dry_run?: true, force?: false}` -> the engine's `sherlock-rec prune --older-than-days N
  [--dry-run] [--force] --project DIR` JSON, unchanged: `{dry_run, older_than_days, removed: {sessions, runs: [id], calls, bytes},
  kept: {baseline_runs: [id], diagnosed_runs: [id]}, threads: "not touched", unprotected?: {runs: [id], reason}}`. **`dry_run` left out means a dry run**:
  only `false` deletes. `unprotected` is present when some runs to delete were recorded in a session with no
  `sherlock test --inputs` summary (pytest, `sherlock rec`), so the engine cannot tell which are the passing runs the tests need;
  a real delete then fails (502, the engine's last line says nothing was deleted) unless `force: true`. The Recordings dialog shows
  `reason` and turns its button into "Delete anyway", which sends `force: true`. Guarded like `/api/diagnose`; 409 while a job runs; 400 for days outside the range; 502 if the engine fails.
- **App server control** (`serve [--app-command "CMD ARGS"]`). The server is the one at `--langgraph-url` (LangGraph source only).
  - `GET /api/app` -> `{state: "running"|"stopped"|"starting", url, started_by_sherlock}`. `running` = `GET <url>/ok` answers
    (whoever started it); `starting` = Sherlock started a process and `/ok` does not answer yet; else `stopped`.
    `started_by_sherlock` = Sherlock's own process is alive. Poll it while `starting`.
  - `POST /api/app/start` (guarded; no body) -> 202 with the body above. Runs, in the project folder, `langgraph dev --no-browser
    --port <port of --langgraph-url>` (`uv run langgraph dev ...` when the project has a `pyproject.toml`), or `--app-command`
    in its place (split on spaces; no quoting, no shell). Output is appended to `<sherlock-dir>/app.log`. 409 when a server
    already answers or Sherlock's own is still up; 422 when `--langgraph-url` is not a local `host:port` or the command
    cannot start (the message says to use `--app-command`).
  - `POST /api/app/stop` (guarded; no body) -> 200 with the body above once the process is gone. Only a server Sherlock started
    (409 otherwise). Ctrl-C goes to its whole process group first so it flushes its recording and runs; after 30 s it is killed.
    The request waits for that, so it can take up to 30 s. When `serve` itself ends (Ctrl-C) it stops the server it started.
  - Unix: Ctrl-C to the process group. Windows: `CTRL_BREAK_EVENT` to its process group, then `taskkill /T /F`. A server
    started from `--app-command` or the plain default is **not** under `sherlock rec`, so it does not record.
  - **Auto mode** (`sherlock ui` from a folder with a `langgraph.json`, no `--langgraph-url`, no `--app-command`): the URL is a
    free local port, the project is that folder, and start runs `sherlock-rec run --replay --cassette <project>/.sherlock/cassette.db
    --app-port <port>` (422 "run the tests first" while nothing is recorded). Sherlock keeps it up whenever a recording exists, stops
    it when a test run starts from the web app, restarts it after a test run finished, and leaves it stopped after `POST /api/app/stop`
    until `POST /api/app/start`.
