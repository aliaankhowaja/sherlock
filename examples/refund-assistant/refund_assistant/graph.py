"""The refund assistant: a customer writes why they want their money back, the team decides and replies.

Loaded by `langgraph dev` (see langgraph.json). The agents run one after another:

    request_reader -> order_lookup -> policy_checker -> refund_calculator -> fraud_check -> reply_writer -> formatter

The orders service, the fraud service and the chat model are stand-ins started right here (see stubs.py).
"""

from langgraph.graph import END, START, StateGraph

from refund_assistant import nodes, stubs
from refund_assistant.state import Context, State

stubs.start()

KINDS = {"request_reader": "llm", "reply_writer": "llm", "order_lookup": "tool", "fraud_check": "tool"}
ORDER = ["request_reader", "order_lookup", "policy_checker", "refund_calculator", "fraud_check", "reply_writer", "formatter"]

builder = StateGraph(State, context_schema=Context)
for name in ORDER:
    builder.add_node(name, getattr(nodes, name), metadata={"kind": KINDS.get(name, "deterministic")})
builder.add_edge(START, ORDER[0])
for before, after in zip(ORDER, ORDER[1:]):
    builder.add_edge(before, after)
builder.add_edge(ORDER[-1], END)
graph = builder.compile()
