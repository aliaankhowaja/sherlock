# Shared by the story scripts. Source it; do not run it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [ -z "${VIRTUAL_ENV:-}" ] && [ -f .venv/bin/activate ]; then . .venv/bin/activate; fi
for tool in sherlock-rec langgraph pytest curl; do
  command -v "$tool" >/dev/null || { echo "missing '$tool': follow README step 1 (venv + installs), then try again" >&2; exit 2; }
done

export APP_PORT=${APP_PORT:-3201} LLM_STUB_PORT=${LLM_STUB_PORT:-3211} UNIVERSITY_API_PORT=${UNIVERSITY_API_PORT:-3212}
USE_LLM_STUB=1; [ -z "${ADVISOR_LLM_BASE_URL:-}" ] || USE_LLM_STUB=0   # your own model URL: no stub
export ADVISOR_LLM_BASE_URL=${ADVISOR_LLM_BASE_URL:-http://127.0.0.1:$LLM_STUB_PORT/v1}
export UNIVERSITY_API_URL=${UNIVERSITY_API_URL:-http://127.0.0.1:$UNIVERSITY_API_PORT}
export ADVISOR_APP_URL=http://127.0.0.1:$APP_PORT
export LANGGRAPH_CLI_NO_ANALYTICS=1
RUN=.sherlock/run
mkdir -p "$RUN"

# start NAME CMD...: run in the background with its own log and pid file (job control gives it a normal SIGINT).
start() {
  local name=$1; shift
  set -m
  nohup "$@" >"$RUN/$name.log" 2>&1 &
  echo $! >"$RUN/$name.pid"
  set +m
}

# stop NAME: Ctrl-C first, so the app server flushes its recording and its runs to disk; kill after 30 s.
stop() {
  local pid; pid=$(cat "$RUN/$1.pid" 2>/dev/null || true)
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null || { rm -f "$RUN/$1.pid"; return 0; }
  kill -INT "$pid" 2>/dev/null || true
  for _ in $(seq 30); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
  kill -9 "$pid" 2>/dev/null || true
  rm -f "$RUN/$1.pid"
}

stop_all() { stop server; stop llm; stop univ; rm -f "$RUN/mode"; }

wait_for() {  # wait_for URL: until it answers
  for _ in $(seq 120); do curl -fs -m 2 "$1" >/dev/null 2>&1 && return 0; sleep 1; done
  echo "timed out waiting for $1 (see $RUN/*.log)" >&2; return 1
}

# need_free PORT NAME: fail early and clearly when something else already listens there.
need_free() {
  python - "$1" <<'PY' || { echo "port $1 is in use ($2): pick another, e.g. $2=$(( $1 + 100 )) $0" >&2; exit 2; }
import socket, sys
with socket.socket() as s:
    sys.exit(1 if s.connect_ex(("127.0.0.1", int(sys.argv[1]))) == 0 else 0)
PY
}

start_stubs() {
  need_free "$UNIVERSITY_API_PORT" UNIVERSITY_API_PORT
  [ "$USE_LLM_STUB" = 0 ] || need_free "$LLM_STUB_PORT" LLM_STUB_PORT
  start univ python stubs/university_api.py
  wait_for "$UNIVERSITY_API_URL/v2.3/fees?course=CS401&credits=3"
  if [ "$USE_LLM_STUB" = 1 ]; then
    start llm python stubs/llm_stub.py
    sleep 1
  fi
}

# start_server record|replay: the app (`langgraph dev`) under Sherlock. Record wipes the recording; replay never calls out.
start_server() {
  local mode=$1 flag=""
  [ "$mode" = replay ] && flag="--replay"
  need_free "$APP_PORT" APP_PORT
  start server sherlock-rec run $flag --cassette .sherlock/cassette.db -- \
    langgraph dev --no-browser --no-reload --host 127.0.0.1 --port "$APP_PORT"
  wait_for "$ADVISOR_APP_URL/ok"
  echo "$mode" >"$RUN/mode"
}
