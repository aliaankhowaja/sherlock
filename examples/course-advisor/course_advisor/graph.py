"""The course advisor: a student asks for courses in plain words, the team returns a registration plan with fees.

Loaded by `langgraph dev` (see langgraph.json). The agents run one after another:

    request_reader -> student_records -> catalog -> advisor -> writer -> prereq_checker -> credit_limit
        -> plan_assembler -> timetable -> section_picker -> clash_checker -> fee_calculator -> scholarship -> formatter
"""

from langgraph.graph import END, START, StateGraph

from course_advisor import nodes, stubs
from course_advisor.state import Context, State

stubs.start()  # the stand-in university and model, in this process, so `langgraph dev` alone runs everything

KINDS = {"request_reader": "llm", "advisor": "llm", "writer": "llm"}
ORDER = [
    "request_reader", "student_records", "catalog", "advisor", "writer", "prereq_checker", "credit_limit",
    "plan_assembler", "timetable", "section_picker", "clash_checker", "fee_calculator", "scholarship", "formatter",
]

builder = StateGraph(State, context_schema=Context)
for name in ORDER:
    builder.add_node(name, getattr(nodes, name), metadata={"kind": KINDS.get(name, "deterministic")})
builder.add_edge(START, ORDER[0])
for before, after in zip(ORDER, ORDER[1:]):
    builder.add_edge(before, after)
builder.add_edge(ORDER[-1], END)
graph = builder.compile()
