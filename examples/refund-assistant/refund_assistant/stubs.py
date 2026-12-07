"""Stand-ins for everything outside the app, so the example needs no account, key or network.

    orders service   the store's orders API            127.0.0.1:$ORDERS_API_PORT (default 7301)
    fraud service    a fraud-score service              127.0.0.1:$FRAUD_API_PORT  (default 7302)
    chat model       an OpenAI-compatible endpoint      127.0.0.1:$LLM_STUB_PORT   (default 7303)

`start()` runs on import of the graph and serves them from threads of the app itself, for any port that is free.
Set ORDERS_API_URL, FRAUD_API_URL or REFUND_LLM_BASE_URL (ending in /v1) to use a real service instead.
The model stand-in is deterministic: the same question always gets the same answer.
"""

import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORTS = {"orders": ("ORDERS_API_PORT", 7301), "fraud": ("FRAUD_API_PORT", 7302), "llm": ("LLM_STUB_PORT", 7303)}
OVERRIDES = {"orders": "ORDERS_API_URL", "fraud": "FRAUD_API_URL", "llm": "REFUND_LLM_BASE_URL"}


def urls() -> dict:
    out = {}
    for name, (port_var, default) in PORTS.items():
        port = int(os.environ.get(port_var, default))
        out[name] = os.environ.get(OVERRIDES[name]) or f"http://127.0.0.1:{port}" + ("/v1" if name == "llm" else "")
    return out


# --- the orders service ------------------------------------------------------------------------------

PRICE_UNIT = "pkr"  # what the orders service reports prices in: "pkr" (rupees) or "paisa" (a hundredth of a rupee)

ORDERS = {  # order -> customer, item, category, price and shipping in rupees, days since the customer bought it
    "PK-1001": ("C-01", "Ayesha Khan", "blender", "kitchen", 8_500, 300, 5),
    "PK-1002": ("C-02", "Bilal Ahmed", "running shoes", "footwear", 6_200, 250, 12),
    "PK-1003": ("C-03", "Hina Malik", "headphones", "electronics", 12_000, 300, 20),
    "PK-1004": ("C-04", "Omar Siddiqui", "winter jacket", "clothing", 9_800, 300, 28),
    "PK-1005": ("C-05", "Sana Tariq", "gaming laptop", "electronics", 185_000, 1_200, 45),
    "PK-1006": ("C-06", "Usman Ghani", "bluetooth speaker", "electronics", 7_500, 250, 3),
    "PK-1007": ("C-07", "Zainab Raza", "perfume", "beauty", 4_500, 200, 10),
    "PK-1008": ("C-08", "Hamza Qureshi", "air fryer", "kitchen", 14_500, 400, 29),
    "PK-1009": ("C-09", "Maryam Javed", "tablet", "electronics", 38_000, 300, 35),
    "PK-1010": ("C-10", "Daniyal Sheikh", "kids bicycle", "toys", 22_000, 800, 2),
}


def order_document(order_id: str) -> dict | None:
    if order_id not in ORDERS:
        return None
    customer_id, name, item, category, price, shipping, days = ORDERS[order_id]
    scale = 100 if PRICE_UNIT == "paisa" else 1
    return {"order_id": order_id, "customer_id": customer_id, "customer_name": name, "item": item,
            "category": category, "price": price * scale, "shipping_fee": shipping * scale,
            "days_since_purchase": days}


# --- the fraud service -------------------------------------------------------------------------------

RISK = {"C-01": 8, "C-02": 12, "C-03": 15, "C-04": 20, "C-05": 66, "C-06": 78, "C-07": 10, "C-08": 18, "C-09": 25,
        "C-10": 9}  # 0 to 100: how risky this customer's history looks


def fraud_score(customer_id: str, amount: int) -> int:
    return RISK.get(customer_id, 50) + (15 if amount >= 150_000 else 0)  # big refunds look riskier


# --- the chat model ----------------------------------------------------------------------------------

ITEMS = ["blender", "running shoes", "headphones", "winter jacket", "laptop", "speaker", "perfume", "air fryer",
         "tablet", "bicycle"]
REASONS = [  # first match wins; anything else is a change of mind
    ("damaged", r"broken|damaged|cracked|smashed"), ("defective", r"stopped working|not working|faulty|dead"),
    ("wrong_item", r"wrong"), ("missing_parts", r"missing")]
SORRY = {"damaged": "the {item} arrived broken", "defective": "the {item} stopped working",
         "wrong_item": "we sent the wrong {item}", "missing_parts": "the {item} arrived with parts missing"}


def read_request(text: str) -> dict:
    lowered = text.lower()
    order = re.search(r"pk-?(\d{4})", lowered)
    item = next((i for i in ITEMS if i in lowered), "item")
    reason = next((r for r, pattern in REASONS if re.search(pattern, lowered)), "changed_mind")
    return {"order_id": f"PK-{order.group(1)}" if order else None, "item": item, "reason": reason}


def write_reply(system: str, text: str) -> str:
    rows = dict(line.split(": ", 1) for line in text.splitlines())
    tone = re.search(r"TONE: (\w+)", system).group(1)
    first = rows["CUSTOMER"].split()[0]
    named = "greet the customer by their first name" in system.lower()  # the stand-in follows its instructions
    greeting = {"formal": "Dear", "friendly": "Hi"}.get(tone, "Hi") + (f" {first}," if named else " there,")
    sorry = SORRY.get(rows["REASON"])
    if sorry:
        opening = ("We are sorry that " if tone == "formal" else "I'm so sorry that ") + sorry.format(item=rows["ITEM"]) + "."
    else:
        opening = f"Thank you for contacting us about the {rows['ITEM']}."
    return f"{greeting}\n{opening} The decision on order {rows['ORDER']} and your refund details are below."


def answer(body: dict) -> str:
    system, user = (m["content"] for m in body["messages"][:2])
    role = system.splitlines()[0].removeprefix("ROLE: ")
    if role == "request_reader":
        return json.dumps(read_request(user))
    if role == "reply_writer":
        return write_reply(system, user)
    raise ValueError(f"unknown role {role!r}")


# --- serving them ------------------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        order = re.fullmatch(r"/v1/orders/([\w-]+)", url.path)
        if order and self.server.kind == "orders":
            doc = order_document(order.group(1))
            return self._send(200, doc) if doc else self._send(404, {"error": "no such order"})
        if url.path == "/score" and self.server.kind == "fraud":
            return self._send(200, {"score": fraud_score(query["customer"], int(query["amount"]))})
        self._send(404, {"error": "not found"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        try:
            content = answer(body)
        except Exception as exc:  # a bad request gets a readable error, not a hang
            return self._send(400, {"error": {"message": f"stub cannot answer: {exc}"}})
        self._send(200, {"id": "stub", "object": "chat.completion", "model": body.get("model", "stub"),
                         "choices": [{"index": 0, "finish_reason": "stop",
                                      "message": {"role": "assistant", "content": content}}]})

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"  # on Windows this would let a second server share a busy port


_started = False


def start() -> None:
    """Serve each stand-in on its port, in a thread, unless something else already answers there or a real URL is set."""
    global _started
    if _started:
        return
    _started = True
    for name, (port_var, default) in PORTS.items():
        if os.environ.get(OVERRIDES[name]):
            continue
        try:
            server = Server(("127.0.0.1", int(os.environ.get(port_var, default))), Handler)
        except OSError:
            continue  # the port is taken: another copy of the app is already serving it
        server.kind = name
        threading.Thread(target=server.serve_forever, name=f"stub-{name}", daemon=True).start()
