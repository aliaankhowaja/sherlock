# Engine unification: product engine and the research copy

Tier 3 working note. Branch `chore/unify-engine`. The research repo (Ali's `sherlock-research`) was **not** changed.

## Why

The research repo was forked from this repo on 2026-11-13 (its root commit `4552617`, "reset to a research-only codebase").
Its engine is `python/sherlock/src/sherlock/`; ours is the same path. They drifted. Goal: one engine, here, that the research repo depends on.

## Common ancestor

The research history has no shared commit with ours (it starts at an orphan root). Its root tree matches our `6a9f476` (2026-11-04) except two one-line docstring/import edits in `diagnose.py` and `g1.py`. All three-way comparisons below use `6a9f476` as the base.

| File | Research changed it | Product changed it |
| --- | --- | --- |
| `cli.py` | removed Laya HTTP/remote mode and its flags, added `g1-api-check` | `outcomes --thread-id`, paging past trial forks, Windows stop handling |
| `diagnose.py` | `card_variant` config key; one docstring | docstring path only |
| `g1.py` | card variants, hosted `api` backend, `card_chars`; **removed** Laya HTTP/remote mode | docstring path only |
| `intake.py` | none | an expected output for one run beats the team's `-c` check (`4a5110b`) and keeps its output key |
| `outcomes.py` | none | each row carries `output_key` |
| `envfile.py`, `g1_api.py` | new | none |

Harness (`eval/harness` here, `harness/` there): only wording in `README.md`, `pyproject.toml`, `sherlock.yaml` and a doc path in `bench_solver.py`. The research `bench_solver.py` is the same code as ours. Nothing to port.

## What came over (one commit each)

1. `feat(g1): add the big and full node-card variants`: `g1.CARD_VARIANTS` (`small` default, byte-identical to the old card; `big`; `full` cuts nothing), `node_card`/`_diff` keyword arguments, `diagnose` reads the g1 config key `card_variant`, `rank` records `card_chars`. Tests: `tests/test_g1_cards.py`.
2. `feat(envfile): load a .env file into the environment`: `envfile.py`, `tests/test_envfile.py`.
3. `feat(g1): add the hosted-LLM G1 scorer as an opt-in backend`: `g1_api.py` (vertex, gemini_api, any OpenAI-compatible endpoint), `g1.rank` dispatches `backend: "api"` to it, `.env-example`, `tests/api_stub.py`, `tests/test_g1_api.py`.
4. `feat(cli): add g1-api-check`: smoke test of the hosted scorer. Test: `tests/test_g1_api_check.py`.

G1 is still off by default. There is no `--g1 api` flag (the research repo has none either): callers pass `{"backend": "api", ...}` as the g1 config to `diagnose`/`rank`, as the research eval scripts do. `--g1` choices and defaults are unchanged.

Tests not ported: `test_execution_gold.py`, `test_final_comparison.py`, `test_score_tables.py`, `test_transfer_evidence.py` (they test research eval scripts, which are not engine). `test_g1_laya.py`/`g1_stub.py` in research are the local-only reductions of ours; ours stay.

## Kept from the product

- Intake precedence (`4a5110b`), `outcomes --thread-id`, `output_key` in outcomes rows, fork paging (`_team_threads`), Windows `sherlock run` stop handling.
- Laya over HTTP (endpoint, path, `LAYA_API_BASE`, `LAYA_API_KEY`, `--g1-endpoint`, `--g1-path`, `--g1-allow-remote`, `--g1-timeout-ms`) and the `LOCAL=true` switch to run the checkpoint in-process.

## Conflicts for Ali to decide

1. **Laya mode.** Research made `--g1 laya` always in-process and deleted the HTTP mode. Here the default is still HTTP; in-process needs `LOCAL=true` (or `"local": true` in the g1 config). To reproduce research runs on this engine, set that. If you want local-only, say so and we delete the HTTP path (and `test_local_mode_uses_a_longer_default_total_timeout`, which currently fails here, see below).
2. **Default total timeout.** Research: 600000 ms always. Here: 60000 ms for HTTP, 600000 ms only in local mode.
3. **Artifact fields.** Research local rows carry `total_timeout_ms` and no `endpoint_host`/`server_version`; ours carry `mode` (`local` or `http`), `endpoint_host`, `server_version`. Local-mode cache keys are identical, so existing local caches are valid on both.
4. **Status edge cases in `g1.rank`.** Research: an empty score set counts as `partial`, and "every card cut" is true for an empty set. Here: unchanged (empty is not `partial`). Only matters with zero scored cards.
5. **Error handling for a dead endpoint.** Research: any scoring error is a null score. Here: an HTTP failure on the first call, or 401/402/403, stops G1 as `unavailable` (the run goes on as if G1 were off).
6. **`g1-api-check` flags** only override what the environment already sets: with no `SHERLOCK_G1_PROVIDER`/`SHERLOCK_G1_BASE_URL` in the environment or `.env`, the flags alone fail. Left as in research.

## The "message" operator is not in the engine

Commit `712d944` compares a configuration operator and a message operator. The message operator (substitute a node's recorded passing-run output, then replay downstream) exists only in research eval scripts:

- `python/sherlock/eval/g3_transfer_team.py`: a synthetic team whose nodes check `Context.operator == "message"` and, for a node in `Context.restored`, return `reference["events"][name]` instead of the computed value.
- `python/sherlock/eval/checkpoint_validation.py`: the same switch as a graph state field, with `graph.update_state(snapshot.config, {restored, operator})` to fork.

The engine's `g3.py` is identical in both repos; its only restore is the run-context patch (`writes_of` only replays a checkpoint's own recorded writes). So the operator is team code reading a flag, not an engine mechanism. Not ported.

## Remaining differences (intended)

`diff -rq python/sherlock <research>/python/sherlock` after the port:

- Engine source: `cli.py` (product fixes, Laya HTTP flags, `outcomes --thread-id`, paging, Windows stop), `g1.py` (Laya HTTP mode, `blocked`, `local_mode`, status rules), `intake.py` and `outcomes.py` (product fixes), `diagnose.py` (one docstring path). Nothing else under `src/sherlock/`.
- Tests only here: `seed_demo.py`, `test_contract.py`, `test_launcher.py`, `test_outcomes.py`/`test_intake.py` additions (product fixes), `test_envfile.py`, `test_g1_cards.py`, `test_g1_api_check.py` (split out of research `test_g1_api.py`, which is trimmed to the scorer tests).
- Tests only there: `eval/` scripts, `test_execution_gold.py`, `test_final_comparison.py`, `test_score_tables.py`, `test_transfer_evidence.py` (research eval scripts).
- Path or wording only: `pyproject.toml` description, `test_clues.py`, `test_g3_live.py`, `test_g3_unit.py`, `test_search.py`, `test_eval_results.py`, `test_exit_criterion.py`, `test_public_traces.py`, `test_replay_corpus.py` (`eval/harness` vs `harness`, `docs/internal` paths); `test_g1_laya.py`/`g1_stub.py` (ours cover the HTTP mode).

## Verification

`python/sherlock` pytest 399 passed, 1 skipped (one test deselected: `test_g1_laya.py::test_local_mode_uses_a_longer_default_total_timeout`); harness pytest 199 passed; `cargo test -p app-core -p api -p cli` all passed; `eval/run_eval.py --check docs/eval/results.json` results identical (86 cases, sherlock exact 84, wrong 0, abstain 2).

## Pinning this engine from the research repo

1. Tag the product repo once this branch is merged: `git tag engine-v0.1 <merge commit> && git push origin engine-v0.1`.
2. In the research repo, depend on the subdirectory at that tag, for example in `python/sherlock/pyproject.toml` (or the eval environment):
   `sherlock = { git = "https://github.com/<org>/sherlock", subdirectory = "python/sherlock", tag = "engine-v0.1" }`
   (uv source) or `pip install "git+https://github.com/<org>/sherlock@engine-v0.1#subdirectory=python/sherlock"`.
3. Delete the research copy of `python/sherlock/src` and `python/sherlock/tests` for ported files; keep only `eval/` and the four eval-script tests there. Set `LOCAL=true` for Laya runs (conflict 1).
4. Bump the tag when the engine changes; record the tag in each experiment artifact.
