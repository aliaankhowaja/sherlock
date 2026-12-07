"""The seven agents of the loan assistant, in the order they run.

Each node reads its own settings from the run context (`runtime.context`), so a different setting is a different
behaviour of that one node. That is how a wrong setting is planted, and how Sherlock puts the right one back.
"""

from __future__ import annotations

from langgraph.runtime import Runtime

from loan_assistant import policy
from loan_assistant.prompts import LETTER_PROMPT, READER_PROMPT
from loan_assistant.services import ask_model, ask_model_json, bureau, payroll
from loan_assistant.state import Context, State


def settings(runtime: Runtime[Context]) -> Context:
    """The run context, or the settings in config.yaml when the caller sent none."""
    return runtime.context or Context()


def pkr(amount: int) -> str:
    return f"PKR {amount:,}"


# 1. LLM: what is the customer asking for?
def application_reader(state: State, runtime: Runtime[Context]) -> State:
    return {"application": ask_model_json("application_reader", READER_PROMPT, state["request"])}


# 2. Tool: who is the customer and what do they earn, according to the payroll system?
def income_verifier(state: State, runtime: Runtime[Context]) -> State:
    version = settings(runtime).payroll_api_version
    record = payroll(f"/{version}/payroll/{state['applicant_id']}")
    return {"name": record["name"], "employer": record["employer"], "verified_income": record["monthly_income"]}


# 3. Tool: the credit bureau's score, on its 300-850 scale, and what the customer already pays back every month.
def credit_score_lookup(state: State, runtime: Runtime[Context]) -> State:
    version = settings(runtime).credit_bureau_api_version
    record = bureau(f"/{version}/credit/{state['applicant_id']}")
    return {"credit_score": record["score"], "existing_debt": record["monthly_obligations"]}


# 4. Code: the monthly instalment at the bank's rate, and the debt-to-income ratio with it (existing debts counted).
def affordability_calculator(state: State, runtime: Runtime[Context]) -> State:
    application = state["application"]
    debt = state["existing_debt"]
    instalment = policy.instalment(application["amount"], settings(runtime).interest_rate_percent, application["years"])
    dti = policy.dti_percent(debt, instalment, state["verified_income"])
    return {"instalment": instalment, "debt_counted": debt, "dti_percent": dti}


# 5. Code: the bank's three rules. A loan is declined when any one of them fails.
def policy_checker(state: State, runtime: Runtime[Context]) -> State:
    ctx, reasons = settings(runtime), []
    if state["credit_score"] < ctx.min_credit_score:
        reasons.append("credit_score")
    if state["dti_percent"] > ctx.max_debt_to_income:
        reasons.append("debt_to_income")
    if state["application"]["amount"] > ctx.max_amount_months_of_income * state["verified_income"]:
        reasons.append("amount_too_high")
    return {"decision": "declined" if reasons else "approved", "reasons": reasons}


# 6. LLM: the letter to the customer. It sees the decision and the reasons, not the ratios.
def letter_writer(state: State, runtime: Runtime[Context]) -> State:
    application = state["application"]
    content = (
        f"APPLICANT: {state['name']}\n"
        f"DECISION: {state['decision']}\n"
        f"AMOUNT: {pkr(application['amount'])}\n"
        f"TERM: {application['years']} years\n"
        f"PURPOSE: {application['purpose']}\n"
        f"REASONS: {', '.join(state['reasons'])}"
    )
    letter = ask_model("letter_writer", f"TONE: {settings(runtime).letter_tone}\n{LETTER_PROMPT}", content)
    return {"letter": letter}


# 7. Code: the answer, plus one AUDIT line of properties that sherlock.yaml checks as plain text.
def formatter(state: State, runtime: Runtime[Context]) -> State:
    application, decision = state["application"], state["decision"]
    lines = [
        f"Pre-approval for {state['name']} ({state['applicant_id']}): {'PRE-APPROVED' if decision == 'approved' else 'NOT APPROVED'}",
        "",
        state["letter"],
        "",
        f"Loan: {pkr(application['amount'])} over {application['years']} years ({application['purpose']})",
        f"Verified income: {pkr(state['verified_income'])} a month (you said {pkr(application['stated_income'])})",
        f"Credit score: {state['credit_score']}",
        f"Existing monthly debt: {pkr(state['existing_debt'])} (counted as {pkr(state['debt_counted'])})",
    ]
    if state["reasons"]:
        lines.append("Declined because: " + ", ".join(state["reasons"]))

    # The audit recomputes each property from the facts above and the written credit policy, so it does not
    # trust the agents that produced the numbers.
    lo, hi = policy.SCORE_RANGE
    wanted = "pre-approved" if decision == "approved" else "cannot pre-approve"
    audit = {
        "decision_ok": "yes" if decision == policy.manual_decision(
            state["credit_score"], state["existing_debt"], state["verified_income"], application["amount"],
            application["years"]) else "no",
        "debt_ok": "yes" if state["debt_counted"] == state["existing_debt"] else "no",
        "score_valid": "yes" if lo <= state["credit_score"] <= hi else "no",
        "letter_ok": "yes" if wanted in state["letter"] and pkr(application["amount"]) in state["letter"] else "no",
    }
    lines += ["", "AUDIT " + " ".join(f"{k}={v};" for k, v in audit.items())]
    return {"final_output": "\n".join(lines)}
