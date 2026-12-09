"""The trip planner: a traveller asks for a trip in plain words, the team says whether it fits the budget.

Loaded by `langgraph dev` (see langgraph.json). Ten agents. The trip router sends the trip down one of three branches,
and the agents of the branch run side by side before the budget planner adds them up:

    request_reader -> weather_check -> trip_router -> day:       transport_finder, food_estimator
                                                      overnight: transport_finder, hotel_finder, food_estimator
                                                      long:      transport_finder, hotel_finder, food_estimator,
                                                                 activity_finder
                      -> budget_planner -> plan_checker -> plan_writer
"""

from langgraph.graph import END, START, StateGraph

from trip_planner import nodes, stubs
from trip_planner.state import Context, State

stubs.start()  # the weather, transport and hotel services and the chat model stand-ins, in this process (see stubs.py)

KINDS = {"request_reader": "llm", "plan_writer": "llm", "weather_check": "tool", "transport_finder": "tool",
         "hotel_finder": "tool"}
ORDER = ["request_reader", "weather_check", "trip_router"]
PARALLEL = ["transport_finder", "hotel_finder", "food_estimator", "activity_finder"]
AFTER = ["budget_planner", "plan_checker", "plan_writer"]

builder = StateGraph(State, context_schema=Context)
for name in ORDER + PARALLEL + AFTER:
    builder.add_node(name, getattr(nodes, name), metadata={"kind": KINDS.get(name, "deterministic")})
builder.add_edge(START, ORDER[0])
for before, after in zip(ORDER, ORDER[1:]):
    builder.add_edge(before, after)
builder.add_conditional_edges("trip_router", nodes.route, PARALLEL)
for name in PARALLEL:  # plain edges, not a list edge: a list-edge join shows no tasks in the server's history
    builder.add_edge(name, AFTER[0])
for before, after in zip(AFTER, AFTER[1:]):
    builder.add_edge(before, after)
builder.add_edge(AFTER[-1], END)
graph = builder.compile()
