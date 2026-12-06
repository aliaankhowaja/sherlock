"""Print `FAILING_THREAD PASSING_THREAD` for one bug: a failing run and the passing run of the same test."""

import json
import sys

DEFAULT_CASE = {  # the test that shows each bug best
    "fee": "ayesha-ai-databases-networks",
    "limits-joint": "omar-five-courses",
    "limits-single": "omar-five-courses",
    "clash": "ayesha-ai-databases-networks",
    "upstream": "sana-ai-databases",
    "scholarship": "daniyal-stats-web-se",
    "friday": "hamza-networks-compilers-os",
}

bug, case = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else None) or DEFAULT_CASE[sys.argv[1]]
runs = [json.loads(line) for line in open(".sherlock/runs.jsonl")]
failing = [r for r in runs if r["bug"] == bug and r["case"] == case and not r["passed"]]
passing = [r for r in runs if r["bug"] == "good" and r["case"] == case and r["passed"]]
if not failing or not passing:
    sys.exit(f"no failing run of {case!r} for bug {bug!r}, or no passing good run of it: see .sherlock/runs.jsonl")
print(failing[-1]["thread_id"], passing[-1]["thread_id"])
