#!/usr/bin/env bash
# The whole story, outside the repo: copy this example to a temp folder, install the built Sherlock package into a
# fresh venv, record the good runs, plant every bug, and check what Sherlock says about each. Needs `uv` and network
# (to install langgraph). Takes about ten minutes. Everything it makes is deleted at exit.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
repo=$(cd "$here/../.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/course-advisor-e2e.XXXXXX")
trap 'bash "$work/app/scripts/stop.sh" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
export UV_CACHE_DIR=$work/uv-cache

echo "== 1/4 build the Sherlock package and a fresh venv in $work"
uv build --wheel "$repo/python/sherlock" -o "$work/wheel" -q
mkdir "$work/app"
tar -C "$here" --exclude=.venv --exclude=.sherlock --exclude=.langgraph_api --exclude=__pycache__ \
  --exclude=.pytest_cache --exclude='*.egg-info' -cf - . | tar -C "$work/app" -xf -
cd "$work/app"
uv venv -q --python 3.12 .venv
uv pip install -q --python .venv/bin/python "$work"/wheel/sherlock-*.whl -e .
. .venv/bin/activate
read -r APP_PORT LLM_STUB_PORT UNIVERSITY_API_PORT < <(python - <<'PY'
import socket
socks = [socket.socket() for _ in range(3)]
for s in socks:
    s.bind(("127.0.0.1", 0))
print(*(s.getsockname()[1] for s in socks))
PY
)
export APP_PORT LLM_STUB_PORT UNIVERSITY_API_PORT

echo "== 2/4 record the good runs (all ten tests must pass)"
bash scripts/record-good.sh

echo "== 3/4 plant each bug and run the same tests again"
bugs="fee limits-joint limits-single clash upstream scholarship friday"
for bug in $bugs; do
  echo "-- $bug"
  bash scripts/break-it.sh "$bug" | tail -1
done
python - <<'PY'
import json
EXPECT = {  # which tests each bug breaks
    "fee": {"ayesha", "bilal", "hina", "omar", "sana", "usman", "zainab", "hamza", "maryam", "daniyal"},
    "limits-joint": {"omar"}, "limits-single": {"omar"}, "clash": {"ayesha", "omar", "sana"},
    "upstream": {"ayesha", "bilal", "omar", "sana", "zainab"},
    "scholarship": {"hina", "sana", "usman", "hamza", "daniyal"}, "friday": {"hamza"},
}
runs = [json.loads(line) for line in open(".sherlock/runs.jsonl")]
assert all(r["passed"] for r in runs if r["bug"] == "good"), "a good run failed"
for bug, expected in EXPECT.items():
    broke = {r["case"].split("-")[0] for r in runs if r["bug"] == bug and not r["passed"]}
    assert broke == expected, f"{bug}: broke {sorted(broke)}, expected {sorted(expected)}"
print("every bug breaks exactly the tests it should")
PY

echo "== 4/4 ask Sherlock which agent broke each failed run"
for bug in $bugs; do
  echo "-- $bug"
  bash scripts/diagnose.sh "$bug" | tail -4
done
python - $bugs <<'PY'
import json, subprocess, sys
EXPECT = {  # bug -> (status, minimal sets, sets that pass but were not proven minimal)
    "fee": ("found", [["fee_calculator"]], []),
    "limits-joint": ("found", [["credit_limit", "plan_assembler"]], []),
    "limits-single": ("found", [["credit_limit"]], []),
    "clash": ("found", [["timetable"]], []),
    "upstream": ("abstain", [], [["catalog", "student_records"]]),
    "scholarship": ("found", [["scholarship"]], []),
    "friday": ("found", [["section_picker"]], []),
}
norm = lambda sets: sorted(sorted(s) for s in sets)
bad = []
for bug in sys.argv[1:]:
    thread = subprocess.check_output(["python", "scripts/pick_runs.py", bug], text=True).split()[0]
    d = json.load(open(f".sherlock/diagnoses/{thread}.json"))
    got = (d["status"], norm(d["minimal_sets"]), norm(d["unverified_sets"]))
    want = (EXPECT[bug][0], norm(EXPECT[bug][1]), norm(EXPECT[bug][2]))
    print(f"{'ok  ' if got == want else 'FAIL'} {bug}: {got[0]} {got[1] or got[2]}")
    if got != want:
        bad.append((bug, got, want))
sys.exit(f"wrong diagnosis: {bad}" if bad else 0)
PY
echo "e2e passed"
