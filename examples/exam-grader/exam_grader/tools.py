"""The three course services the grader calls: the rubric API, the code sandbox, the similarity API.

They are LangChain tools, so Sherlock records every call on the first run and replays it later without calling
anything. By default they talk to the stand-ins in stubs.py; set EXAM_SERVICES_URL to use real services.
"""

import os

import httpx
from langchain_core.tools import tool

from exam_grader.stubs import SERVICES_PORT


def _url(path: str) -> str:
    return os.environ.get("EXAM_SERVICES_URL", f"http://127.0.0.1:{SERVICES_PORT}") + path


def _json(reply: httpx.Response):
    reply.raise_for_status()
    return reply.json()


@tool
def fetch_rubric(exam_id: str, weights_version: str) -> dict:
    """Course rubric API: questions, weights and deadline of an exam."""
    return _json(httpx.get(_url(f"/rubric/{exam_id}"), params={"weights": weights_version}, timeout=30))


@tool
def run_tests(question_id: str, code: str, timeout_s: int) -> list:
    """Sandbox API: run the student's code against the question's test cases. A test slower than timeout_s times out."""
    return _json(httpx.post(_url("/sandbox/run"), json={"question_id": question_id, "code": code, "timeout_s": timeout_s},
                            timeout=60))


@tool
def check_similarity(text: str) -> dict:
    """Similarity API: how much of the text (3-word phrases) already appears in earlier cohorts' answers."""
    return _json(httpx.post(_url("/similarity"), json={"text": text}, timeout=30))
