"""The lunch-order assistant: a customer sends a lunch order in plain words, the team says whether their lunch card covers it.

Loaded by `langgraph dev` (see langgraph.json). The agents run one after another:

    order_reader -> menu_lookup -> discount_applier -> delivery_fee -> balance_checker -> receipt_writer
"""

from langgraph.graph import END, START, StateGraph

from lunch_order import nodes, stubs
from lunch_order.state import Context, State

stubs.start()  # the menu service and chat model stand-ins, in this process (see stubs.py)

KINDS = {"order_reader": "llm", "menu_lookup": "tool", "receipt_writer": "llm"}
ORDER = ["order_reader", "menu_lookup", "discount_applier", "delivery_fee", "balance_checker", "receipt_writer"]

builder = StateGraph(State, context_schema=Context)
for name in ORDER:
    builder.add_node(name, getattr(nodes, name), metadata={"kind": KINDS.get(name, "deterministic")})
builder.add_edge(START, ORDER[0])
for before, after in zip(ORDER, ORDER[1:]):
    builder.add_edge(before, after)
builder.add_edge(ORDER[-1], END)
graph = builder.compile()
