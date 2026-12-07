"""One chat call to an OpenAI-compatible server.

Default: the stand-in model in stubs.py. To use a real model, set
LLM_BASE_URL, LLM_MODEL and (if needed) LLM_API_KEY before the first test run; the key goes in a header and is never logged.
"""

import os

import httpx

from exam_grader.stubs import LLM_PORT



def chat(prompt: str) -> str:
    base = os.environ.get("LLM_BASE_URL", f"http://127.0.0.1:{LLM_PORT}/v1").rstrip("/")
    key = os.environ.get("LLM_API_KEY")
    body = {"model": os.environ.get("LLM_MODEL", "stub-1"), "temperature": 0,
            "messages": [{"role": "user", "content": prompt}]}
    with httpx.Client(timeout=120) as client:
        reply = client.post(f"{base}/chat/completions", json=body,
                            headers={"Authorization": f"Bearer {key}"} if key else {})
    reply.raise_for_status()
    return reply.json()["choices"][0]["message"]["content"]
