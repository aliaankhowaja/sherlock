"""The two outside services the advisor talks to: the university's systems and a chat model.

Both are plain HTTP, so Sherlock records and replays them with no changes to this code. By default they are the
stand-ins in stubs.py; set UNIVERSITY_API_URL or ADVISOR_LLM_BASE_URL to use real ones.
"""

import json
import os

import httpx

from course_advisor.stubs import LLM_PORT, UNIVERSITY_PORT


def university(path: str) -> dict:
    """GET one document from the university API."""
    reply = httpx.get(os.environ.get("UNIVERSITY_API_URL", f"http://127.0.0.1:{UNIVERSITY_PORT}") + path, timeout=30)
    reply.raise_for_status()
    return reply.json()


def ask_model(role: str, instructions: str, content: str) -> str:
    """One chat-completions call to an OpenAI-compatible endpoint. The first line of the system message names the role."""
    body = {
        "model": "advisor-1",
        "temperature": 0,
        "messages": [
            {"role": "system", "content": f"ROLE: {role}\n{instructions}"},
            {"role": "user", "content": content},
        ],
    }
    reply = httpx.post(os.environ.get("ADVISOR_LLM_BASE_URL", f"http://127.0.0.1:{LLM_PORT}/v1") + "/chat/completions", json=body, timeout=60)
    reply.raise_for_status()
    return reply.json()["choices"][0]["message"]["content"]


def ask_model_json(role: str, instructions: str, content: str) -> dict:
    return json.loads(ask_model(role, instructions, content))
