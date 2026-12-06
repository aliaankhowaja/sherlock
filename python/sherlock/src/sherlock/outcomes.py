"""Which runs of a team passed or failed the check Z. Pure: the caller lists the threads.

Used by `sherlock-rec outcomes` so the web app can label each run "failed" or "passed" before any diagnosis.
Sherlock's own trial forks (`sherlock_fork_of` in the metadata) are not runs of the team and are left out.
"""

from sherlock.checks import Checks, evaluate
from sherlock.intake import checks_for


def outcomes(threads: list[dict], checks: Checks, intake=None) -> list[dict]:
    """`intake(thread_id)` gives a run's intake record: an expected answer or check file marked on that run wins over
    the team check, as it does when the run is diagnosed (a test's `expected` is such a record)."""
    rows = []
    for t in threads:
        meta = t.get("metadata") or {}
        if "sherlock_fork_of" in meta:
            continue
        record = intake(t.get("thread_id")) if intake else None
        own = checks_for(record, str(checks.path)) if record and record["kind"] in ("expected", "check") else checks
        row = {"thread_id": t.get("thread_id"), "created_at": t.get("created_at"), "output_key": own.output_key, "failed": []}
        out = (t.get("values") or {}).get(own.output_key)
        if t.get("status") == "error":
            row["outcome"] = "error"
        elif out is None:
            row["outcome"] = "no_output"
        else:
            report = evaluate(own.assertions, out, own.base_dir)  # as `diagnose` judges the original
            row["outcome"] = "pass" if report.passed else "fail"
            row["failed"] = [r.reason for r in report.results if not r.pass_]
        rows.append(row)
    return rows
