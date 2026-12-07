"""The loan assistant: a customer asks for a loan in plain words, the team returns a pre-approval decision and letter.

Loaded by `langgraph dev` (see langgraph.json). The agents run one after another:

    application_reader -> income_verifier -> credit_score_lookup -> affordability_calculator
        -> policy_checker -> letter_writer -> formatter
"""

from langgraph.graph import END, START, StateGraph

from loan_assistant import nodes, stubs
from loan_assistant.state import Context, State

stubs.start()  # the payroll API, credit bureau and chat model stand-ins, in this process (see stubs.py)

KINDS = {"application_reader": "llm", "income_verifier": "tool", "credit_score_lookup": "tool", "letter_writer": "llm"}
ORDER = [
    "application_reader", "income_verifier", "credit_score_lookup", "affordability_calculator", "policy_checker",
    "letter_writer", "formatter",
]

builder = StateGraph(State, context_schema=Context)
for name in ORDER:
    builder.add_node(name, getattr(nodes, name), metadata={"kind": KINDS.get(name, "deterministic")})
builder.add_edge(START, ORDER[0])
for before, after in zip(ORDER, ORDER[1:]):
    builder.add_edge(before, after)
builder.add_edge(ORDER[-1], END)
graph = builder.compile()
