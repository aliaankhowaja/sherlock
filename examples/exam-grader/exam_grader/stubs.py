"""Stand-ins for the outside services of the exam grader, so it runs on a laptop with no account, key or network.

    the course services   GET  /rubric/<exam>?weights=2026.2   questions, weights and deadline of an exam
                          POST /sandbox/run                    run a student's code against a question's tests
                          POST /similarity                     how much text already appears in earlier cohorts' answers
    a grading model       POST /v1/chat/completions            scripted rules, the same question gets the same answer

Both are started inside the app process when graph.py loads (each only if its port is free), so `langgraph dev`
alone runs everything. To use real ones, set EXAM_SERVICES_URL, or LLM_BASE_URL (plus LLM_MODEL, LLM_API_KEY).
"""

import builtins
import json
import os
import re
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

SERVICES_PORT = int(os.environ.get("EXAM_SERVICES_PORT", "7201"))
LLM_PORT = int(os.environ.get("LLM_STUB_PORT", "7202"))

# ---------------------------------------------------------------- the rubric service

DEADLINE = "2026-03-10T23:59:00"
_WEIGHTS = {  # the weights the course approved for each rubric version (each sums to 100)
    "2025.1": {"Q1": 30, "Q2": 30, "Q3": 20, "Q4": 20},
    "2026.2": {"Q1": 20, "Q2": 25, "Q3": 30, "Q4": 25},
}
_QUESTIONS = [
    {"id": "Q1", "type": "code", "title": "is_palindrome(s): ignore case, spaces and punctuation"},
    {"id": "Q2", "type": "code", "title": "fib(n): the n-th Fibonacci number"},
    {"id": "Q3", "type": "written", "title": "Explain recursion versus iteration", "criteria": [
        {"id": "c1", "text": "recursion needs a base case", "keywords": ["base case"]},
        {"id": "c2", "text": "recursion uses the call stack", "keywords": ["stack"]},
        {"id": "c3", "text": "iteration uses a loop", "keywords": ["loop"]}]},
    {"id": "Q4", "type": "written", "title": "When is a hash map better than a list?", "criteria": [
        {"id": "c1", "text": "lookup by key is constant time", "keywords": ["constant time", "o(1)"]},
        {"id": "c2", "text": "it costs extra memory", "keywords": ["memory"]},
        {"id": "c3", "text": "entries are found by key, not position", "keywords": ["key"]}]},
]


def rubric(exam_id, weights_version):
    weights = _WEIGHTS[weights_version]
    return {"exam_id": exam_id, "weights_version": weights_version, "deadline": DEADLINE,
            "questions": [{**q, "weight": weights[q["id"]]} for q in _QUESTIONS]}


# ---------------------------------------------------------------- the code sandbox service

# Each test: (call, expected, simulated seconds in a real sandbox).
_TESTS = {
    "Q1": [("is_palindrome('A man, a plan, a canal: Panama')", True, 0.1), ("is_palindrome('race a car')", False, 0.1),
           ("is_palindrome('')", True, 0.1), ("is_palindrome('No lemon, no melon')", True, 0.1)],
    "Q2": [("fib(0)", 0, 0.1), ("fib(1)", 1, 0.1), ("fib(10)", 55, 0.2),
           ("fib(30)", 832040, 2.0), ("fib(35)", 9227465, 3.0)],
}
_SAFE = {n: getattr(builtins, n)
         for n in ("range", "len", "str", "int", "min", "max", "sum", "sorted", "enumerate", "reversed", "isinstance",
                   "list", "dict", "set", "tuple", "abs", "bool", "all", "any", "zip")}


def run_tests(question_id, code, timeout_s):
    """A test slower than timeout_s times out. Stub only: it exec()s the code in-process with a small builtins set
    and simulates the run time. A real deployment calls an isolated sandbox, never exec()."""
    scope: dict = {"__builtins__": _SAFE}
    try:
        exec(code, scope)  # noqa: S102
    except Exception:
        scope = {}
    out = []
    for i, (call, expected, seconds) in enumerate(_TESTS[question_id], 1):
        if seconds > timeout_s:
            status = "timeout"
        else:
            try:
                status = "pass" if eval(call, scope) == expected else "fail"  # noqa: S307
            except Exception:
                status = "fail"
        out.append({"test": f"{question_id}.t{i}", "status": status})
    return out


# ---------------------------------------------------------------- the similarity service

_CORPUS = [  # previous cohorts' model answers
    "recursion needs a base case so the calls stop and each call sits on the call stack while iteration is a loop "
    "that reuses the same memory",
    "a hash map gives constant time lookup by key at the cost of extra memory while a list must be scanned in order",
]


def _shingles(text):
    words = re.findall(r"[a-z0-9]+", text.lower())
    return {tuple(words[i:i + 3]) for i in range(len(words) - 2)}


def similarity(text):
    """How much of the text (3-word phrases) already appears in earlier cohorts' answers."""
    mine = _shingles(text)
    overlaps = [len(mine & _shingles(doc)) for doc in _CORPUS]
    total = len(mine & set().union(*map(_shingles, _CORPUS)))
    return {"similarity": round(total / len(mine), 2) if mine else 0.0,
            "closest_source": f"cohort-2025-model-answer-{overlaps.index(max(overlaps)) + 1}"}


class ServicesHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        parts = url.path.strip("/").split("/")
        try:
            if parts[0] == "rubric":
                return reply(self, 200, rubric(parts[1], parse_qs(url.query)["weights"][0]))
        except (KeyError, IndexError) as exc:
            return reply(self, 404, {"error": f"not found: {exc!r}"})
        reply(self, 404, {"error": "not found"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        if self.path == "/sandbox/run":
            return reply(self, 200, run_tests(body["question_id"], body["code"], body["timeout_s"]))
        if self.path == "/similarity":
            return reply(self, 200, similarity(body["text"]))
        reply(self, 404, {"error": "not found"})

    def log_message(self, *args):
        pass


# ---------------------------------------------------------------- the stand-in grading model

def _extract(prompt: str) -> str:
    text = prompt.split("SUBMISSION:\n", 1)[1]
    parts = re.split(r"^### (Q\d+)\s*$", text, flags=re.M)
    return json.dumps({qid: body.strip() for qid, body in zip(parts[1::2], parts[2::2])})


def _grade(prompt: str) -> str:
    strict = "Be strict" in prompt
    answer = prompt.split("ANSWER:\n", 1)[1].lower()
    has_example = "for example" in answer or "e.g." in answer
    met = []
    for line in prompt.split("CRITERIA:\n", 1)[1].split("ANSWER:\n", 1)[0].strip().splitlines():
        cid, keywords, _ = (p.strip() for p in line.split("|", 2))
        if any(k.strip() in answer for k in keywords.removeprefix("keywords:").split(",")) and (has_example or not strict):
            met.append(cid)
    return json.dumps({"met": met})


def _feedback(prompt: str) -> str:
    data = json.loads(prompt.split("DATA: ", 1)[1])
    if data["style"] == "terse":
        return "See your marks."
    strong = ", ".join(q for q, b in data["bands"].items() if b == "strong") or "none"
    weak = ", ".join(q for q, b in data["bands"].items() if b == "weak") or "none"
    text = f"Strong: {strong}. Revise: {weak}."
    if data["days_late"]:
        text += f" Submitted {data['days_late']} day(s) after the deadline."
    if data["integrity_flag"]:
        text += " Marks are held for an academic-integrity review."
    return text


TASKS = {"extract_answers": _extract, "grade_answer": _grade, "write_feedback": _feedback}


class LLMHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        prompt = body["messages"][-1]["content"]
        content = TASKS[prompt.split("\n", 1)[0].removeprefix("TASK: ")](prompt)
        chosen = {"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}
        reply(self, 200, {"id": "stub-1", "object": "chat.completion", "model": body.get("model", "stub-1"),
                          "choices": [chosen]})

    def log_message(self, *args):
        pass


# ---------------------------------------------------------------- starting them

def reply(handler, status, body):
    data = json.dumps(body).encode()
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json")
    handler.send_header("Content-Length", str(len(data)))
    handler.end_headers()
    handler.wfile.write(data)


def _free(port: int) -> bool:
    with socket.socket() as probe:
        return probe.connect_ex(("127.0.0.1", port)) != 0


def start() -> None:
    """Start each stand-in in this process, unless its port is taken or a real service is configured."""
    for url_env, port, handler in (("EXAM_SERVICES_URL", SERVICES_PORT, ServicesHandler),
                                   ("LLM_BASE_URL", LLM_PORT, LLMHandler)):
        if url_env not in os.environ and _free(port):
            server = ThreadingHTTPServer(("127.0.0.1", port), handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()


if __name__ == "__main__":  # `python -m exam_grader.stubs`: just the stand-ins, until Ctrl-C
    start()
    threading.Event().wait()
