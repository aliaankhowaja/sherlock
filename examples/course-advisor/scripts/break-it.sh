#!/usr/bin/env bash
# Step 2: plant one bug (a file in bugs/) and run the same ten tests again, on the same recording.
# Usage: scripts/break-it.sh fee|limits-joint|limits-single|clash|upstream|scholarship|friday
# After record-good.sh the tests go to its recording server. Without it (the web app, ui.sh) they run as a session
# of their own, under `sherlock rec`: the web app lists it, and "Find the cause" works on its failed runs.
. "$(dirname "$0")/_env.sh"
bug=${1:?usage: break-it.sh BUG (a file name in bugs/, e.g. fee)}
if [ "$(cat "$RUN/mode" 2>/dev/null)" = record ]; then
  ADVISOR_BUG=$bug pytest -q tests && echo "no test failed: this bug is harmless here" || true
  exit 0
fi
command -v "${SHERLOCK:-sherlock}" >/dev/null || { echo "run scripts/record-good.sh first, or put 'sherlock' on PATH (SHERLOCK=/path/to/sherlock) to use the web app" >&2; exit 2; }
[ -f .sherlock/cassette.db ] || { echo "nothing recorded yet: run the tests once in the web app (Setup), or scripts/record-good.sh" >&2; exit 2; }
curl -fs -m 2 "$UNIVERSITY_API_URL/v2.3/fees?course=CS401&credits=3" >/dev/null || { echo "the stand-ins are not running: start scripts/ui.sh first" >&2; exit 2; }
export ADVISOR_BUG=$bug
export SESSION_PORT=$(python -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
export ADVISOR_APP_URL=http://127.0.0.1:$SESSION_PORT
"${SHERLOCK:-sherlock}" rec --append bash scripts/_pytest-session.sh || true
