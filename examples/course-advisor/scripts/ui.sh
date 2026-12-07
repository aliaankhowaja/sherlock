#!/usr/bin/env bash
# The web app in one command: start the stand-ins, then `sherlock ui` for this folder. Ctrl-C stops both.
# "Start it for me" runs the app in replay mode, which is what "Find the cause" needs: it never calls a model or the university.
# `sherlock test` starts the app itself, so the server process must carry the app's environment: _env.sh exports it.
# Ports: APP_PORT, LLM_STUB_PORT, UNIVERSITY_API_PORT (the app and its stand-ins), SHERLOCK_PORT (the web app, default 3200).
# It listens on 127.0.0.1 only: `sherlock ui --project` refuses other interfaces. SHERLOCK=/path/to/sherlock picks the binary;
# extra arguments go to `sherlock ui`.
. "$(dirname "$0")/_env.sh"
command -v "${SHERLOCK:-sherlock}" >/dev/null || { echo "missing '${SHERLOCK:-sherlock}': build it (cargo build -p cli) or set SHERLOCK=/path/to/sherlock" >&2; exit 2; }
stop llm; stop univ
start_stubs
"${SHERLOCK:-sherlock}" ui --project . --host 127.0.0.1 --port "${SHERLOCK_PORT:-3200}" \
  --langgraph-url "$ADVISOR_APP_URL" \
  --app-command "sherlock-rec run --replay --cassette .sherlock/cassette.db -- langgraph dev --no-browser --no-reload --host 127.0.0.1 --port $APP_PORT" "$@" &
web=$!
# On exit (also TERM and Ctrl-C) stop everything: the web app, the app it started with "Start it for me", the stand-ins.
trap 'kill "$web" 2>/dev/null; pkill -INT -f "langgraph dev .*--port $APP_PORT" || true; stop llm; stop univ' EXIT
trap 'exit 143' INT TERM
wait "$web"
