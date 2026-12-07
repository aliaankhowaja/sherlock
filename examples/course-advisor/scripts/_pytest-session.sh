#!/usr/bin/env bash
# Run by `sherlock rec` from break-it.sh: the advisor on a free port (so it is recorded) and the ten tests against it.
langgraph dev --no-browser --no-reload --host 127.0.0.1 --port "$SESSION_PORT" >.sherlock/run/session-app.log 2>&1 &
app=$!
until curl -fs -m 2 "$ADVISOR_APP_URL/ok" >/dev/null; do sleep 1; done
pytest -q tests; code=$?
kill -INT $app; wait $app
exit $code
