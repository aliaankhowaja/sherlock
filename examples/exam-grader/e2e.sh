#!/usr/bin/env bash
# End to end, the way a user would: copy this example outside the repo, fresh venv, install Sherlock from the repo
# path, run the tests, record, diagnose every planted bug and assert the agents Sherlock blames.
# Needs `uv`. Works in /tmp (override with WORK=dir); the copy is deleted on exit unless KEEP=1.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SHERLOCK_PKG="$(cd "$HERE/../../python/sherlock" && pwd)"
WORK="$(mktemp -d "${WORK:-/tmp}/exam-grader-e2e.XXXXXX")"
trap '[ "${KEEP:-0}" = 1 ] && echo "kept: $WORK" || rm -rf "$WORK"' EXIT
export UV_LINK_MODE=copy
free_port() { python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
export LG_PORT="${LG_PORT:-$(free_port)}" STUB_PORT="${STUB_PORT:-$(free_port)}"

echo "== copy to $WORK/exam-grader"
mkdir "$WORK/exam-grader"
tar -C "$HERE" --exclude=.venv --exclude=.sherlock --exclude=.langgraph_api --exclude=__pycache__ \
    --exclude=.pytest_cache -cf - . | tar -C "$WORK/exam-grader" -xf -
cd "$WORK/exam-grader"

echo "== fresh venv, install Sherlock (from $SHERLOCK_PKG, not editable) and the example"
uv venv -q --python 3.12 .venv
source .venv/bin/activate
uv pip install -q "$SHERLOCK_PKG" -e . pytest

echo "== tests"
python -m pytest -q

echo "== record (stub model on :$STUB_PORT, LangGraph on :$LG_PORT)"
bash scripts/record.sh

echo "== diagnose and assert"
bash scripts/diagnose.sh
echo "e2e passed"
