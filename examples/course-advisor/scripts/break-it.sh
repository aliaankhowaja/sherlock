#!/usr/bin/env bash
# Step 2: plant one bug (a file in bugs/) and run the same ten tests again, on the same recording.
# Usage: scripts/break-it.sh fee|limits-joint|limits-single|clash|upstream|scholarship|friday
. "$(dirname "$0")/_env.sh"
bug=${1:?usage: break-it.sh BUG (a file name in bugs/, e.g. fee)}
[ "$(cat "$RUN/mode" 2>/dev/null)" = record ] || { echo "run scripts/record-good.sh first (the server must be recording)" >&2; exit 2; }
ADVISOR_BUG=$bug pytest -q tests && echo "no test failed: this bug is harmless here" || true
