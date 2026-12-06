#!/usr/bin/env bash
# Step 1: start the advisor under Sherlock's recorder and run the ten tests on the known-good settings. All pass.
# The server stays up, still recording, for break-it.sh.
. "$(dirname "$0")/_env.sh"
stop_all
rm -rf .langgraph_api .sherlock/runs.jsonl .sherlock/diagnoses
start_stubs
start_server record
ADVISOR_BUG=good pytest -q tests
echo "recorded the good runs: $(wc -l <.sherlock/runs.jsonl) runs in .sherlock/runs.jsonl"
