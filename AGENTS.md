# AGENTS.md

Sherlock finds which agent in a multi-agent LangGraph team broke a run. Given a failed run and a run that passed, it replays the recording offline (no live model calls), restores one agent's known-good behaviour at a time, and reports the smallest set of agents to blame, or "cannot say".

## Layout

- `python/sherlock/src/sherlock/` — the diagnosis engine (record, replay, checks, G3 fork, search, diagnose). Console script `sherlock-rec`.
- `crates/app-core/` — Rust domain logic: ingestion, run replay (`steps`), topology, diagnosis validation.
- `crates/cli/` — the `sherlock` CLI, a thin controller over `app-core`.
- `crates/api/` — the HTTP server for the web app (`sherlock serve`), a thin controller over `app-core`.
- `ui/` — the web app (vanilla React + Vite + TS).
- `eval/` — evaluation scripts (`run_eval.py`, `live_demo.py`, the G1 evaluations, the replay corpus); run from the repo root with `uv run --project python/sherlock python eval/<script>.py`.
- `eval/harness/` — demo LangGraph teams with injected faults. Evaluation equipment, not user examples.
- `scripts/` — what `make` wraps (`setup`, `demo`, `test`, `doctor`).
- `docs/` — evaluation evidence (`docs/eval`) and working notes. Start at `docs/README.md`.

**Split:** Python owns what runs in or next to the user's app (record, replay, checks, diagnosis); Rust owns the `sherlock` command, the server and GUI, and reading saved results. The only link is Rust running `sherlock-rec <verb>` and reading JSON. Rules, argv and exit codes: `docs/internal/notes/python-rust-contract.md`.

## Commands

```sh
make setup       # once: check tools, install deps, build ui + cli
make demo        # demo teams + web app on http://127.0.0.1:3000
make test-fast   # unit tests, lint, build, clippy, fmt (no evaluation, no live server)
make test        # full gate (adds the ~5 minute evaluation); = ./scripts/test.sh
make doctor      # missing tools, versions, ports, with fixes
make panel-setup # panel demo: example app in ~/sherlock-demo; then panel-ui, panel-story STORY=.., panel-why TEST=.., panel-reset, panel-check
```

The user-facing command is `sherlock` (`cargo run -p cli -- <command>`): `rec <cmd>`, `test`, `why <run-id or test-id>`, `check`, `ui`, `list`, `show <id>`.
`rec`, `test`, `why` and `check` run `sherlock-rec` (flag `--sherlock-rec`, env `SHERLOCK_REC`, then `PATH`). `serve`, `diagnoses` and `ingest` still work but are hidden from `--help`.

No `make`: run `bash scripts/<name>.sh` (panel demo: `python scripts/panel.py <command>`). Per language:
`cd python/sherlock && uv run pytest -q` · `cd eval/harness && uv run pytest -q` ·
`cargo test -p app-core|api|cli` · `cargo clippy --all-targets -- -D warnings` · `cargo fmt --check` · `cd ui && npm run lint && npm run build`.
`cd ui && npm run dev` proxies `/api` to `127.0.0.1:3000`. Start `sherlock serve` first. A production page still needs `npm run build` before `sherlock serve`.

## Team rules

- Atomic conventional commits: one logical change each.
- After the subject, one plain-language line saying why it matters, then the details.
- Never add Claude or AI trailers, or "Generated with" lines.
- Add the **other two** members as trailers (the committer is not listed):
  `Co-authored-by: Wajih-Ur-Raza Asif <152525473+wajih-rathore@users.noreply.github.com>`
  `Co-authored-by: Ibraheem Farooq <ibraheemfrq@gmail.com>`
  `Co-authored-by: Ali Aan Khowaja <aliaankhowaja@gmail.com>`
- Update `docs/internal/notes/status.md` before stopping a work session.

## Windows

Rust is `stable-x86_64-pc-windows-gnu` with msys64 gcc; there is no MSVC. If `cargo` is not on `PATH`, use `~/.cargo/bin/cargo`.

## Authority tiers

0 Official (university documents), 1 Submitted (proposal, mid report), 2 Evidence (code, test output, `docs/eval/results.json`),
3 Working notes (everything we or agents wrote: status, specs, plans, logs).
Tier 3 is orientation only: it can be stale and is never cited as truth. If a note disagrees with the code or tiers 0-2, the note is wrong.
Details: `docs/README.md`.

## Current work

The active build plan is `docs/internal/notes/g1-laya-spec.md`: the G1 Laya API ranker (v0, six build steps), default off behind `--g1`.

## More

- `docs/README.md` — doc tiers and index
- `docs/internal/notes/architecture.md` — module layout, rules, CLI
- `docs/internal/notes/ui-api-contract.md` — web API contract for the UI
