"""The seven agents of the refund assistant, in the order they run.

Each agent reads its own settings from the run context (`runtime.context`), so a different setting is a different
behaviour of that one agent. That is how a wrong setting is planted, and how Sherlock puts the right one back.
"""

from __future__ import annotations

from langgraph.runtime import Runtime

from refund_assistant import policy
from refund_assistant.services import ask_model, ask_model_json, fraud_score, orders
from refund_assistant.state import Context, State


# 1. LLM: what is the customer asking for?
def request_reader(state: State, runtime: Runtime[Context]) -> State:
    request = ask_model_json(
        "request_reader",
        "Read the customer's message. Reply with JSON: order_id, item, and reason "
        "(damaged, defective, wrong_item, missing_parts or changed_mind).",
        state["message"],
    )
    return {"request": request}


# 2. Tool: the order, from the store's orders API.
def order_lookup(state: State, runtime: Runtime[Context]) -> State:
    version = runtime.context.orders_api_version
    return {"order": orders(f"/{version}/orders/{state['request']['order_id']}")}


# 3. Code: is this order still returnable?
def policy_checker(state: State, runtime: Runtime[Context]) -> State:
    order, context = state["order"], runtime.context
    if order["days_since_purchase"] > context.return_window_days:
        return {"eligibility": {"allowed": False, "why": f"bought {order['days_since_purchase']} days ago"}}
    if order["category"] in context.non_returnable_categories:
        return {"eligibility": {"allowed": False, "why": f"{order['category']} cannot be returned"}}
    return {"eligibility": {"allowed": True, "why": "within the return window"}}


# 4. Code: how much goes back? Price, minus a restocking fee when the customer changed their mind,
#    plus the shipping they paid when the store is at fault.
def refund_calculator(state: State, runtime: Runtime[Context]) -> State:
    order, reason = state["order"], state["request"]["reason"]
    if not state["eligibility"]["allowed"]:
        return {"refund": {"amount": 0, "fee": 0, "shipping_back": 0}}
    if reason in policy.STORE_FAULT:
        fee, shipping_back = 0, order["shipping_fee"]
    else:
        fee, shipping_back = order["price"] * runtime.context.restocking_fee_percent // 100, 0
    return {"refund": {"amount": order["price"] - fee + shipping_back, "fee": fee, "shipping_back": shipping_back}}


# 5. Tool: how risky does this customer look? A score at or above the threshold holds the refund for a person.
def fraud_check(state: State, runtime: Runtime[Context]) -> State:
    order = state["order"]
    score = fraud_score(order["customer_id"], order["price"])["score"]
    return {"fraud": {"score": score, "review": score >= runtime.context.fraud_threshold}}


# 6. LLM: a polite reply. It never states money: the amounts come from the calculator and are printed below it.
def reply_writer(state: State, runtime: Runtime[Context]) -> State:
    request, order = state["request"], state["order"]
    content = (
        f"CUSTOMER: {order['customer_name']}\n"
        f"ORDER: {order['order_id']}\n"
        f"ITEM: {request['item']}\n"
        f"REASON: {request['reason']}"
    )
    instructions = (
        f"TONE: {runtime.context.reply_tone}\n"
        "Write a short, polite reply to the customer.\n"
        "Greet the customer by their first name.\n"
        "Acknowledge what went wrong with their item.\n"
        "Say that the decision and refund details follow below. Do not state any amounts."
    )
    return {"reply": ask_model("reply_writer", instructions, content)}


# 7. Code: the answer, plus one AUDIT line of properties that sherlock.yaml checks as plain text.
def formatter(state: State, runtime: Runtime[Context]) -> State:
    order, request, refund = state["order"], state["request"], state["refund"]
    fraud, reply = state["fraud"], state["reply"]
    decision = "declined" if not state["eligibility"]["allowed"] else "sent for review" if fraud["review"] else "approved"

    lines = [f"Refund request {order['order_id']}: {order['customer_name']}, {request['item']}", f"Decision: {decision}"]
    if decision == "declined":
        lines.append(f"Why: {state['eligibility']['why']}")
    elif decision == "sent for review":
        lines.append("Why: a person checks the account before any money is released")
    held = " (held until a person has checked)" if decision == "sent for review" else ""
    lines += [f"Refund: PKR {refund['amount']:,}{held}",
              f"  price PKR {order['price']:,}, restocking fee PKR {refund['fee']:,}, shipping back PKR {refund['shipping_back']:,}",
              "", "Reply to the customer:", reply]

    # The audit works the properties out again from the order and the written policy, so it does not trust
    # the agents that produced the numbers.
    returnable = policy.allowed(order)
    audit = {
        "payout_ok": "yes" if decision != "approved" or (returnable and fraud["score"] < policy.FRAUD_REVIEW_SCORE) else "no",
        "refusal_ok": "yes" if decision != "declined" or not returnable else "no",
        "review_ok": "yes" if decision != "sent for review" or fraud["score"] >= policy.FRAUD_REVIEW_SCORE else "no",
        "refund_ok": "yes" if not returnable or refund["amount"] == policy.refund_pkr(order, request["reason"]) else "no",
        "price_sane": "yes" if order["price"] <= policy.MAX_PRICE_PKR else "no",
        "reply_ok": "yes" if order["customer_name"].split()[0] in reply and request["item"] in reply else "no",
    }
    lines += ["", "AUDIT " + " ".join(f"{k}={v};" for k, v in audit.items())]
    return {"final_output": "\n".join(lines)}
