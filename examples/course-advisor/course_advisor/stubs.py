"""Stand-ins for the two outside services, so the advisor runs on a laptop with no account, key or network.

    the university's systems   GET /v2.1/students/<id>/transcript     student records (v2.2: transfer credits moved)
                               GET /catalog/<edition>/courses         the course catalog
                               GET /timetable/<snapshot>/sections?course=CS401
                               GET /v2.3/fees?course=CS401&credits=3  v2.3: price of the whole course; v2.4: of ONE credit hour
    a chat model               POST /v1/chat/completions              scripted, the same question gets the same answer

Both are started inside the app process when graph.py loads (each only if its port is free), so `langgraph dev`
alone runs everything. Every version and edition is always served: which one the app asks for is the app's own
setting (config.yaml). To use a real service, set UNIVERSITY_API_URL or ADVISOR_LLM_BASE_URL.
"""

import json
import os
import re
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

UNIVERSITY_PORT = int(os.environ.get("UNIVERSITY_API_PORT", "7101"))
LLM_PORT = int(os.environ.get("LLM_STUB_PORT", "7102"))

# ---------------------------------------------------------------- the university's data

PER_CREDIT_HOUR = 18000  # PKR

BASE = ["CS101", "CS201", "MATH101"]
STUDENTS = {  # id: (name, gpa, standing, completed here, transferred in)
    "S1001": ("Ayesha Khan", 3.62, "Dean's list", BASE + ["MATH201"], []),
    "S1002": ("Bilal Ahmed", 2.90, "Good standing", BASE, []),
    "S1003": ("Hina Malik", 3.20, "Good standing", BASE, []),
    "S1004": ("Omar Farooq", 1.90, "Probation", BASE, []),
    "S1005": ("Sana Iqbal", 3.10, "Good standing", ["CS101", "MATH101"], ["CS201", "MATH201"]),
    "S1006": ("Usman Tariq", 3.30, "Good standing", BASE + ["MATH201", "CS320", "CS401"], []),
    "S1007": ("Zainab Ali", 2.80, "Good standing", BASE + ["CS320"], []),
    "S1008": ("Hamza Raza", 3.00, "Good standing", BASE, []),
    "S1009": ("Maryam Nawaz", 3.70, "Dean's list", BASE + ["MATH201", "CS401"], []),
    "S1010": ("Daniyal Sheikh", 3.40, "Good standing", BASE, []),
}

COURSES = [  # code, title, credit hours, topics, prerequisites
    ("CS201", "Data Structures", 3, [], []),
    ("CS310", "Database Systems", 3, ["Databases"], ["CS201"]),
    ("CS320", "Computer Networks", 3, ["Networks"], ["CS201"]),
    ("CS330", "Operating Systems", 3, ["Operating Systems"], ["CS201"]),
    ("CS340", "Compiler Construction", 3, ["Compilers"], ["CS201"]),
    ("CS350", "Software Engineering", 3, ["Software Engineering"], []),
    ("CS360", "Web Engineering", 3, ["Web Engineering"], ["CS201"]),
    ("CS401", "Artificial Intelligence", 3, ["AI"], ["CS201"]),
    ("CS402", "Machine Learning", 3, ["Machine Learning"], ["CS401", "MATH201"]),
    ("CS420", "Information Security", 3, ["Information Security"], ["CS320"]),
    ("MATH201", "Probability and Statistics", 3, ["Statistics"], []),
]
OLD_CODES = {"CS310": "CS305"}  # the 2024-08 catalog still lists databases under their old code

MW, TT = ["Mon", "Wed"], ["Tue", "Thu"]


def section(sid, days, start, end):
    return {"id": sid, "days": days, "start": start, "end": end}


SECTIONS = {  # course -> sections, in the order the timetable service lists them
    "CS201": [section("A", MW, "08:30", "10:00")],
    "CS330": [section("A", MW, "08:30", "10:00")],
    "CS401": [section("A", MW, "10:00", "11:30")],
    "CS402": [section("A", MW, "11:30", "13:00")],
    "CS350": [section("A", MW, "14:00", "15:30")],
    "CS360": [section("A", MW, "16:00", "17:30")],
    "CS340": [section("A", TT, "08:30", "10:00")],
    "CS420": [section("A", TT, "10:00", "11:30")],
    "CS310": [section("A", TT, "11:30", "13:00")],
    "CS320": [section("A", TT, "14:00", "15:30"), section("B", ["Fri"], "09:00", "12:00")],
    "MATH201": [section("A", TT, "16:00", "17:30")],
}


def transcript(student, version):
    name, gpa, standing, completed, transferred = STUDENTS[student]
    body = {"student_id": student, "name": name, "program": "BSCS", "gpa": gpa, "standing": standing}
    if version == "2.1":
        return {**body, "completed": completed + transferred}
    return {**body, "completed": completed, "transfer_completed": transferred}


def catalog(edition):
    return {"courses": [
        {"code": OLD_CODES.get(code, code) if edition == "2024-08" else code, "title": title, "credits": credits,
         "topics": topics, "prereqs": prereqs}
        for code, title, credits, topics, prereqs in COURSES
    ]}


def sections(snapshot, course):
    found = list(SECTIONS.get(course, []))
    return {"course": course, "sections": found[::-1] if snapshot == "2025-06" else found}  # the June draft lists them the other way round


def fees(version, course, credits):
    if version == "2.3":
        return {"course": course, "amount_pkr": PER_CREDIT_HOUR * credits, "basis": "course"}
    return {"course": course, "amount_pkr": PER_CREDIT_HOUR, "basis": "credit_hour"}  # v2.4: one credit hour, not the course


class UniversityHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        parts = url.path.strip("/").split("/")
        try:
            if parts[0] in ("v2.1", "v2.2") and parts[1] == "students" and parts[3] == "transcript":
                body = transcript(parts[2], parts[0][1:])
            elif parts[0] == "catalog" and parts[2] == "courses" and parts[1] in ("2025-08", "2024-08"):
                body = catalog(parts[1])
            elif parts[0] == "timetable" and parts[2] == "sections" and parts[1] in ("2025-08", "2025-06"):
                body = sections(parts[1], q["course"])
            elif parts[0] in ("v2.3", "v2.4") and parts[1] == "fees":
                body = fees(parts[0][1:], q["course"], int(q["credits"]))
            else:
                return reply(self, 404, {"error": "not found"})
        except (KeyError, IndexError, ValueError) as exc:
            return reply(self, 404, {"error": f"not found: {exc!r}"})
        reply(self, 200, body)

    def log_message(self, *args):
        pass


# ---------------------------------------------------------------- the stand-in chat model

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
    catalog_rows = [line.split(" | ") for line in text.split("CATALOG:\n", 1)[1].splitlines()]
    picks = []
    for topic in wanted:
        for code, _title, topics in catalog_rows:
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


class LLMHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        try:
            content, status = answer(body), 200
        except Exception as exc:  # a bad request gets a readable error, not a hang
            content, status = f"stub cannot answer: {exc}", 400
        chosen = {"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}
        ok = {"id": "stub", "object": "chat.completion", "model": body.get("model", "stub"), "choices": [chosen]}
        reply(self, status, ok if status == 200 else {"error": {"message": content}})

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
    for url_env, port, handler in (("UNIVERSITY_API_URL", UNIVERSITY_PORT, UniversityHandler),
                                   ("ADVISOR_LLM_BASE_URL", LLM_PORT, LLMHandler)):
        if url_env not in os.environ and _free(port):
            server = ThreadingHTTPServer(("127.0.0.1", port), handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()


if __name__ == "__main__":  # `python -m course_advisor.stubs`: just the stand-ins, until Ctrl-C
    start()
    threading.Event().wait()
