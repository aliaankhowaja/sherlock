"""The clinic-booking assistant: a patient writes to the clinic in plain words, the team books the earliest slot.

Loaded by `langgraph dev` (see langgraph.json). The agents:

    intake_reader -> triage_router -> one of children_desk / general_desk / skin_desk
        -> (side by side) doctor_finder -> slot_picker   and   insurance_checker -> fee_calculator
        -> booking_checker (waits for both lanes) -> confirmation_writer
"""

from langgraph.graph import END, START, StateGraph

from clinic_booking import nodes, stubs
from clinic_booking.state import Context, State

stubs.start()  # the timetable service, insurer service and chat model stand-ins, in this process (see stubs.py)

KINDS = {"intake_reader": "llm", "doctor_finder": "tool", "insurance_checker": "tool", "confirmation_writer": "llm"}
DESKS = {"children": "children_desk", "general": "general_desk", "skin": "skin_desk"}
NAMES = ["intake_reader", "triage_router", *DESKS.values(), "doctor_finder", "insurance_checker", "slot_picker",
         "fee_calculator", "booking_checker", "confirmation_writer"]

builder = StateGraph(State, context_schema=Context)
for name in NAMES:
    builder.add_node(name, getattr(nodes, name), metadata={"kind": KINDS.get(name, "deterministic")})
builder.add_edge(START, "intake_reader")
builder.add_edge("intake_reader", "triage_router")
builder.add_conditional_edges("triage_router", nodes.route, DESKS)
for desk in DESKS.values():
    builder.add_edge(desk, "doctor_finder")  # the two lanes start side by side
    builder.add_edge(desk, "insurance_checker")
builder.add_edge("doctor_finder", "slot_picker")
builder.add_edge("insurance_checker", "fee_calculator")
builder.add_edge("slot_picker", "booking_checker")  # both lanes end in the same step, so the checker runs once
builder.add_edge("fee_calculator", "booking_checker")
builder.add_edge("booking_checker", "confirmation_writer")
builder.add_edge("confirmation_writer", END)
graph = builder.compile()
