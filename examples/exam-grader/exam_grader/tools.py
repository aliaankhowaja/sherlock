"""Stand-ins for three services the grader calls: the course rubric API, the code sandbox, the similarity API.

They are LangChain tools, so Sherlock records every call on the first run and replays it later without calling
anything. Each one is a deterministic stub: swap the body for a real HTTP call and nothing else changes.
"""

import builtins
import re

from langchain_core.tools import tool

DEADLINE = "2026-03-10T23:59:00"
_WEIGHTS = {  # the weights the course approved for each rubric version (each sums to 100)
    "2025.1": {"Q1": 30, "Q2": 30, "Q3": 20, "Q4": 20},
    "2026.2": {"Q1": 20, "Q2": 25, "Q3": 30, "Q4": 25},
}
_QUESTIONS = [
    {"id": "Q1", "type": "code", "title": "is_palindrome(s): ignore case, spaces and punctuation"},
    {"id": "Q2", "type": "code", "title": "fib(n): the n-th Fibonacci number"},
    {"id": "Q3", "type": "written", "title": "Explain recursion versus iteration", "criteria": [
        {"id": "c1", "text": "recursion needs a base case", "keywords": ["base case"]},
        {"id": "c2", "text": "recursion uses the call stack", "keywords": ["stack"]},
        {"id": "c3", "text": "iteration uses a loop", "keywords": ["loop"]}]},
    {"id": "Q4", "type": "written", "title": "When is a hash map better than a list?", "criteria": [
        {"id": "c1", "text": "lookup by key is constant time", "keywords": ["constant time", "o(1)"]},
        {"id": "c2", "text": "it costs extra memory", "keywords": ["memory"]},
        {"id": "c3", "text": "entries are found by key, not position", "keywords": ["key"]}]},
]


@tool
def fetch_rubric(exam_id: str, weights_version: str) -> dict:
    """Course rubric API: questions, weights and deadline of an exam."""
    weights = _WEIGHTS[weights_version]
    return {"exam_id": exam_id, "weights_version": weights_version, "deadline": DEADLINE,
            "questions": [{**q, "weight": weights[q["id"]]} for q in _QUESTIONS]}


# Sandbox stub. Each test: (call, expected, simulated seconds in a real sandbox).
_TESTS = {
    "Q1": [("is_palindrome('A man, a plan, a canal: Panama')", True, 0.1), ("is_palindrome('race a car')", False, 0.1),
           ("is_palindrome('')", True, 0.1), ("is_palindrome('No lemon, no melon')", True, 0.1)],
    "Q2": [("fib(0)", 0, 0.1), ("fib(1)", 1, 0.1), ("fib(10)", 55, 0.2),
           ("fib(30)", 832040, 2.0), ("fib(35)", 9227465, 3.0)],
}
_SAFE = {n: getattr(builtins, n)
         for n in ("range", "len", "str", "int", "min", "max", "sum", "sorted", "enumerate", "reversed", "isinstance",
                   "list", "dict", "set", "tuple", "abs", "bool", "all", "any", "zip")}


@tool
def run_tests(question_id: str, code: str, timeout_s: int) -> list:
    """Sandbox API: run the student's code against the question's test cases. A test slower than timeout_s times out.

    Stub only: it exec()s the code in-process with a small builtins set and simulates the run time. A real
    deployment calls an isolated sandbox, never exec().
    """
    scope: dict = {"__builtins__": _SAFE}
    try:
        exec(code, scope)  # noqa: S102
    except Exception:
        scope = {}
    out = []
    for i, (call, expected, seconds) in enumerate(_TESTS[question_id], 1):
        if seconds > timeout_s:
            status = "timeout"
        else:
            try:
                status = "pass" if eval(call, scope) == expected else "fail"  # noqa: S307
            except Exception:
                status = "fail"
        out.append({"test": f"{question_id}.t{i}", "status": status})
    return out


_CORPUS = [  # previous cohorts' model answers
    "recursion needs a base case so the calls stop and each call sits on the call stack while iteration is a loop "
    "that reuses the same memory",
    "a hash map gives constant time lookup by key at the cost of extra memory while a list must be scanned in order",
]


def _shingles(text: str) -> set:
    words = re.findall(r"[a-z0-9]+", text.lower())
    return {tuple(words[i:i + 3]) for i in range(len(words) - 2)}


@tool
def check_similarity(text: str) -> dict:
    """Similarity API: how much of the text (3-word phrases) already appears in earlier cohorts' answers."""
    mine = _shingles(text)
    overlaps = [len(mine & _shingles(doc)) for doc in _CORPUS]
    total = len(mine & set().union(*map(_shingles, _CORPUS)))
    return {"similarity": round(total / len(mine), 2) if mine else 0.0,
            "closest_source": f"cohort-2025-model-answer-{overlaps.index(max(overlaps)) + 1}"}
