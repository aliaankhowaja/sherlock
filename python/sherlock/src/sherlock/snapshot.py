"""What the user's setup was when a run was recorded: the project's git commit, and each graph node's code.

The git state is written once per `sherlock-rec run` session. The node code is read from the compiled graph
(`Pregel.nodes[name].bound.func`) the first time a run starts on it, and stored once per distinct source hash.
"""

import functools
import hashlib
import inspect
import os
import subprocess
import threading

from sherlock.runtime import warn


def git_state(cwd) -> tuple[str | None, bool | None]:
    """(commit sha, has uncommitted changes) of the project at `cwd`; (None, None) when it is not a git repo."""
    def git(*args):
        return subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, timeout=10, check=True).stdout
    try:
        return git("rev-parse", "HEAD").strip(), bool(git("status", "--porcelain").strip())
    except (OSError, subprocess.SubprocessError):
        return None, None


def node_function(bound):
    """The user's function behind a compiled node, or None (a chain, a ToolNode, a class the user did not write)."""
    fn = getattr(bound, "func", None) or getattr(bound, "afunc", None)
    while True:
        if isinstance(fn, functools.partial):
            fn = fn.func
        elif getattr(fn, "__wrapped__", None) is not None:
            fn = fn.__wrapped__
        else:
            break
    return fn if callable(fn) and (inspect.isfunction(fn) or inspect.ismethod(fn)) else None


def graph_code(graph) -> list[tuple]:
    """[(node, source_hash, source, file, line_start, line_end)] for each node whose source can be read."""
    out = []
    for name, node in graph.nodes.items():
        fn = node_function(getattr(node, "bound", None))
        if fn is None or name.startswith("__"):
            continue
        try:
            lines, start = inspect.getsourcelines(fn)
            file = inspect.getsourcefile(fn)
        except (OSError, TypeError):
            continue
        src = "".join(lines)
        out.append((name, hashlib.sha256(src.encode()).hexdigest(), src, file, start, start + len(lines) - 1))
    return out


def _store(rt, graph_id, nodes):
    try:
        rt.cassette.add_node_code(os.environ.get("SHERLOCK_SESSION"), graph_id, nodes)
    except Exception as exc:
        warn("storing node code", exc)


def patch(module, rt):
    """Snapshot a graph's node code when a run starts on it. `Pregel._defaults` runs once per stream/astream."""
    Pregel = module.Pregel
    if getattr(Pregel._defaults, "_sherlock_orig", None) or rt.replaying:
        return
    orig, seen = Pregel._defaults, set()

    @functools.wraps(orig)
    def _defaults(self, config, *args, **kwargs):
        try:
            graph_id = ((config or {}).get("configurable") or {}).get("graph_id") or ""
            nodes = graph_code(self)
            key = (graph_id, tuple((n[0], n[1]) for n in nodes))
            if nodes and key not in seen:
                seen.add(key)
                # A thread: `langgraph dev` forbids blocking (sqlite) calls on its event loop, where this runs.
                threading.Thread(target=_store, args=(rt, graph_id, nodes), daemon=True).start()
        except Exception as exc:  # never break the user's run
            warn("snapshotting node code", exc)
        return orig(self, config, *args, **kwargs)

    _defaults._sherlock_orig = orig
    Pregel._defaults = _defaults
