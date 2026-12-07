"""Local stand-ins for the three things outside the app, so the example needs no account, key or network.

    payroll API     GET /v1/payroll/<applicant>   monthly income and employer     (data/payroll.json)   port 7401
    credit bureau   GET /v2/credit/<applicant>    credit score and monthly debts   (data/bureau.json)    port 7402
    chat model      POST /v1/chat/completions     scripted, deterministic replies                        port 7403

`start()` runs them in threads of the app's own process; graph.py calls it when it loads. A server whose port is
already taken is skipped (another copy of the app is serving it). Ports: PAYROLL_API_PORT, CREDIT_BUREAU_PORT,
LLM_STUB_PORT. The two data files are read on every request, so editing one changes the next answer.
"""

import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
REASONS = {
    "credit_score": "your credit score is below our minimum",
    "debt_to_income": "your monthly debts, with this instalment, would be too high for your income",
    "amount_too_high": "the amount is more than we lend for your income",
}


def _first(pattern: str, text: str, flags=re.I) -> str:
    return re.search(pattern, text, flags).group(1)


def read_application(text: str, system: str = "") -> dict:
    terse = "as short as possible" in system  # the stand-in follows the instructions it is given
    return {
        "amount": int(_first(r"loan of PKR ([\d,]+)", text).replace(",", "")),
        "years": int(_first(r"over (\d+) years?", text)),
        "stated_income": int(_first(r"(?:earn|salary is) PKR ([\d,]+)", text).replace(",", "")),
        "purpose": _first(r"\b(?:a|an) (.+?) loan", text) + ("" if terse else " loan"),
    }


def write_letter(system: str, text: str) -> str:
    rows = dict(line.split(": ", 1) for line in text.splitlines())
    first = rows["APPLICANT"].split()[0]
    brief = "as short as possible" in system
    what = "" if brief else f" for {rows['AMOUNT']} over {rows['TERM']}"
    hello = f"Dear {first}," if "TONE: formal" in system else f"Hi {first},"
    if rows["DECISION"] == "approved":
        return (f"{hello} good news: your {rows['PURPOSE']}{what} is pre-approved. "
                "A branch officer will contact you to finish the paperwork.")
    why = "; ".join(REASONS[r] for r in rows["REASONS"].split(", "))
    return (f"{hello} thank you for applying. We cannot pre-approve your {rows['PURPOSE']}{what} because {why}. "
            "You are welcome to apply again.")


def answer(body: dict) -> str:
    system, user = (m["content"] for m in body["messages"][:2])
    role = system.splitlines()[0].removeprefix("ROLE: ")
    if role == "application_reader":
        return json.dumps(read_application(user, system))
    if role == "letter_writer":
        return write_letter(system, user)
    raise ValueError(f"unknown role {role!r}")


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


def _record(version: str, kind: str, path: str, file: str, shape):
    m = re.fullmatch(rf"/{version}/{kind}/([\w-]+)", path)
    if not m:
        return 404, {"error": f"no such endpoint: {path}"}
    row = json.loads((DATA / file).read_text(encoding="utf-8")).get(m.group(1))
    return (200, {"applicant_id": m.group(1), **shape(row)}) if row else (404, {"error": "unknown applicant"})


def payroll_lookup(path: str):
    return _record("v1", "payroll", path, "payroll.json", lambda r: r)


def bureau_lookup(path: str):
    return _record("v2", "credit", path, "bureau.json", lambda r: r)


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
        ("PAYROLL_API_URL", "PAYROLL_API_PORT", 7401, _json_handler(payroll_lookup)),
        ("CREDIT_BUREAU_URL", "CREDIT_BUREAU_PORT", 7402, _json_handler(bureau_lookup)),
        ("LOAN_LLM_BASE_URL", "LLM_STUB_PORT", 7403, _ChatHandler),
    ):
        if not os.environ.get(url_var):
            _serve(int(os.environ.get(port_var, port)), handler)
