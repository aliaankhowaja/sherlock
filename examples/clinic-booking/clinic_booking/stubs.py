"""Local stand-ins for the three things outside the app, so the example needs no account, key or network.

    clinic timetable   GET /v1/slots?department=...          the open slots     (policy.SCHEDULE)    port 7701
    insurer service    GET /v1/coverage?insurer=&plan=       what a plan pays   (data/insurers.json) port 7702
    chat model         POST /v1/chat/completions             scripted, deterministic replies         port 7703

`start()` runs them in threads of the app's own process; graph.py calls it when it loads. A server whose port is
already taken is skipped (another copy of the app is serving it). Ports: CLINIC_API_PORT, INSURER_API_PORT, LLM_STUB_PORT.
The insurer data file is read on every request, so editing it changes the next answer.
"""

import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from clinic_booking import policy

DATA = Path(__file__).resolve().parent / "data"
SYMPTOMS = ["fever", "cough", "stomach ache", "headache", "ear ache", "sore throat", "back pain", "rash", "eczema",
            "acne", "itchy skin"]


def _first(pattern: str, text: str, flags=re.I) -> str:
    return re.search(pattern, text, flags).group(1)


def read_patient(text: str, system: str = "") -> dict:
    terse = "as short as possible" in system  # the stand-in follows the instructions it is given
    symptom = next(s for s in SYMPTOMS if s in text.lower())
    days = 0 if "since this morning" in text.lower() else int(_first(r"for (\d+) days?", text))
    by = re.search(r"by (monday|tuesday|wednesday|thursday|friday)", text, re.I)
    plan = re.search(r"Insurer: (\w+), plan (\w+)", text)
    lasted = f"{symptom}, {days} days" if terse else f"{symptom} for {days} days" if days else f"{symptom} since this morning"
    return {
        "name": _first(r"I'm (\w+)", text),
        "age": int(_first(r"(\d+)[- ]years?[- ]old", text)),
        "symptom": symptom,
        "days": days,
        "urgent_words": bool(re.search(r"urgent|emergency|asap|today", text, re.I)),
        "by_day": policy.DAYS.index(by.group(1).capitalize()) if by else None,
        "insurer": plan.group(1) if plan else None,
        "plan": plan.group(2) if plan else None,
        "summary": lasted[0].upper() + lasted[1:] if terse else lasted,
    }


def write_letter(system: str, text: str) -> str:
    rows = dict(line.split(": ", 1) for line in text.splitlines())
    brief = "as short as possible" in system
    what = "" if brief else f" ({rows['REQUEST']})"
    hello = f"Dear {rows['PATIENT']}," if "TONE: formal" in system else f"Hi {rows['PATIENT']},"
    if rows["OUTCOME"] == "BOOKED":
        return f"{hello} good news: your appointment{what} is booked with {rows['DOCTOR']} on {rows['WHEN']}."
    return (f"{hello} sorry: there is no slot{what} that fits this week. "
            "Please call the front desk and we will find a time.")


def answer(body: dict) -> str:
    system, user = (m["content"] for m in body["messages"][:2])
    role = system.splitlines()[0].removeprefix("ROLE: ")
    if role == "intake_reader":
        return json.dumps(read_patient(user, system))
    if role == "confirmation_writer":
        return write_letter(system, user)
    raise ValueError(f"unknown role {role!r}")


def clinic_lookup(path: str):
    url = urlparse(path)
    dept = parse_qs(url.query).get("department", [""])[0]
    if url.path != "/v1/slots" or dept not in policy.SCHEDULE:
        return 404, {"error": f"no such endpoint or department: {path}"}
    return 200, {"department": dept, "slots": policy.SCHEDULE[dept]}


def insurer_lookup(path: str):
    url = urlparse(path)
    query = parse_qs(url.query)
    plans = json.loads((DATA / "insurers.json").read_text(encoding="utf-8"))
    key = f"{query.get('insurer', [''])[0]} {query.get('plan', [''])[0]}".lower()
    if url.path != "/v1/coverage" or key not in plans["plans"]:
        return 404, {"error": f"no such plan: {path}"}
    return 200, {"unit": plans["unit"], "plan": key, "coverage": plans["plans"][key]}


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
        ("CLINIC_API_URL", "CLINIC_API_PORT", 7701, _json_handler(clinic_lookup)),
        ("INSURER_API_URL", "INSURER_API_PORT", 7702, _json_handler(insurer_lookup)),
        ("CLINIC_LLM_BASE_URL", "LLM_STUB_PORT", 7703, _ChatHandler),
    ):
        if not os.environ.get(url_var):
            _serve(int(os.environ.get(port_var, port)), handler)
