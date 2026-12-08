"""Local stand-ins for the two things outside the app, so the example needs no account, key or network.

    menu service   GET /v1/menu                  the items and their prices   (data/menu.json)   port 7501
    chat model     POST /v1/chat/completions     scripted, deterministic replies                 port 7502

`start()` runs them in threads of the app's own process; graph.py calls it when it loads. A server whose port is
already taken is skipped (another copy of the app is serving it). Ports: MENU_API_PORT, LLM_STUB_PORT.
The data file is read on every request, so editing it changes the next answer.
"""

import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"


def _first(pattern: str, text: str, flags=re.I) -> str:
    return re.search(pattern, text, flags).group(1)


def read_order(text: str, system: str = "") -> dict:
    terse = "as short as possible" in system  # the stand-in follows the instructions it is given
    menu = json.loads((DATA / "menu.json").read_text(encoding="utf-8"))["items"]
    items = [{"item": name, "qty": int(m.group(1))} for name in menu if (m := re.search(rf"(\d+) {name}s?\b", text, re.I))]
    parts = [f"{i['qty']} {i['item'].capitalize()}" if terse else f"{i['qty']} x {i['item'].capitalize()}" for i in items]
    return {
        "name": _first(r"I'm (\w+)", text),
        "items": items,
        "delivery": "deliver" in text.lower(),
        "card_balance": int(_first(r"card has PKR ([\d,]+)", text).replace(",", "")),
        "summary": ", ".join(parts),
    }


def write_letter(system: str, text: str) -> str:
    rows = dict(line.split(": ", 1) for line in text.splitlines())
    brief = "as short as possible" in system
    what = "" if brief else f" ({rows['ORDER']})"
    hello = f"Dear {rows['CUSTOMER']}," if "TONE: formal" in system else f"Hi {rows['CUSTOMER']},"
    if rows["VERDICT"] == "covered":
        return f"{hello} good news: your order{what} is covered by your card. We are cooking it now."
    return (f"{hello} sorry: your order{what} is not covered by your card. "
            "Please top up your card or change the order, and ask again.")


def answer(body: dict) -> str:
    system, user = (m["content"] for m in body["messages"][:2])
    role = system.splitlines()[0].removeprefix("ROLE: ")
    if role == "order_reader":
        return json.dumps(read_order(user, system))
    if role == "receipt_writer":
        return write_letter(system, user)
    raise ValueError(f"unknown role {role!r}")


def menu_lookup(path: str):
    if path != "/v1/menu":
        return 404, {"error": f"no such endpoint: {path}"}
    return 200, json.loads((DATA / "menu.json").read_text(encoding="utf-8"))


def _json_handler(lookup):
    """A GET handler: lookup(path) returns (status, document)."""
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            status, doc = lookup(self.path)
            _send(self, status, doc)

        def log_message(self, *args):
            pass
    return Handler


def _send(handler, status: int, doc: dict) -> None:
    data = json.dumps(doc).encode()
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(data)))
    handler.end_headers()
    handler.wfile.write(data)


class _ChatHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        try:
            content, status = answer(body), 200
        except Exception as exc:  # a bad request gets a readable error, not a hang
            content, status = f"stub cannot answer: {exc}", 400
        reply = {"id": "stub", "object": "chat.completion", "model": body.get("model", "stub"),
                 "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}]}
        _send(self, status, reply if status == 200 else {"error": {"message": content}})

    def log_message(self, *args):
        pass


class _Server(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"  # on Windows this setting would let a second process share the port
    daemon_threads = True


def _serve(port: int, handler) -> bool:
    try:
        server = _Server(("127.0.0.1", port), handler)
    except OSError:
        return False
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return True


def start() -> None:
    """Start the stand-ins whose port is free and whose URL is not pointed somewhere else."""
    for url_var, port_var, port, handler in (
        ("MENU_API_URL", "MENU_API_PORT", 7501, _json_handler(menu_lookup)),
        ("LUNCH_LLM_BASE_URL", "LLM_STUB_PORT", 7502, _ChatHandler),
    ):
        if not os.environ.get(url_var):
            _serve(int(os.environ.get(port_var, port)), handler)
