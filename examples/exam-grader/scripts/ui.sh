#!/usr/bin/env bash
# One command for the web app: the stub model, then `sherlock ui` on this project. Run it from the example folder with
# the venv from the README active (or with .venv present). Ctrl-C stops both.
# Ports (env): LG_PORT app, STUB_PORT stub model, UI_PORT web app (defaults 2310, 5188, 3204); UI_HOST (default
# 127.0.0.1: the run buttons only work on loopback); SHERLOCK = the binary (default `sherlock` on PATH).
# `sherlock test` starts the app itself and the server's own app button does too, so both need the app's environment:
# it is exported here, before the server starts. A real model instead of the stub: export LLM_BASE_URL (and
# LLM_MODEL, LLM_API_KEY) first.
# The app button starts the app under `sherlock-rec run --replay`: a diagnosis only runs against a replay server (it
# never makes live calls). Replay needs a recording to exist, so an empty one is made first on a fresh project.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ -d .venv/bin ] && export PATH="$PWD/.venv/bin:$PATH"
LG_PORT="${LG_PORT:-2310}" STUB_PORT="${STUB_PORT:-5188}" UI_PORT="${UI_PORT:-3204}"
export LANGGRAPH_CLI_NO_ANALYTICS=1
if [ -z "${LLM_BASE_URL:-}" ]; then
    export LLM_BASE_URL="http://127.0.0.1:$STUB_PORT/v1"
    python -m exam_grader.stub_llm "$STUB_PORT" &
    trap 'kill $! 2>/dev/null || true' EXIT
fi
mkdir -p .sherlock; [ -f .sherlock/cassette.db ] || sherlock-rec run --cassette .sherlock/cassette.db -- true
"${SHERLOCK:-sherlock}" ui --project . --no-open --host "${UI_HOST:-127.0.0.1}" --port "$UI_PORT" \
    --langgraph-url "http://127.0.0.1:$LG_PORT" \
    --app-command "sherlock-rec run --replay --cassette .sherlock/cassette.db -- langgraph dev --no-browser --no-reload --port $LG_PORT"
