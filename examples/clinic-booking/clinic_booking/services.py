"""The outside services the assistant talks to: the clinic's timetable service, the insurer's service and a chat model.

Plain HTTP, so Sherlock records and replays them with no changes to this code. `stubs.py` provides local
stand-ins on ports 7701, 7702 and 7703; set CLINIC_API_URL, INSURER_API_URL or CLINIC_LLM_BASE_URL to use the real thing.
"""

import json
import os

import httpx


def _url(name: str, port_var: str, default_port: int, suffix: str = "") -> str:
    return os.environ.get(name) or f"http://127.0.0.1:{os.environ.get(port_var, default_port)}{suffix}"


def clinic(path: str, **params) -> dict:
    reply = httpx.get(_url("CLINIC_API_URL", "CLINIC_API_PORT", 7701) + path, params=params, timeout=30)
    reply.raise_for_status()
    return reply.json()


def insurer(path: str, **params) -> dict:
    reply = httpx.get(_url("INSURER_API_URL", "INSURER_API_PORT", 7702) + path, params=params, timeout=30)
    reply.raise_for_status()
    return reply.json()


def ask_model(role: str, instructions: str, content: str) -> str:
    """One chat-completions call to an OpenAI-compatible endpoint. The first line of the system message names the role."""
    body = {
        "model": "clinic-booking-1",
        "temperature": 0,
        "messages": [
            {"role": "system", "content": f"ROLE: {role}\n{instructions}"},
            {"role": "user", "content": content},
        ],
    }
    base = _url("CLINIC_LLM_BASE_URL", "LLM_STUB_PORT", 7703, "/v1")
    reply = httpx.post(base + "/chat/completions", json=body, timeout=60)
    reply.raise_for_status()
    return reply.json()["choices"][0]["message"]["content"]


def ask_model_json(role: str, instructions: str, content: str) -> dict:
    return json.loads(ask_model(role, instructions, content))
