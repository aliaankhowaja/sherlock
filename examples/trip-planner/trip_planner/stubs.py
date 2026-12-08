"""Local stand-ins for the four things outside the app, so the example needs no account, key or network.

    weather service    GET /v1/forecast/<place>         the chance of rain      (data/weather.json)  port 7601
    transport service  GET /v1/fares/<from>/<to>        the bus fare per person (data/fares.json)    port 7602
    hotel service      GET /v1/hotels/<place>           the room price a night  (data/hotels.json)   port 7603
    chat model         POST /v1/chat/completions        scripted, deterministic replies              port 7604

`start()` runs them in threads of the app's own process; graph.py calls it when it loads. A server whose port is
already taken is skipped (another copy of the app is serving it).
Ports: WEATHER_API_PORT, TRANSPORT_API_PORT, HOTEL_API_PORT, LLM_STUB_PORT.
The data files are read on every request, so editing one changes the next answer.
"""

import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

DATA = Path(__file__).resolve().parent / "data"
PLACES = ["Murree", "Nathia Gali", "Swat", "Naran", "Hunza"]


def _first(pattern: str, text: str, flags=re.I) -> str:
    return re.search(pattern, text, flags).group(1)


def read_request(text: str, system: str = "") -> dict:
    terse = "as short as possible" in system  # the stand-in follows the instructions it is given
    one_per_day = "NIGHTS_RULE: days\n" in system  # a 2-day trip counted as 2 nights
    place = next(p for p in PLACES if p in text)
    origin = _first(r"from (Islamabad|Lahore)", text)
    people = int(_first(r"for (\d+) people", text))
    if m := re.search(r"(\d+)-night", text):
        nights = int(m.group(1))
    elif m := re.search(r"(\d+)-day", text):
        nights = int(m.group(1)) - (0 if one_per_day else 1)
    else:
        nights = 0
    stay = f"{nights} night{'s' if nights != 1 else ''}" if nights else "day trip"
    summary = f"{people} people, {stay}" if terse else f"{people} people, {stay}, {origin} to {place}"
    return {
        "name": _first(r"I'm (\w+)", text),
        "origin": origin,
        "destination": place,
        "people": people,
        "nights": nights,
        "budget": int(_first(r"budget is PKR ([\d,]+)", text).replace(",", "")),
        "summary": summary,
    }


def write_letter(system: str, text: str) -> str:
    rows = dict(line.split(": ", 1) for line in text.splitlines())
    brief = "as short as possible" in system
    what = "" if brief else f" ({rows['TRIP']})"
    where = "" if brief else f" to {rows['DESTINATION']}"
    hello = f"Dear {rows['TRAVELLER']}," if "TONE: formal" in system else f"Hi {rows['TRAVELLER']},"
    rain = " Heads up: rain is likely, so pack a raincoat." if rows["RAIN"] == "yes" else ""
    if rows["VERDICT"] == "fits":
        return f"{hello} good news: your trip{where}{what} fits your budget.{rain}"
    return (f"{hello} sorry: your trip{where}{what} is over your budget. "
            f"Please change the dates, the group or the plan, and ask again.{rain}")


def answer(body: dict) -> str:
    system, user = (m["content"] for m in body["messages"][:2])
    role = system.splitlines()[0].removeprefix("ROLE: ")
    if role == "request_reader":
        return json.dumps(read_request(user, system))
    if role == "plan_writer":
        return write_letter(system, user)
    raise ValueError(f"unknown role {role!r}")


def _data(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def weather_lookup(path: str):
    if not path.startswith("/v1/forecast/"):
        return 404, {"error": f"no such endpoint: {path}"}
    place = unquote(path.removeprefix("/v1/forecast/"))
    return 200, {"place": place, "rain_chance": _data("weather.json")["rain_chance"][place]}


def transport_lookup(path: str):
    if not path.startswith("/v1/fares/"):
        return 404, {"error": f"no such endpoint: {path}"}
    origin, place = (unquote(p) for p in path.removeprefix("/v1/fares/").split("/"))
    fares = _data("fares.json")
    return 200, {"route": f"{origin}>{place}", "basis": fares["basis"], "fare": fares["fares"][f"{origin}>{place}"]}


def hotel_lookup(path: str):
    if not path.startswith("/v1/hotels/"):
        return 404, {"error": f"no such endpoint: {path}"}
    place = unquote(path.removeprefix("/v1/hotels/"))
    hotels = _data("hotels.json")
    return 200, {"place": place, "sleeps": hotels["sleeps"], "room_per_night": hotels["rooms"][place]}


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
        ("WEATHER_API_URL", "WEATHER_API_PORT", 7601, _json_handler(weather_lookup)),
        ("TRANSPORT_API_URL", "TRANSPORT_API_PORT", 7602, _json_handler(transport_lookup)),
        ("HOTEL_API_URL", "HOTEL_API_PORT", 7603, _json_handler(hotel_lookup)),
        ("TRIP_LLM_BASE_URL", "LLM_STUB_PORT", 7604, _ChatHandler),
    ):
        if not os.environ.get(url_var):
            _serve(int(os.environ.get(port_var, port)), handler)
