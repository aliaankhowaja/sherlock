"""Test inputs: `tests/inputs.jsonl` (or `.csv`) -> test cases, and writing accepted answers back.

One JSON object per line: {"id": ..., "graph": ... (optional), "input": {...graph input state...},
"expected": ... (optional: the value of the check's output_key), "context": {...} (optional: run settings,
merged over the project's `context_file`)}. A CSV has `id`, one column per input key
(values are strings, empty cells are left out) and an optional `expected` column. Every problem in the file is
reported with its line number, all at once.
"""

import csv
import io
import json
import os
import shutil
import tempfile
from dataclasses import dataclass
from pathlib import Path

KEYS = {"id", "graph", "input", "expected", "context"}


class InputsError(Exception):
    """The inputs file is unusable. `errors` has one line-numbered message per problem."""

    def __init__(self, errors: list[str]):
        super().__init__("\n".join(errors))
        self.errors = errors


@dataclass
class Case:
    id: str
    input: dict
    graph: str | None
    line: int
    has_expected: bool = False
    expected: object = None
    context: dict | None = None


def _rows(path: Path, errors: list[str]):
    """(line, record) pairs; a line that is not an object is reported and skipped."""
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".csv":
        reader = csv.DictReader(text.splitlines())
        names = reader.fieldnames or []
        if "id" not in names:
            errors.append(f"{path.name}:1: the header needs an `id` column")
            return
        if len(set(names)) != len(names):
            errors.append(f"{path.name}:1: the header repeats a column name")
            return
        for row in reader:
            if None in row:
                errors.append(f"{path.name}:{reader.line_num}: more cells than header columns")
                continue
            rec = {"id": (row.pop("id") or "").strip()}
            expected = row.pop("expected", "")
            rec["input"] = {k: v for k, v in row.items() if v != ""}
            if expected != "":
                rec["expected"] = expected
            yield reader.line_num, rec
        return
    for n, raw in enumerate(text.splitlines(), 1):
        if not raw.strip():
            continue
        try:
            obj = json.loads(raw)
        except ValueError as exc:
            errors.append(f"{path.name}:{n}: not valid JSON: {exc}")
            continue
        if not isinstance(obj, dict):
            errors.append(f"{path.name}:{n}: expected a JSON object, got {type(obj).__name__}")
            continue
        yield n, obj


def load_cases(path: Path | str) -> list[Case]:
    path = Path(path)
    if not path.is_file():
        raise InputsError([f"{path}: no such file"])
    errors: list[str] = []
    cases: list[Case] = []
    seen: dict[str, int] = {}
    for n, obj in _rows(path, errors):
        where, before = f"{path.name}:{n}", len(errors)
        for key in sorted(set(obj) - KEYS):
            errors.append(f"{where}: unknown key {key!r} (allowed: id, graph, input, expected, context)")
        tid = obj.get("id")
        if not isinstance(tid, str) or not tid.strip():
            errors.append(f"{where}: `id` must be a non-empty string")
        elif tid in seen:
            errors.append(f"{where}: duplicate id {tid!r} (first used on line {seen[tid]})")
        else:
            seen[tid] = n
        if not isinstance(obj.get("input"), dict):
            errors.append(f"{where}: `input` must be an object (the graph's input state)")
        if "graph" in obj and not (isinstance(obj["graph"], str) and obj["graph"]):
            errors.append(f"{where}: `graph` must be a non-empty string")
        if "expected" in obj and obj["expected"] is None:
            errors.append(f"{where}: `expected` cannot be null; leave it out to use the project's check file")
        if "context" in obj and not isinstance(obj["context"], dict):
            errors.append(f"{where}: `context` must be an object (run settings for this test)")
        if len(errors) == before:
            cases.append(Case(tid, obj["input"], obj.get("graph"), n, "expected" in obj, obj.get("expected"),
                              obj.get("context")))
    if not errors and not cases:
        errors.append(f"{path.name}: no test cases")
    if errors:
        raise InputsError(errors)
    return cases


def resolve_graphs(cases: list[Case], project: Path, only: str | None = None) -> list[Case]:
    """Give every case its graph (the only one in langgraph.json, or `only`); keep just `only`'s cases."""
    cfg = project / "langgraph.json"
    try:
        graphs = list(json.loads(cfg.read_text(encoding="utf-8")).get("graphs") or {})
    except (OSError, ValueError, AttributeError) as exc:
        raise InputsError([f"{cfg}: cannot read the project's graphs: {exc}"]) from exc
    default = only or (graphs[0] if len(graphs) == 1 else None)
    errors = []
    if only and only not in graphs:
        errors.append(f"--graph {only!r} is not in langgraph.json (graphs: {', '.join(graphs)})")
    for c in cases:
        c.graph = c.graph or default
        if c.graph is None:
            errors.append(f"line {c.line} ({c.id}): `graph` is required: langgraph.json has several graphs "
                          f"({', '.join(graphs)})")
        elif c.graph not in graphs:
            errors.append(f"line {c.line} ({c.id}): graph {c.graph!r} is not in langgraph.json "
                          f"(graphs: {', '.join(graphs)})")
    kept = [c for c in cases if not only or c.graph == only]
    if not errors and not kept:
        errors.append(f"no test case is for graph {only!r}")
    if errors:
        raise InputsError(errors)
    return kept


def accept(path: Path | str, values: dict[str, object]) -> None:
    """Set `expected` on the cases named in `values` ({id: value}); every other line keeps its place and text."""
    path = Path(path)
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".csv":
        rows = list(csv.DictReader(text.splitlines()))
        names = [*(rows[0].keys() if rows else ["id"])]
        names += [] if "expected" in names else ["expected"]
        for row in rows:
            if row["id"].strip() in values:
                v = values[row["id"].strip()]
                row["expected"] = v if isinstance(v, str) else json.dumps(v, sort_keys=True)
        out = io.StringIO()
        w = csv.DictWriter(out, names, lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
        new = out.getvalue()
    else:
        lines = text.splitlines(keepends=True)
        for i, raw in enumerate(lines):
            try:
                obj = json.loads(raw)
            except ValueError:
                continue
            if isinstance(obj, dict) and obj.get("id") in values:
                obj["expected"] = values[obj["id"]]
                lines[i] = json.dumps(obj, ensure_ascii=False) + raw[len(raw.rstrip("\r\n")):]
        new = "".join(lines)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(new)
        shutil.copymode(path, tmp)
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
