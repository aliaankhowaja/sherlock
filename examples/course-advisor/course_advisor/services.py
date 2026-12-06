"""The two outside services the advisor talks to: the university's systems and a chat model.

Both are plain HTTP, so Sherlock records and replays them with no changes to this code.
"""

import json
import os

import httpx


def university(path: str) -> dict:
    """GET one document from the university API."""
    reply = httpx.get(os.environ["UNIVERSITY_API_URL"] + path, timeout=30)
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
    reply = httpx.post(os.environ["ADVISOR_LLM_BASE_URL"] + "/chat/completions", json=body, timeout=60)
    reply.raise_for_status()
    return reply.json()["choices"][0]["message"]["content"]


def ask_model_json(role: str, instructions: str, content: str) -> dict:
    return json.loads(ask_model(role, instructions, content))
