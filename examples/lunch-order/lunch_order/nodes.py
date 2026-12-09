"""The six agents of the lunch-order assistant, in the order they run.

Each node reads its own settings from the run context (`runtime.context`), so a different setting is a different
behaviour of that one node. That is how a wrong setting is planted, and how Sherlock puts the right one back.
"""

from __future__ import annotations

from langgraph.runtime import Runtime

from lunch_order import policy
from lunch_order.prompts import READER_PROMPT, RECEIPT_PROMPT
from lunch_order.services import ask_model, ask_model_json, menu
from lunch_order.state import Context, State


def settings(runtime: Runtime[Context]) -> Context:
    """The run context, or the settings in config.yaml when the caller sent none."""
    return runtime.context or Context()


def pkr(amount: int) -> str:
    return f"PKR {amount:,}"


# 1. LLM: what does the customer want, and how much is on their lunch card?
def order_reader(state: State, runtime: Runtime[Context]) -> State:
    order = ask_model_json("order_reader", READER_PROMPT, state["request"])
    return {"order": order, "name": order["name"], "card_balance": order["card_balance"]}


# 2. Tool: the price of each item, from the cafe's menu service.
def menu_lookup(state: State, runtime: Runtime[Context]) -> State:
    prices = menu("/v1/menu")["items"]
    lines = [{**i, "price": prices[i["item"]]} for i in state["order"]["items"]]
    return {"lines": lines, "food_total": sum(line["price"] * line["qty"] for line in lines)}


# 3. Code: the lunch discount, when the food is big enough.
def discount_applier(state: State, runtime: Runtime[Context]) -> State:
    ctx = settings(runtime)
    off = policy.discount(state["food_total"], ctx.discount_percent, ctx.discount_min_order)
    return {"discount": off, "after_discount": state["food_total"] - off}


# 4. Code: the rider's fee, and the total to pay.
def delivery_fee(state: State, runtime: Runtime[Context]) -> State:
    ctx = settings(runtime)
    fee = policy.delivery(state["order"]["delivery"], state["after_discount"], ctx.delivery_fee, ctx.free_delivery_over)
    return {"fee_charged": fee, "total": state["after_discount"] + fee}


# 5. Code: does the lunch card cover the total?
def balance_checker(state: State, runtime: Runtime[Context]) -> State:
    return {"verdict": "covered" if state["total"] <= state["card_balance"] else "not covered"}


# 6. LLM: the note to the customer, then the answer with one AUDIT line that sherlock.yaml checks as plain text.
def receipt_writer(state: State, runtime: Runtime[Context]) -> State:
    summary, verdict = state["order"]["summary"], state["verdict"]
    content = f"CUSTOMER: {state['name']}\nVERDICT: {verdict}\nORDER: {summary}"
    letter = ask_model("receipt_writer", f"TONE: {settings(runtime).letter_tone}\n{RECEIPT_PROMPT}", content)

    how = "delivery" if state["order"]["delivery"] else "pick-up"
    lines = [
        f"Lunch order for {state['name']}: {'CARD COVERS IT' if verdict == 'covered' else 'CARD DOES NOT COVER IT'}",
        "",
        letter,
        "",
        f"Order: {summary} ({how})",
        f"Card balance: {pkr(state['card_balance'])}",
    ]

    # The audit recomputes each property from the facts above and the printed board, so it does not
    # trust the agents that produced the numbers.
    wanted = "is covered by your card" if verdict == "covered" else "is not covered by your card"
    audit = {
        "verdict_ok": "yes" if verdict == policy.board_verdict(state["lines"], state["order"]["delivery"],
                                                               state["card_balance"]) else "no",
        "prices_ok": "yes" if all(line["price"] == policy.MENU[line["item"]] for line in state["lines"]) else "no",
        "letter_ok": "yes" if wanted in letter and summary in letter else "no",
    }
    lines += ["", "AUDIT " + " ".join(f"{k}={v};" for k, v in audit.items())]
    return {"letter": letter, "final_output": "\n".join(lines)}
