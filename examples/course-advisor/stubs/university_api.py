"""A tiny stand-in for a university's systems, so the example needs no account and no network.

    GET /v2.1/students/<id>/transcript       student records (v2.2 moves transfer credits to their own field)
    GET /catalog/<edition>/courses           the course catalog
    GET /timetable/<snapshot>/sections?course=CS401
    GET /v2.3/fees?course=CS401&credits=3    v2.3: price of the whole course. v2.4: price of ONE credit hour.

Every version and edition is always served. Which one the app asks for is the app's own setting.

    python stubs/university_api.py           # listens on 127.0.0.1:$UNIVERSITY_API_PORT (default 3212)
"""

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from university_data import COURSES, OLD_CODES, PER_CREDIT_HOUR, SECTIONS, STALE_EXTRA, STUDENTS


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
    if snapshot == "2025-06" and course in STALE_EXTRA:
        found.insert(0, STALE_EXTRA[course])
    return {"course": course, "sections": found}


def fees(version, course, credits):
    if version == "2.3":
        return {"course": course, "amount_pkr": PER_CREDIT_HOUR * credits, "basis": "course"}
    return {"course": course, "amount_pkr": PER_CREDIT_HOUR, "basis": "credit_hour"}  # v2.4: one credit hour, not the course


class Handler(BaseHTTPRequestHandler):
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
                return self.reply(404, {"error": "not found"})
        except (KeyError, IndexError, ValueError) as exc:
            return self.reply(404, {"error": f"not found: {exc!r}"})
        self.reply(200, body)

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("UNIVERSITY_API_PORT", "3212"))), Handler).serve_forever()
