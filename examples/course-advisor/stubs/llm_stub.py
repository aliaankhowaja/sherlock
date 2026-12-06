"""A tiny stand-in for an OpenAI-compatible chat endpoint, so the example needs no API key.

It answers the three roles of the advisor (request_reader, advisor, writer) with scripted, deterministic replies:
the same question always gets the same answer. Point the app at a real model with ADVISOR_LLM_BASE_URL instead.

    python stubs/llm_stub.py            # listens on 127.0.0.1:$LLM_STUB_PORT (default 3211)
"""

import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOPICS = {  # topic -> how it is written in a request
    "AI": r"\bai\b|artificial intelligence",
    "Machine Learning": r"machine learning|\bml\b",
    "Databases": r"database",
    "Networks": r"network",
    "Operating Systems": r"operating system|\bos\b",
    "Compilers": r"compiler",
    "Software Engineering": r"software engineering",
    "Web Engineering": r"web engineering|\bweb\b",
    "Information Security": r"security",
    "Statistics": r"statistic",
}
DAYS = {"monday": "Mon", "tuesday": "Tue", "wednesday": "Wed", "thursday": "Thu", "friday": "Fri"}


def read_request(text: str) -> dict:
    lowered = text.lower()
    found = [(m.start(), topic) for topic, pattern in TOPICS.items() if (m := re.search(pattern, lowered))]
    avoid = [DAYS[day] for day in re.findall(r"no (monday|tuesday|wednesday|thursday|friday)s?", lowered)]
    return {"topics": [topic for _, topic in sorted(found)], "avoid_days": avoid}


def advise(text: str) -> dict:
    rows = dict(line.split(": ", 1) for line in text.splitlines() if re.match(r"^[A-Z ]+: ", line))
    done = set(rows.get("COMPLETED", "").split(", "))
    wanted = [t for t in rows.get("WANTED TOPICS", "").split(", ") if t]
    catalog = [line.split(" | ") for line in text.split("CATALOG:\n", 1)[1].splitlines()]
    picks = []
    for topic in wanted:
        for code, _title, topics in catalog:
            if code not in done and code not in picks and topic in topics.removeprefix("topics: ").split(", "):
                picks.append(code)
                break
    return {"courses": picks}


def write(system: str, text: str) -> str:
    tone = re.search(r"TONE: (\w+)", system).group(1)
    rows = dict(line.split(": ", 1) for line in text.splitlines())
    first = rows["STUDENT"].split()[0]
    if tone == "brief":
        return f"{first}: plan for {rows['COURSES']}."
    return (f"Hi {first}, here is a plan built around {rows['TOPICS'].lower()}. "
            f"It covers {rows['COURSES']}; check the schedule and fees below before you register.")


def answer(body: dict) -> str:
    system, user = (m["content"] for m in body["messages"][:2])
    role = system.splitlines()[0].removeprefix("ROLE: ")
    if role == "request_reader":
        return json.dumps(read_request(user))
    if role == "advisor":
        return json.dumps(advise(user))
    if role == "writer":
        return write(system, user)
    raise ValueError(f"unknown role {role!r}")


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        try:
            content, status = answer(body), 200
        except Exception as exc:  # a bad request gets a readable error, not a hang
            content, status = f"stub cannot answer: {exc}", 400
        reply = {"id": "stub", "object": "chat.completion", "model": body.get("model", "stub"),
                 "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}]}
        data = json.dumps(reply if status == 200 else {"error": {"message": content}}).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("LLM_STUB_PORT", "3211"))), Handler).serve_forever()
