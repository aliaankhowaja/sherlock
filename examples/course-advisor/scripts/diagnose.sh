#!/usr/bin/env bash
# Step 3: ask Sherlock which agent broke a failed run. The server is restarted in replay mode and the stubs are
# stopped: nothing the diagnosis does can reach a model or the university.
# Usage: scripts/diagnose.sh BUG [TEST]   (TEST defaults to the test that shows the bug best)
. "$(dirname "$0")/_env.sh"
bug=${1:?usage: diagnose.sh BUG [TEST]}
read -r bad good < <(python scripts/pick_runs.py "$bug" "${2:-}")
if [ "$(cat "$RUN/mode" 2>/dev/null)" != replay ]; then
  stop server; stop llm; stop univ
  start_server replay
fi
echo "failed run $bad, passing run of the same test $good"
status=0
sherlock-rec diagnose --thread-id "$bad" --good-run "$good" \
  -c checks/sherlock.yaml --node-map checks/node-map.yaml \
  --url "$ADVISOR_APP_URL" --cassette .sherlock/cassette.db >/dev/null || status=$?
[ "$status" = 0 ] || [ "$status" = 75 ] || { echo "sherlock-rec failed (exit $status)" >&2; exit "$status"; }
echo "full result: .sherlock/diagnoses/$bad.json"
python - ".sherlock/diagnoses/$bad.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print("status:", d["status"], "|", d["reason"])
for s in d["minimal_sets"]:
    print("  broken:", " + ".join(s))
for s in d["unverified_sets"]:
    print("  passes but not proven minimal:", " + ".join(s))
PY
