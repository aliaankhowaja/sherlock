"""`sherlock-rec prune`: delete old recordings from the cassette, never anything on the user's LangGraph server.

A run is one thread's calls. A run is removed when its newest call is older than the cutoff, unless it is kept:
the newest passing run of a test id (from the saved summaries in `.sherlock/tests/`), or a run a saved diagnosis
names (`.sherlock/diagnoses/`). Calls made outside any node (no thread) go with their session once it holds no
surviving run. Sessions left with no calls are dropped, then the file is vacuumed.

A run recorded in a session with no saved summary (pytest, `sherlock rec`: only `sherlock test --inputs` writes one)
has an unknown baseline status, so it may be a passing run a test needs. Such runs are listed as `unprotected`, and
a real delete that includes any refuses unless `force`.
"""

import json
import time
from pathlib import Path

from sherlock.cassette import Cassette

DAY = 86400
_THREAD_KEYS = ("thread_id", "good_thread", "fork_thread")


class PruneError(Exception):
    """A saved result cannot be read, so what to keep is unknown: nothing is deleted."""


class PruneRefused(PruneError):
    """The runs to delete include ones whose baseline status is unknown; nothing is deleted without `force`."""


def _read(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise PruneError(f"cannot read {path}: {exc}; nothing was deleted") from exc


def _threads_in(node, out: set) -> set:
    if isinstance(node, dict):
        out.update(v for k, v in node.items() if k in _THREAD_KEYS and isinstance(v, str))
        for v in node.values():
            _threads_in(v, out)
    elif isinstance(node, list):
        for v in node:
            _threads_in(v, out)
    return out


def baseline_runs(sherlock_dir: Path, session_times: dict) -> set:
    """The newest passing run of each test id. A summary's age is its recording session's, else its file's."""
    newest = {}  # test id -> (time, thread id)
    for f in (sherlock_dir / "tests").glob("*.json"):
        summary = _read(f)
        at = session_times.get(summary.get("session"), f.stat().st_mtime)
        for r in summary.get("results", []):
            if r.get("outcome") == "pass" and r.get("thread_id") and (r["id"] not in newest or at > newest[r["id"]][0]):
                newest[r["id"]] = (at, r["thread_id"])
    return {t for _, t in newest.values()}


def summarised_sessions(sherlock_dir: Path) -> set:
    return {s for f in (sherlock_dir / "tests").glob("*.json") if (s := _read(f).get("session"))}


def diagnosed_runs(sherlock_dir: Path) -> set:
    found = set()
    for f in (sherlock_dir / "diagnoses").glob("*.json"):
        _threads_in(_read(f), found)
    return found


def prune(cassette: Cassette, sherlock_dir: Path, older_than_days: float, dry_run: bool, now: float | None = None,
          force: bool = False) -> dict:
    cutoff = (time.time() if now is None else now) - older_than_days * DAY
    conn = cassette._conn()
    try:
        times = {r["id"]: r["at"] for r in conn.execute("SELECT id, at FROM sessions")}
        baseline, diagnosed = baseline_runs(sherlock_dir, times), diagnosed_runs(sherlock_dir)
        last = {r["thread_id"]: r["m"] for r in conn.execute(
            "SELECT thread_id, MAX(started) AS m FROM calls WHERE thread_id IS NOT NULL GROUP BY thread_id")}
        gone = sorted(t for t, m in last.items() if m < cutoff and t not in baseline | diagnosed)
        known = summarised_sessions(sherlock_dir)
        unknown = {r["thread_id"] for r in conn.execute(
            "SELECT thread_id, session FROM calls WHERE thread_id IS NOT NULL GROUP BY thread_id, session")
            if r["session"] not in known}
        unprotected = [t for t in gone if t in unknown]
        reason = ("Some of the runs to delete were recorded without sherlock test --inputs, so Sherlock can't tell "
                  "which are the passing runs your tests need")
        if unprotected and not dry_run and not force:
            raise PruneRefused(f"{reason}; nothing was deleted (--force deletes them anyway)")
        conn.execute("CREATE TEMP TABLE gone_runs(t TEXT PRIMARY KEY)")
        conn.executemany("INSERT INTO gone_runs VALUES (?)", [(t,) for t in gone])
        conn.execute("CREATE TEMP TABLE doomed AS SELECT id FROM calls WHERE thread_id IN (SELECT t FROM gone_runs)"
                     " OR (thread_id IS NULL AND started < ? AND COALESCE(session, '') NOT IN"
                     "  (SELECT COALESCE(session, '') FROM calls WHERE thread_id IS NOT NULL"
                     "   AND thread_id NOT IN (SELECT t FROM gone_runs)))", (cutoff,))
        sessions = [r["id"] for r in conn.execute(
            "SELECT id FROM sessions WHERE at < ? AND id NOT IN"
            " (SELECT session FROM calls WHERE session IS NOT NULL AND id NOT IN (SELECT id FROM doomed))", (cutoff,))]
        n_calls, size = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(length(request) + length(COALESCE(headers, ''))"
            " + (SELECT COALESCE(SUM(length(data)), 0) FROM chunks WHERE call_id = calls.id)), 0)"
            " FROM calls WHERE id IN (SELECT id FROM doomed)").fetchone()
        if not dry_run:
            conn.execute("DELETE FROM chunks WHERE call_id IN (SELECT id FROM doomed)")
            conn.execute("DELETE FROM calls WHERE id IN (SELECT id FROM doomed)")
            conn.executemany("DELETE FROM node_code WHERE session = ?", [(s,) for s in sessions])
            conn.executemany("DELETE FROM sessions WHERE id = ?", [(s,) for s in sessions])
            conn.execute("DELETE FROM code WHERE source_hash NOT IN (SELECT source_hash FROM node_code)")
            conn.commit()
            conn.execute("VACUUM")
    finally:
        conn.close()
    out = {"dry_run": dry_run, "older_than_days": older_than_days,
           "removed": {"sessions": len(sessions), "runs": gone, "calls": n_calls, "bytes": size},
           "kept": {"baseline_runs": sorted(baseline & last.keys()), "diagnosed_runs": sorted(diagnosed & last.keys())},
           "threads": "not touched"}
    if unprotected:
        out["unprotected"] = {"runs": unprotected, "reason": reason}
    return out
