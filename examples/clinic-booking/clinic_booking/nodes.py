"""The eleven agents of the clinic-booking assistant.

Each node reads its own settings from the run context (`runtime.context`), so a different setting is a different
behaviour of that one node. That is how a wrong setting is planted, and how Sherlock puts the right one back.
"""

from __future__ import annotations

from langgraph.runtime import Runtime

from clinic_booking import policy
from clinic_booking.prompts import LETTER_PROMPT, READER_PROMPT
from clinic_booking.services import ask_model, ask_model_json, clinic, insurer
from clinic_booking.state import Context, State


def settings(runtime: Runtime[Context]) -> Context:
    """The run context, or the settings in config.yaml when the caller sent none."""
    return runtime.context or Context()


def pkr(amount: int) -> str:
    return f"PKR {amount:,}"


def when(slot: dict) -> str:
    return f"{policy.DAYS[slot['day']]} {slot['time']}"


# 1. LLM: who is the patient and what do they need?
def intake_reader(state: State, runtime: Runtime[Context]) -> State:
    return {"patient": ask_model_json("intake_reader", READER_PROMPT, state["request"])}


# 2. Code: which department, and is it urgent? The graph then goes to that department's desk.
def triage_router(state: State, runtime: Runtime[Context]) -> State:
    ctx, p = settings(runtime), state["patient"]
    return {"department": policy.department(p["age"], p["symptom"], ctx.child_age_limit),
            "urgent": policy.is_urgent(p["urgent_words"], p["days"], ctx.urgent_after_days)}


def route(state: State) -> str:
    return state["department"]


# 3. Code, one desk per department: the booking rules (and fee discount) of that department.
def children_desk(state: State, runtime: Runtime[Context]) -> State:
    return {"limits": {"last_hour": settings(runtime).children_last_hour, "days": "", "discount": settings(runtime).children_discount_percent}}


def general_desk(state: State, runtime: Runtime[Context]) -> State:
    return {"limits": {"last_hour": settings(runtime).general_last_hour, "days": "", "discount": 0}}


def skin_desk(state: State, runtime: Runtime[Context]) -> State:
    return {"limits": {"last_hour": 20, "days": settings(runtime).skin_days, "discount": 0}}


# 4a. Tool: the open slots of the department, from the clinic's timetable service.
def doctor_finder(state: State, runtime: Runtime[Context]) -> State:
    return {"slots": clinic("/v1/slots", department=state["department"])["slots"]}


# 4b. Tool: how much of the fee the patient's plan pays, from the insurer's service (runs beside the doctor finder).
def insurance_checker(state: State, runtime: Runtime[Context]) -> State:
    p = state["patient"]
    if not p["insurer"]:
        return {"coverage": 0}
    found = insurer("/v1/coverage", insurer=p["insurer"], plan=p["plan"])["coverage"]
    return {"coverage": min(found, settings(runtime).coverage_cap_percent)}


# 5a. Code: the earliest slot that fits the rules.
def slot_picker(state: State, runtime: Runtime[Context]) -> State:
    ctx, limits = settings(runtime), state["limits"]
    slot = policy.pick(state["slots"], state["urgent"], ctx.notice_hours, ctx.booking_window_days,
                       state["patient"]["by_day"], limits["last_hour"], limits["days"])
    return {"slot": slot}


# 5b. Code: what the patient pays.
def fee_calculator(state: State, runtime: Runtime[Context]) -> State:
    ctx = settings(runtime)
    base = {"children": ctx.fee_children, "general": ctx.fee_general, "skin": ctx.fee_skin}[state["department"]]
    return {"fee": policy.pay(base * (100 - state["limits"]["discount"]) / 100, state["coverage"], ctx.tax_percent)}


# 6. Code: the review before anything is confirmed (runs once both lanes are done).
def booking_checker(state: State, runtime: Runtime[Context]) -> State:
    slot, p = state["slot"], state["patient"]
    if state["fee"] < 0:
        return {"review": "the fee is negative"}
    if (p["age"] < policy.CHILD_AGE_LIMIT) != (state["department"] == "children"):
        return {"review": "the patient's age does not fit the department"}
    if slot and slot["department"] != state["department"]:
        return {"review": "the slot belongs to another department"}
    return {"review": "ok"}


# 7. LLM: the note to the patient, then the answer with one AUDIT line that sherlock.yaml checks as plain text.
def confirmation_writer(state: State, runtime: Runtime[Context]) -> State:
    p, slot, review = state["patient"], state["slot"], state["review"]
    booked = bool(slot) and review == "ok"
    outcome = "BOOKED" if booked else "NO SLOT THIS WEEK" if not slot else "NOT BOOKED"
    content = f"PATIENT: {p['name']}\nOUTCOME: {outcome}\nREQUEST: {p['summary']}"
    if booked:
        content += f"\nDOCTOR: {slot['doctor']}\nWHEN: {when(slot)}\nFEE: {pkr(state['fee'])}"
    letter = ask_model("confirmation_writer", f"TONE: {settings(runtime).letter_tone}\n{LETTER_PROMPT}", content)

    head = f"BOOKED: {slot['doctor']}, {when(slot)}, you pay {pkr(state['fee'])}" if booked else outcome
    insured = f"{p['insurer']} {p['plan']}" if p["insurer"] else "none"
    lines = [head, "", letter, "", f"Request: {p['summary']}", f"Department: {state['department']}", f"Insurer: {insured}"]

    # The audit recomputes each property from the facts above and the printed board, so it does not
    # trust the agents that produced the numbers.
    board = policy.board(p)
    wanted = "is booked" if booked else "no slot"
    audit = {
        "dept_ok": "yes" if state["department"] == board["department"] else "no",
        "slot_ok": "yes" if slot == board["slot"] else "no",
        "fee_ok": "yes" if not booked or state["fee"] == board["fee"] else "no",
        "letter_ok": "yes" if wanted in letter.lower() and p["summary"] in letter else "no",
    }
    lines += ["", "AUDIT " + " ".join(f"{k}={v};" for k, v in audit.items())]
    return {"letter": letter, "final_output": "\n".join(lines)}
