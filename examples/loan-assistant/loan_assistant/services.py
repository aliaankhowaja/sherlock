"""The outside services the assistant talks to: the payroll API, the credit bureau and a chat model.

All plain HTTP, so Sherlock records and replays them with no changes to this code. `stubs.py` provides local
stand-ins on ports 7401-7403; set PAYROLL_API_URL, CREDIT_BUREAU_URL or LOAN_LLM_BASE_URL to use the real thing.
"""

import json
import os

import httpx


def _url(name: str, port_var: str, default_port: int, suffix: str = "") -> str:
    return os.environ.get(name) or f"http://127.0.0.1:{os.environ.get(port_var, default_port)}{suffix}"


def payroll(path: str) -> dict:
    return _get(_url("PAYROLL_API_URL", "PAYROLL_API_PORT", 7401) + path)


def bureau(path: str) -> dict:
    return _get(_url("CREDIT_BUREAU_URL", "CREDIT_BUREAU_PORT", 7402) + path)


def _get(url: str) -> dict:
    reply = httpx.get(url, timeout=30)
    reply.raise_for_status()
    return reply.json()


def ask_model(role: str, instructions: str, content: str) -> str:
    """One chat-completions call to an OpenAI-compatible endpoint. The first line of the system message names the role."""
    body = {
        "model": "loan-assistant-1",
        "temperature": 0,
        "messages": [
            {"role": "system", "content": f"ROLE: {role}\n{instructions}"},
            {"role": "user", "content": content},
        ],
    }
    base = _url("LOAN_LLM_BASE_URL", "LLM_STUB_PORT", 7403, "/v1")
    reply = httpx.post(base + "/chat/completions", json=body, timeout=60)
    reply.raise_for_status()
    return reply.json()["choices"][0]["message"]["content"]


def ask_model_json(role: str, instructions: str, content: str) -> dict:
    return json.loads(ask_model(role, instructions, content))
