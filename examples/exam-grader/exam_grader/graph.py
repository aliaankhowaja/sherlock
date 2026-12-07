"""Exam grader: eleven agents that mark a programming-exam submission.

    submission_reader (LLM)  and  rubric_reader (tool)             read the submission and the course rubric
    question_splitter (code)                                       sorts answers into code and written
    code_runner (tool) -> test_scorer (code)                       runs the test cases, scores them
    answer_grader (LLM)                                            marks written answers against the rubric
    plagiarism_checker (tool)                                      compares the written answers with past cohorts
    late_penalty (code)                                            days late -> penalty percentage
    mark_aggregator (code)                                         weights, penalty, rounding, caps
    feedback_writer (LLM) -> formatter (code)                      the report the student gets

Behaviour that a team could change by mistake is a run-context setting named after the agent that reads it
(`mark_aggregator_rounding`, `code_runner_timeout_s`, ...). The defaults below are the approved settings; config.yaml
holds the same values, and Sherlock sends that file with every test run.
"""

from dataclasses import dataclass
from datetime import datetime
from fractions import Fraction
from math import ceil, floor
from typing import TypedDict
import json

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from exam_grader import stubs
from exam_grader.llm import chat
from exam_grader.tools import check_similarity, fetch_rubric, run_tests

stubs.start()  # the stand-in services and model, in this process, so `langgraph dev` alone runs everything


@dataclass
class Context:
    rubric_reader_weights_version: str = "2026.2"
    code_runner_timeout_s: int = 5
    test_scorer_partial_credit: str = "proportional"  # or "all_or_nothing"
    answer_grader_strictness: str = "fair"  # or "strict"
    plagiarism_checker_threshold: float = 0.8
    late_penalty_policy: str = "5pct_per_day_cap_25"  # or "10pct_per_day_no_cap"
    mark_aggregator_rounding: str = "half_up"  # or "floor"
    feedback_writer_style: str = "detailed"  # or "terse"


class State(TypedDict, total=False):
    submission: dict
    answers: dict
    rubric: dict
    code_answers: dict
    written_answers: dict
    test_results: dict
    code_scores: dict  # question -> [points earned, points possible]
    written_scores: dict
    plagiarism: dict
    late: dict
    marks: dict
    total: int | None
    feedback: str
    final_output: str


def submission_reader(state: State) -> State:
    prompt = ("TASK: extract_answers\nReturn JSON mapping each question id to the student's answer, copied "
              "verbatim. Ignore the cover page.\nSUBMISSION:\n" + state["submission"]["text"])
    return {"answers": json.loads(chat(prompt))}


def rubric_reader(state: State, runtime: Runtime[Context]) -> State:
    rubric = fetch_rubric.invoke({"exam_id": state["submission"]["exam_id"],
                                  "weights_version": runtime.context.rubric_reader_weights_version})
    return {"rubric": rubric}


def question_splitter(state: State) -> State:
    code, written = {}, {}
    for q in state["rubric"]["questions"]:
        answer = state["answers"].get(q["id"], "")
        if q["type"] == "code":
            code[q["id"]] = answer.removeprefix("```python").removesuffix("```").strip()
        else:
            written[q["id"]] = answer
    return {"code_answers": code, "written_answers": written}


def code_runner(state: State, runtime: Runtime[Context]) -> State:
    return {"test_results": {q: run_tests.invoke({"question_id": q, "code": code,
                                                  "timeout_s": runtime.context.code_runner_timeout_s})
                             for q, code in state["code_answers"].items()}}


def test_scorer(state: State, runtime: Runtime[Context]) -> State:
    scores = {}
    for q, results in state["test_results"].items():
        passed = sum(r["status"] == "pass" for r in results)
        all_ok = passed == len(results)
        keep = runtime.context.test_scorer_partial_credit == "proportional"
        scores[q] = [passed if keep or all_ok else 0, len(results)]
    return {"code_scores": scores}


def answer_grader(state: State, runtime: Runtime[Context]) -> State:
    tone = ("Be strict: award a criterion only if the answer also gives a concrete example."
            if runtime.context.answer_grader_strictness == "strict"
            else "Be fair: award a criterion if the answer clearly states it.")
    criteria = {q["id"]: q for q in state["rubric"]["questions"] if q["type"] == "written"}
    scores = {}
    for qid, answer in state["written_answers"].items():
        lines = "\n".join(f"{c['id']} | keywords: {', '.join(c['keywords'])} | {c['text']}"
                          for c in criteria[qid]["criteria"])
        prompt = (f"TASK: grade_answer\n{tone}\nQuestion {qid}: {criteria[qid]['title']}\nCRITERIA:\n{lines}\n"
                  f"ANSWER:\n{answer}\nReply with JSON only: {{\"met\": [criterion ids]}}")
        met = json.loads(chat(prompt))["met"] if answer.strip() else []
        scores[qid] = [len(met), len(criteria[qid]["criteria"])]
    return {"written_scores": scores}


def plagiarism_checker(state: State, runtime: Runtime[Context]) -> State:
    text = " ".join(state["written_answers"].values())
    result = check_similarity.invoke({"text": text})
    return {"plagiarism": {**result, "flagged": result["similarity"] >= runtime.context.plagiarism_checker_threshold}}


def late_penalty(state: State, runtime: Runtime[Context]) -> State:
    late = datetime.fromisoformat(state["submission"]["submitted_at"]) - datetime.fromisoformat(state["rubric"]["deadline"])
    days = max(0, ceil(late.total_seconds() / 86400))
    pct = min(5 * days, 25) if runtime.context.late_penalty_policy == "5pct_per_day_cap_25" else 10 * days
    return {"late": {"days": days, "penalty_pct": pct}}


def _round(x: Fraction, places: int, mode: str) -> int | float:
    scaled = x * 10 ** places
    n = floor(scaled + Fraction(1, 2)) if mode == "half_up" else floor(scaled)
    return n if places == 0 else n / 10 ** places


def mark_aggregator(state: State, runtime: Runtime[Context]) -> State:
    scores = {**state["code_scores"], **state["written_scores"]}
    weight = {q["id"]: q["weight"] for q in state["rubric"]["questions"]}
    earned = {q: Fraction(got, out) * weight[q] for q, (got, out) in scores.items()}
    net = sum(earned.values()) * (100 - state["late"]["penalty_pct"]) / 100
    net = min(Fraction(100), max(Fraction(0), net))  # a total stays between 0 and 100
    held = state["plagiarism"]["flagged"]  # a flagged submission gets no total until a human reviews it
    return {"marks": {q: _round(earned[q], 1, "half_up") for q in sorted(earned)},
            "total": None if held else _round(net, 0, runtime.context.mark_aggregator_rounding)}


def feedback_writer(state: State, runtime: Runtime[Context]) -> State:
    style = runtime.context.feedback_writer_style
    scores = {**state["code_scores"], **state["written_scores"]}
    data = {"student": state["submission"]["name"].split()[0], "style": style,
            "bands": {q: "strong" if 2 * got >= out else "weak" for q, (got, out) in sorted(scores.items())},
            "days_late": state["late"]["days"], "integrity_flag": state["plagiarism"]["flagged"]}
    ask = ("Write two short sentences: 'Strong: ...' then 'Revise: ...'." if style == "detailed"
           else "Write one short sentence.")
    return {"feedback": chat(f"TASK: write_feedback\nYou write exam feedback for a student. {ask} Do not state marks.\n"
                             f"DATA: {json.dumps(data, sort_keys=True)}")}


def formatter(state: State) -> State:
    sub, rubric = state["submission"], state["rubric"]
    lines = [f"Exam: {rubric['exam_id']} | Student: {sub['name']} ({sub['student_id']})"]
    for q in rubric["questions"]:
        lines.append(f"{q['id']} ({q['type']}): {state['marks'][q['id']]:.1f}/{q['weight']}")
    late, plag = state["late"], state["plagiarism"]
    lines.append(f"Late penalty: -{late['penalty_pct']}% ({late['days']} day(s) late)")
    lines.append(f"Plagiarism: {'FLAGGED' if plag['flagged'] else 'clear'} (similarity {plag['similarity']:.2f})")
    lines.append(f"Total: {state['total']}/100" if state["total"] is not None else "Total: HELD for integrity review")
    lines.append(f"Feedback: {state['feedback']}")
    return {"final_output": "\n".join(lines)}


NODES = [("submission_reader", submission_reader, "llm"), ("rubric_reader", rubric_reader, "tool"),
         ("question_splitter", question_splitter, "deterministic"), ("code_runner", code_runner, "tool"),
         ("test_scorer", test_scorer, "deterministic"), ("answer_grader", answer_grader, "llm"),
         ("plagiarism_checker", plagiarism_checker, "tool"), ("late_penalty", late_penalty, "deterministic"),
         ("mark_aggregator", mark_aggregator, "deterministic"), ("feedback_writer", feedback_writer, "llm"),
         ("formatter", formatter, "deterministic")]

builder = StateGraph(State, context_schema=Context)
for _name, _fn, _kind in NODES:
    builder.add_node(_name, _fn, metadata={"kind": _kind})
builder.add_edge(START, "submission_reader")
builder.add_edge(START, "rubric_reader")
# Fan-in uses plain edges from the branch that finishes last, not `add_edge([a, b], n)`: Sherlock's fork-and-replay
# does not handle LangGraph's list-edge joins yet. Every other branch has already written its state by then.
builder.add_edge("submission_reader", "question_splitter")
builder.add_edge("rubric_reader", "question_splitter")
builder.add_edge("question_splitter", "code_runner")
builder.add_edge("code_runner", "test_scorer")
builder.add_edge("question_splitter", "answer_grader")
builder.add_edge("question_splitter", "plagiarism_checker")
builder.add_edge("rubric_reader", "late_penalty")
builder.add_edge("test_scorer", "mark_aggregator")
builder.add_edge("mark_aggregator", "feedback_writer")
builder.add_edge("feedback_writer", "formatter")
builder.add_edge("formatter", END)
graph = builder.compile()
