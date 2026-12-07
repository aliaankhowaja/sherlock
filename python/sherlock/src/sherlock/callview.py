"""`sherlock-rec calls`: one run's recorded calls grouped per node run, with each node's setup (code, git commit).

The cassette stores request bytes and response chunks; this reads them back into what a person wants to see:
for an LLM call the model, settings, messages, reply and tokens; for a tool its name, args and result. Rust
shows the JSON as it is (contract/calls.schema.json). With `against`, each step also says what changed since
the same node's run in a known-good thread.
"""

import json
import zlib

CAP = 8000  # characters kept per text field; `truncated` says when something was cut
SCHEMA = 1
_KEY_HEADERS = ("content-type", "content-encoding", "retry-after", "openai-model", "openai-version", "request-id",
                "x-request-id", "anthropic-version", "x-litellm-model-id", "x-litellm-response-cost")
_KEY_PREFIXES = ("x-ratelimit", "anthropic-ratelimit", "openai-")
_VOLATILE = ("id", "remaining", "reset", "date", "cost", "retry-after", "ms")  # differ run to run; not a "change"
_NOT_SETTINGS = {"messages", "system", "prompt", "input", "contents", "model", "tools", "stream"}


def _cap(text: str) -> str:
    return text if len(text) <= CAP else text[:CAP] + f"... [{len(text) - CAP} more characters]"


def _loads(raw: bytes):
    try:
        return json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return None


def _text(content) -> str:
    if isinstance(content, list):  # content blocks: keep the text ones
        return "\n".join(b.get("text", "") if isinstance(b, dict) else str(b) for b in content)
    return content if isinstance(content, str) else json.dumps(content)


def _key_headers(headers) -> dict:
    return {k.lower(): v for k, v in headers if k.lower() in _KEY_HEADERS or k.lower().startswith(_KEY_PREFIXES)}


def _body(chunks, headers) -> bytes:
    raw = b"".join(chunks)
    if any(k.lower() == "content-encoding" and "gzip" in v.lower() for k, v in headers):
        try:
            return zlib.decompress(raw, 47)
        except zlib.error:
            pass
    return raw


def _sse_events(raw: bytes):
    for line in raw.decode("utf-8", "replace").splitlines():
        if line.startswith("data:") and line[5:].strip() not in ("", "[DONE]"):
            ev = _loads(line[5:].strip().encode())
            if isinstance(ev, dict):
                yield ev


def _reply(data) -> tuple[str, dict]:
    """(reply text, tokens) from one OpenAI-style or Anthropic-style response body."""
    if not isinstance(data, dict):
        return "", {}
    usage = data.get("usage") or {}
    tokens = {"prompt": usage.get("prompt_tokens", usage.get("input_tokens")),
              "completion": usage.get("completion_tokens", usage.get("output_tokens")),
              "total": usage.get("total_tokens")}
    choices = data.get("choices")
    if choices:
        msg = choices[0].get("message") or {}
        text = _text(msg.get("content") or "")
        for tc in msg.get("tool_calls") or []:
            fn = tc.get("function") or {}
            text += f"\n[tool call] {fn.get('name')}({fn.get('arguments')})"
        return text, tokens
    return _text(data.get("content") or ""), tokens


def _sse_reply(raw: bytes) -> tuple[str, dict]:
    text, tokens = [], {}
    for ev in _sse_events(raw):
        for ch in ev.get("choices") or []:
            text.append((ch.get("delta") or {}).get("content") or "")
        if ev.get("type") == "content_block_delta":
            text.append((ev.get("delta") or {}).get("text") or "")
        _, t = _reply({"usage": ev.get("usage") or (ev.get("message") or {}).get("usage")})
        tokens.update({k: v for k, v in t.items() if v is not None})
    return "".join(text), tokens


def _llm(row, request, chunks, headers):
    messages = []
    if request.get("system"):
        messages.append({"role": "system", "content": _cap(_text(request["system"]))})
    for m in request.get("messages") or []:
        messages.append({"role": m.get("role"), "content": _cap(_text(m.get("content")))})
    if isinstance(request.get("prompt"), str):
        messages.append({"role": "user", "content": _cap(request["prompt"])})
    raw = _body(chunks, headers)
    reply, tokens = _sse_reply(raw) if row["is_sse"] else _reply(_loads(raw))
    return {"model": request.get("model"),
            "settings": {k: v for k, v in request.items() if k not in _NOT_SETTINGS},
            "tools": [(t.get("function") or t).get("name") for t in request.get("tools") or [] if isinstance(t, dict)],
            "messages": messages, "reply": _cap(reply), "tokens": tokens}


def _call(cassette, row) -> dict:
    chunks, headers = cassette.chunks(row["id"]), row["headers"]
    request = _loads(row["request"])
    out = {"id": row["id"], "kind": row["kind"], "name": row["name"], "status": row["status"],
           "duration_ms": row["duration_ms"], "headers": _key_headers(headers), "llm": None, "tool": None}
    if row["kind"] == "tool":
        out["ok"] = row["status"] == 0
        result = chunks[1].decode("utf-8", "replace") if len(chunks) > 1 else ""
        out["tool"] = {"name": row["name"], "args": request, "result": _cap(result)}
    else:
        out["ok"] = row["status"] is not None and 200 <= row["status"] < 400
        if isinstance(request, dict) and "model" in request and any(
                k in request for k in ("messages", "prompt", "input", "contents")):
            out["llm"] = _llm(row, request, chunks, headers)
    return out


def _setup(code: dict | None, git: dict | None) -> dict:
    if code:
        code = {"file": code["file"], "lines": [code["line_start"], code["line_end"]],
                "source_hash": code["source_hash"], "source": code["source"]}
    return {"code": code, "git_sha": git and git["git_sha"],
            "git_dirty": None if not git or git["git_dirty"] is None else bool(git["git_dirty"])}


def build(cassette, thread_id: str) -> dict:
    """Steps (one per node run that made calls) and `nodes`: the setup of every node of the graph that run used."""
    rows = cassette.thread_calls(thread_id)
    codes, git = cassette.session_setup(rows[0]["session"], rows[0]["graph_id"]) if rows else ({}, None)
    steps, seen = {}, {}
    for row in rows:
        key = row["task_id"] or (row["step"], row["node"])
        if key not in steps:
            seen[row["node"]] = seen.get(row["node"], -1) + 1
            steps[key] = {"step": row["step"], "checkpoint_step": None if row["step"] is None else row["step"] - 1,
                          "node": row["node"], "occurrence": seen[row["node"]],
                          "task_id": row["task_id"], "checkpoint_ns": row["checkpoint_ns"],
                          "setup": _setup(codes.get(row["node"]), git), "calls": []}
        steps[key]["calls"].append(_call(cassette, row))
    return {"schema": SCHEMA, "thread_id": thread_id, "graph_id": rows[0]["graph_id"] if rows else None,
            "session": rows[0]["session"] if rows else None,
            "nodes": {n: _setup(c, git) for n, c in codes.items()}, "steps": list(steps.values())}


def _stable(headers: dict) -> dict:
    return {k: v for k, v in headers.items() if not any(w in k for w in _VOLATILE)}


def _facts(step: dict) -> dict:
    calls, llms = step["calls"], [c["llm"] for c in step["calls"] if c["llm"]]
    return {"code": (step["setup"]["code"] or {}).get("source_hash"), "git": step["setup"]["git_sha"],
            "prompt": [l["messages"] for l in llms], "model": [l["model"] for l in llms],
            "settings": [l["settings"] for l in llms], "reply": [l["reply"] for l in llms],
            "headers": [_stable(c["headers"]) for c in calls],
            "tools": [(c["tool"]["name"], c["tool"]["args"]) for c in calls if c["tool"]]}


def _changed(a, b):
    """None when either side was not recorded (unknown), else whether they differ."""
    return None if a in (None, []) or b in (None, []) else a != b


def diff(step: dict, good: dict | None) -> dict:
    if good is None:
        return {"matched": False}
    a, b = _facts(step), _facts(good)
    return {"matched": True, "code_changed": _changed(a["code"], b["code"]),
            "git_changed": _changed(a["git"], b["git"]), "prompt_changed": _changed(a["prompt"], b["prompt"]),
            "model_changed": _changed(a["model"], b["model"]),
            "settings_changed": _changed(a["settings"], b["settings"]),
            "headers_changed": _changed(a["headers"], b["headers"]),
            "tools_changed": _changed(a["tools"], b["tools"]) if a["tools"] or b["tools"] else None,
            "reply_changed": _changed(a["reply"], b["reply"])}


def run_calls(cassette, thread_id: str, against: str | None = None) -> dict:
    out = build(cassette, thread_id)
    if against:
        other = build(cassette, against)
        good = {(s["node"], s["occurrence"]): s for s in other["steps"]}
        out["against"] = against
        out["node_diff"] = {n: {"code_changed": _changed((s["code"] or {}).get("source_hash"),
                                                         ((other["nodes"].get(n) or {}).get("code") or {}).get("source_hash")),
                                "git_changed": _changed(s["git_sha"], (other["nodes"].get(n) or {}).get("git_sha"))}
                            for n, s in out["nodes"].items()}
        for s in out["steps"]:
            s["diff"] = diff(s, good.get((s["node"], s["occurrence"])))
    return out
