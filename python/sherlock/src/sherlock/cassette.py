"""SQLite cassette store under .sherlock/ (spec 4.2, 9.3).

One row per intercepted call (HTTP request or local tool call) plus its
response as an ordered list of chunks. Matching key = hash of the request;
`next_by_name` is the sequential-order fallback.
"""

import hashlib
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

from sherlock.redact import redact_body

_SCHEMA = """
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  key TEXT NOT NULL,
  request BLOB NOT NULL,
  status INTEGER,
  headers TEXT,
  is_sse INTEGER NOT NULL DEFAULT 0,
  started REAL NOT NULL,
  duration_ms REAL,
  complete INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS calls_key ON calls(kind, key);
CREATE TABLE IF NOT EXISTS chunks (
  call_id INTEGER NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL,
  PRIMARY KEY (call_id, seq)
);
CREATE TABLE IF NOT EXISTS abstains (
  id INTEGER PRIMARY KEY AUTOINCREMENT, reason TEXT NOT NULL, at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS trials (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS replay_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pid INTEGER NOT NULL, at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, at REAL NOT NULL, git_sha TEXT, git_dirty INTEGER, cwd TEXT
);
CREATE TABLE IF NOT EXISTS code (
  source_hash TEXT PRIMARY KEY, source TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS node_code (
  session TEXT NOT NULL, graph_id TEXT NOT NULL, node TEXT NOT NULL, source_hash TEXT NOT NULL,
  file TEXT, line_start INTEGER, line_end INTEGER,
  PRIMARY KEY (session, graph_id, node)
);
"""
# Columns added after the first release: `ALTER TABLE` on open, so an old cassette still opens (nullable).
_CALL_COLUMNS = {"thread_id": "TEXT", "node": "TEXT", "step": "INTEGER", "task_id": "TEXT",
                 "checkpoint_ns": "TEXT", "graph_id": "TEXT", "session": "TEXT"}
# Columns of `trials` added later: which run a trial replays (see `start_trial`).
_TRIAL_COLUMNS = {"failed_thread": "TEXT", "good_thread": "TEXT", "restore": "TEXT"}
# calls.kind: 'http' | 'tool'.  calls.name: 'POST <url>' or the tool name.
# calls.status: HTTP status; for tools 0 = returned, 1 = raised.
# calls.headers: JSON list of [name, value].
# calls.thread_id/node/step/task_id/checkpoint_ns/graph_id: which LangGraph node made the call (NULL outside a node
# or for old cassettes). calls.session: the `sherlock-rec run` recording session (sessions.id), NULL for old ones.
# Matching (`key`) never looks at these. node_code/code: each node's source per session, `code` once per hash.


DEFAULT_MAX_MB = 500  # NFR-10: size cap; `run --max-cassette-mb` or env SHERLOCK_MAX_CASSETTE_MB overrides


def attribution() -> dict:
    """Which LangGraph node is making this call, from the runnable config LangGraph sets around each node.

    langgraph/pregel/_algo.py puts `langgraph_node`, `langgraph_step`, `langgraph_checkpoint_ns` in the task
    config's metadata and `__pregel_task_id` in configurable, then sets `var_child_runnable_config` for the
    node (langgraph/_internal/_runnable.py). A contextvar: it follows async tasks and copied thread contexts.
    """
    mod = sys.modules.get("langchain_core.runnables.config")
    cfg = mod.var_child_runnable_config.get() if mod else None
    if not cfg:
        return {}
    md, conf = cfg.get("metadata") or {}, cfg.get("configurable") or {}
    return {"thread_id": conf.get("thread_id"), "node": md.get("langgraph_node"), "step": md.get("langgraph_step"),
            "task_id": conf.get("__pregel_task_id"), "checkpoint_ns": md.get("langgraph_checkpoint_ns"),
            "graph_id": conf.get("graph_id") or md.get("graph_id")}


class CassetteFull(Exception):
    """The cassette reached its size cap: new calls are not recorded (the user's app is unaffected)."""


def max_mb_from_env() -> float:
    try:
        return float(os.environ.get("SHERLOCK_MAX_CASSETTE_MB", DEFAULT_MAX_MB))
    except ValueError:
        return DEFAULT_MAX_MB


def request_key(kind: str, name: str, body: bytes) -> str:
    try:
        canon = json.dumps(json.loads(body), sort_keys=True, separators=(",", ":")).encode()
    except (ValueError, UnicodeDecodeError):
        canon = body
    h = hashlib.sha256()
    for part in (kind.encode(), name.encode(), canon):
        h.update(part)
        h.update(b"\0")
    return h.hexdigest()


class Cassette:
    def __init__(self, path, max_mb: float | None = None):
        self.path = Path(path)
        self.max_bytes = int((max_mb_from_env() if max_mb is None else max_mb) * 1024 * 1024)
        self._warned = False
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._run_script(_SCHEMA)
        self._migrate()

    def _migrate(self):
        have = {r["name"] for r in self._run("PRAGMA table_info(calls)")}
        for col, typ in _CALL_COLUMNS.items():
            if col not in have:
                try:
                    self._run(f"ALTER TABLE calls ADD COLUMN {col} {typ}", write=True)
                except sqlite3.OperationalError:  # another process added it first
                    pass
        for table, columns in (("trials", _TRIAL_COLUMNS),):
            have = {r["name"] for r in self._run(f"PRAGMA table_info({table})")}
            for col, typ in columns.items():
                if col not in have:
                    try:
                        self._run(f"ALTER TABLE {table} ADD COLUMN {col} {typ}", write=True)
                    except sqlite3.OperationalError:
                        pass
        self._run_script("CREATE INDEX IF NOT EXISTS calls_thread ON calls(thread_id, step)")

    def _conn(self):
        conn = sqlite3.connect(self.path, timeout=30)
        # NFR-10: WAL lets a reader (the UI) and the recorder work at once; busy_timeout waits instead of failing.
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=30000")
        conn.row_factory = sqlite3.Row
        return conn

    def _run_script(self, script):
        conn = self._conn()
        try:
            conn.executescript(script)
        finally:
            conn.close()

    def _run(self, sql, args=(), *, one=False, write=False):
        conn = self._conn()
        try:
            cur = conn.execute(sql, args)
            if write:
                conn.commit()
                return cur.lastrowid
            rows = cur.fetchall()
            return (rows[0] if rows else None) if one else rows
        finally:
            conn.close()

    def size_bytes(self) -> int:
        return sum(p.stat().st_size for p in (self.path, Path(f"{self.path}-wal")) if p.exists())

    def begin(self, kind, name, body: bytes) -> int:
        if self.size_bytes() >= self.max_bytes:
            if not self._warned:
                self._warned = True
                print(f"sherlock: cassette reached its {self.max_bytes / 1048576:.4g} MB cap ({self.path}); "
                      "recording stopped, later calls are not recorded (raise --max-cassette-mb)", file=sys.stderr)
            raise CassetteFull("cassette size cap reached")
        a = attribution()
        return self._run(
            "INSERT INTO calls(kind, name, key, request, started, thread_id, node, step, task_id, checkpoint_ns,"
            " graph_id, session) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (kind, name, request_key(kind, name, body), redact_body(body), time.time(), a.get("thread_id"),
             a.get("node"), a.get("step"), a.get("task_id"), a.get("checkpoint_ns"), a.get("graph_id"),
             os.environ.get("SHERLOCK_SESSION")), write=True)

    def add_session(self, session_id, git_sha, git_dirty, cwd):
        self._run("INSERT OR REPLACE INTO sessions VALUES (?,?,?,?,?)",
                  (session_id, time.time(), git_sha, None if git_dirty is None else int(git_dirty), cwd), write=True)

    def add_node_code(self, session, graph_id, nodes):
        """nodes: [(node, source_hash, source, file, line_start, line_end)]; source is stored once per hash."""
        conn = self._conn()
        try:
            for node, h, src, file, a, b in nodes:
                conn.execute("INSERT OR IGNORE INTO code VALUES (?,?)", (h, src))
                conn.execute("INSERT OR REPLACE INTO node_code VALUES (?,?,?,?,?,?,?)",
                             (session or "", graph_id or "", node, h, file, a, b))
            conn.commit()
        finally:
            conn.close()

    def finish(self, call_id, *, status, headers, is_sse, duration_ms, chunks):
        conn = self._conn()
        try:
            conn.execute("DELETE FROM chunks WHERE call_id=?", (call_id,))
            conn.executemany("INSERT INTO chunks VALUES (?,?,?)",
                             [(call_id, i, c) for i, c in enumerate(chunks)])
            conn.execute(
                "UPDATE calls SET status=?, headers=?, is_sse=?, duration_ms=?, complete=1 WHERE id=?",
                (status, json.dumps(headers), int(is_sse), duration_ms, call_id))
            conn.commit()
        finally:
            conn.close()

    @staticmethod
    def _row(r):
        if r is None:
            return None
        d = dict(r)
        d["headers"] = json.loads(d["headers"]) if d["headers"] else []
        return d

    @staticmethod
    def _skip(consumed):
        return f" AND id NOT IN ({','.join(str(int(i)) for i in consumed)})" if consumed else ""

    def find(self, kind, key, consumed, thread=None):
        """The oldest unused recording of this request; with `thread`, only one made in that run."""
        return self._row(self._run(
            "SELECT * FROM calls WHERE kind=? AND key=? AND complete=1" + self._skip(consumed)
            + (" AND thread_id=?" if thread else "") + " ORDER BY id LIMIT 1",
            (kind, key, thread) if thread else (kind, key), one=True))

    def next_by_name(self, kind, name, consumed):
        return self._row(self._run(
            "SELECT * FROM calls WHERE kind=? AND name=? AND complete=1" + self._skip(consumed)
            + " ORDER BY id LIMIT 1", (kind, name), one=True))

    def chunks(self, call_id):
        rows = self._run("SELECT data FROM chunks WHERE call_id=? ORDER BY seq", (call_id,))
        return [bytes(r["data"]) for r in rows]

    def calls(self):
        return [self._row(r) for r in self._run("SELECT * FROM calls ORDER BY id")]

    def thread_calls(self, thread_id):
        return [self._row(r) for r in self._run(
            "SELECT * FROM calls WHERE thread_id=? AND complete=1 ORDER BY id", (thread_id,))]

    def session_setup(self, session, graph_id):
        """({node: code row with source}, git row) of one recording session. No graph id matches any graph."""
        rows = self._run(
            "SELECT n.node, n.source_hash, n.file, n.line_start, n.line_end, c.source FROM node_code n"
            " LEFT JOIN code c USING (source_hash) WHERE n.session=? AND (n.graph_id=? OR ?='')"
            " ORDER BY n.graph_id=? ASC", (session or "", graph_id or "", graph_id or "", graph_id or ""))
        git = self._run("SELECT git_sha, git_dirty FROM sessions WHERE id=?", (session,), one=True)
        return {r["node"]: dict(r) for r in rows}, (dict(git) if git else None)

    def add_abstain(self, reason):
        self._run("INSERT INTO abstains(reason, at) VALUES (?,?)", (reason, time.time()), write=True)

    def start_trial(self, failed_thread=None, good_thread=None, restore=()) -> int:
        """Begin a new trial: replay processes see the new id and hand recordings out afresh.

        `failed_thread` is the recorded run the trial replays, `good_thread` the passing run whose behaviour the
        `restore` nodes get back: replay then serves an identical request the answer recorded in that run (see
        `Runtime.lookup`) instead of the oldest answer anyone recorded."""
        return self._run("INSERT INTO trials(at, failed_thread, good_thread, restore) VALUES (?,?,?,?)",
                         (time.time(), failed_thread, good_thread, json.dumps(list(restore))), write=True)

    def trial(self) -> dict:
        """The latest trial: {id, failed_thread, good_thread, restore}; id 0 when there is none."""
        row = self._run("SELECT * FROM trials ORDER BY id DESC LIMIT 1", one=True)
        if row is None:
            return {"id": 0, "failed_thread": None, "good_thread": None, "restore": []}
        return {"id": row["id"], "failed_thread": row["failed_thread"], "good_thread": row["good_thread"],
                "restore": json.loads(row["restore"] or "[]")}

    def trial_id(self) -> int:
        row = self._run("SELECT MAX(id) AS m FROM trials", one=True)
        return row["m"] or 0

    def mark_replay(self, pid):
        """A process serving this cassette in replay mode has started (G3 refuses to run without one)."""
        self._run("INSERT INTO replay_sessions(pid, at) VALUES (?,?)", (pid, time.time()), write=True)

    def replay_sessions(self) -> int:
        return self._run("SELECT COUNT(*) AS n FROM replay_sessions", one=True)["n"]

    def abstains(self):
        return [r["reason"] for r in self._run("SELECT reason FROM abstains ORDER BY id")]
