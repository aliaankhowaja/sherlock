"""Deterministic stand-in for the grading model: an OpenAI-compatible server on 127.0.0.1.

    python -m exam_grader.stub_llm [PORT]        (default 5188)

It follows the three prompts in graph.py with fixed rules, so every run of the same input gives the same answer.
It is not a language model: the point is a stable, offline team that Sherlock can record and replay.
"""

import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from exam_grader.llm import STUB_PORT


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


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
        prompt = body["messages"][-1]["content"]
        content = TASKS[prompt.split("\n", 1)[0].removeprefix("TASK: ")](prompt)
        out = json.dumps({"id": "stub-1", "object": "chat.completion", "model": body.get("model", "stub-1"),
                          "choices": [{"index": 0, "finish_reason": "stop",
                                       "message": {"role": "assistant", "content": content}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


def serve(port: int = STUB_PORT) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", port), _Handler)


if __name__ == "__main__":
    serve(int(sys.argv[1]) if len(sys.argv) > 1 else STUB_PORT).serve_forever()
