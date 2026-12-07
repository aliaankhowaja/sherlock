# Examples

Each folder here is a standalone project that a Sherlock user could write. It shows how to point Sherlock at a real LangGraph app.

These are not test fixtures. The fault-injected teams used by the evaluation live in `eval/harness/`.

## Rules

1. **Standalone.** An example has its own `pyproject.toml`, its own dependencies and its own README. It never imports from, or points a path dependency at, anything else in this repo (`python/sherlock/`, `eval/`, `crates/`).
2. **Depends on the installed Sherlock package.** It lists Sherlock as an ordinary dependency, the way a user would after installing it. It never reaches into repo source paths.
3. **Tested outside the repo.** The test copies the example to a temporary folder outside this repo, installs the built Sherlock package there, and runs the example's own steps. An example that only works inside the repo is broken.

## Examples

- `course-advisor/`: a 14-agent LangGraph course registration advisor with seven plantable bugs. It records the good runs, plants each bug, and shows what Sherlock says (a single agent, two agents together, or "cannot say"). `bash course-advisor/scripts/e2e.sh` runs the whole story in a temp folder and checks the answers.
- `loan-assistant/`: a seven-agent bank loan pre-approval assistant (payroll and credit bureau lookups, an affordability calculator, a policy checker, a letter writer) with five stories: a setting, two code changes, the outside world, "either one is enough" and an honest "cannot say". `python loan-assistant/e2e.py` runs every story in a temp folder and checks the answers.
