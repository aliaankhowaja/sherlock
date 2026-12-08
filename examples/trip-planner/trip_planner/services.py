"""The outside services the assistant talks to: the weather, transport and hotel services, and a chat model.

Plain HTTP, so Sherlock records and replays them with no changes to this code. `stubs.py` provides local
stand-ins on ports 7601 to 7604; set WEATHER_API_URL, TRANSPORT_API_URL, HOTEL_API_URL or TRIP_LLM_BASE_URL to use
the real thing.
"""

import json
import os

import httpx


def _url(name: str, port_var: str, default_port: int, suffix: str = "") -> str:
    return os.environ.get(name) or f"http://127.0.0.1:{os.environ.get(port_var, default_port)}{suffix}"


def _get(url: str) -> dict:
    reply = httpx.get(url, timeout=30)
    reply.raise_for_status()
    return reply.json()


def weather(path: str) -> dict:
    return _get(_url("WEATHER_API_URL", "WEATHER_API_PORT", 7601) + path)


def transport(path: str) -> dict:
    return _get(_url("TRANSPORT_API_URL", "TRANSPORT_API_PORT", 7602) + path)


def hotels(path: str) -> dict:
    return _get(_url("HOTEL_API_URL", "HOTEL_API_PORT", 7603) + path)


def ask_model(role: str, instructions: str, content: str) -> str:
    """One chat-completions call to an OpenAI-compatible endpoint. The first line of the system message names the role."""
    body = {
        "model": "trip-planner-1",
        "temperature": 0,
        "messages": [
            {"role": "system", "content": f"ROLE: {role}\n{instructions}"},
            {"role": "user", "content": content},
        ],
    }
    base = _url("TRIP_LLM_BASE_URL", "LLM_STUB_PORT", 7604, "/v1")
    reply = httpx.post(base + "/chat/completions", json=body, timeout=60)
    reply.raise_for_status()
    return reply.json()["choices"][0]["message"]["content"]


def ask_model_json(role: str, instructions: str, content: str) -> dict:
    return json.loads(ask_model(role, instructions, content))
