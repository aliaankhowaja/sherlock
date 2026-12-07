"""The calls the agents make to the outside world: the store's orders API, a fraud-score service and a chat model.

All plain HTTP, so Sherlock records and replays them with no change to this code. `stubs.py` answers them locally.
"""

import json

import httpx

from refund_assistant.stubs import urls


def get(url: str, **params) -> dict:
    reply = httpx.get(url, params=params or None, timeout=30)
    reply.raise_for_status()
    return reply.json()


def orders(path: str) -> dict:
    return get(urls()["orders"] + path)


def fraud_score(customer_id: str, amount: int) -> dict:
    return get(urls()["fraud"] + "/score", customer=customer_id, amount=amount)


def ask_model(role: str, instructions: str, content: str) -> str:
    """One chat-completions call to an OpenAI-compatible endpoint. The first line of the system message names the role."""
    body = {
        "model": "refunds-1",
        "temperature": 0,
        "messages": [
            {"role": "system", "content": f"ROLE: {role}\n{instructions}"},
            {"role": "user", "content": content},
        ],
    }
    reply = httpx.post(urls()["llm"] + "/chat/completions", json=body, timeout=60)
    reply.raise_for_status()
    return reply.json()["choices"][0]["message"]["content"]


def ask_model_json(role: str, instructions: str, content: str) -> dict:
    return json.loads(ask_model(role, instructions, content))
