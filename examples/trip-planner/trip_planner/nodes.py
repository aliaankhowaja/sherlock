"""The ten agents of the trip planner, in the order they run (the middle four run side by side).

Each node reads its own settings from the run context (`runtime.context`), so a different setting is a different
behaviour of that one node. That is how a wrong setting is planted, and how Sherlock puts the right one back.
"""

from __future__ import annotations

from urllib.parse import quote

from langgraph.runtime import Runtime

from trip_planner import policy
from trip_planner.prompts import READER_PROMPT, WRITER_PROMPT
from trip_planner.services import ask_model, ask_model_json, hotels, transport, weather
from trip_planner.state import Context, State

BRANCHES = {  # which agents run side by side for each kind of trip
    "day": ["transport_finder", "food_estimator"],
    "overnight": ["transport_finder", "hotel_finder", "food_estimator"],
    "long": ["transport_finder", "hotel_finder", "food_estimator", "activity_finder"],
}


def settings(runtime: Runtime[Context]) -> Context:
    """The run context, or the settings in config.yaml when the caller sent none."""
    return runtime.context or Context()


def pkr(amount: int) -> str:
    return f"PKR {amount:,}"


# 1. LLM: who is travelling, where to, for how many nights, and what is the budget?
def request_reader(state: State, runtime: Runtime[Context]) -> State:
    rule = settings(runtime).nights_rule
    trip = ask_model_json("request_reader", f"NIGHTS_RULE: {rule}\n{READER_PROMPT}", state["request"])
    return {"trip": trip, **{k: trip[k] for k in ("name", "origin", "destination", "people", "nights", "budget")}}


# 2. Tool: the weather service says how likely rain is at the destination.
def weather_check(state: State, runtime: Runtime[Context]) -> State:
    chance = weather(f"/v1/forecast/{quote(state['destination'])}")["rain_chance"]
    return {"rain_chance": chance, "rain_warning": chance >= settings(runtime).rain_warning_percent}


# 3. Code: day trip, overnight trip or long trip. This decides which agents run next (see `route`).
def trip_router(state: State, runtime: Runtime[Context]) -> State:
    return {"kind": policy.trip_kind(state["nights"], settings(runtime).long_trip_from_nights)}


def route(state: State) -> list[str]:
    return BRANCHES[state["kind"]]


# 4a. Tool: the bus fare, from the transport service.
def transport_finder(state: State, runtime: Runtime[Context]) -> State:
    fare = transport(f"/v1/fares/{quote(state['origin'])}/{quote(state['destination'])}")["fare"]
    cost = policy.transport_cost(state["people"], fare, settings(runtime).fuel_surcharge_percent)
    return {"fare_each": fare, "transport_cost": cost}


# 4b. Tool: the room price, from the hotel service (overnight and long trips only).
def hotel_finder(state: State, runtime: Runtime[Context]) -> State:
    rate = hotels(f"/v1/hotels/{quote(state['destination'])}")["room_per_night"]
    cost = policy.hotel_cost(state["people"], state["nights"], rate, settings(runtime).hotel_tax_percent)
    return {"room_rate": rate, "hotel_cost": cost}


# 4c. Code: meals for everyone for every day.
def food_estimator(state: State, runtime: Runtime[Context]) -> State:
    return {"food_cost": policy.food_cost(state["people"], state["nights"], settings(runtime).food_per_person_per_day)}


# 4d. Code: sightseeing tickets (long trips only).
def activity_finder(state: State, runtime: Runtime[Context]) -> State:
    return {"activity_cost": policy.activity_cost(state["people"], state["nights"],
                                                  settings(runtime).activity_per_person_per_day)}


# 5. Code: add everything up, take off the group discount, add the desk's service charge.
def budget_planner(state: State, runtime: Runtime[Context]) -> State:
    ctx = settings(runtime)
    subtotal = sum(state.get(k, 0) for k in ("transport_cost", "hotel_cost", "food_cost", "activity_cost"))
    total = policy.trip_total(subtotal, state["people"], ctx.group_discount_percent, ctx.group_discount_from_people,
                              ctx.service_charge_percent)
    return {"subtotal": subtotal, "total": total}


# 6. Code: review the plan: is it within budget, is rain coming, does the hotel cover the nights asked for?
def plan_checker(state: State, runtime: Runtime[Context]) -> State:
    issues = []
    if state["total"] > state["budget"]:
        issues.append(f"over budget by {pkr(state['total'] - state['budget'])}")
    if state["rain_warning"]:
        issues.append("rain is likely")
    if state["kind"] != "day" and "hotel_cost" not in state:
        issues.append("no hotel booked")
    return {"verdict": "over" if state["total"] > state["budget"] else "fits", "issues": issues}


# 7. LLM: the note to the traveller, then the answer with one AUDIT line that sherlock.yaml checks as plain text.
def plan_writer(state: State, runtime: Runtime[Context]) -> State:
    summary, verdict = state["trip"]["summary"], state["verdict"]
    rain = "yes" if state["rain_warning"] else "no"
    content = (f"TRAVELLER: {state['name']}\nVERDICT: {verdict}\nDESTINATION: {state['destination']}\n"
               f"TRIP: {summary}\nRAIN: {rain}")
    letter = ask_model("plan_writer", f"TONE: {settings(runtime).letter_tone}\n{WRITER_PROMPT}", content)

    lines = [
        f"Trip plan for {state['name']}: {'FITS BUDGET' if verdict == 'fits' else 'OVER BUDGET'}",
        "",
        letter,
        "",
        f"Trip: {summary}",
        f"Budget: {pkr(state['budget'])}",
    ]

    # The audit recomputes each property from the traveller's own words and the printed board, so it does not
    # trust the agents that produced the numbers.
    origin, dest, people = state["origin"], state["destination"], state["people"]
    wanted = "fits your budget" if verdict == "fits" else "is over your budget"
    asked_nights = policy.nights_in(state["request"])
    audit = {
        "verdict_ok": "yes" if verdict == policy.board_verdict(origin, dest, people, asked_nights, state["budget"])
                      else "no",
        "nights_ok": "yes" if state["nights"] == asked_nights else "no",
        "prices_ok": "yes" if state["fare_each"] == policy.FARES[f"{origin}>{dest}"]
                     and state.get("room_rate", policy.ROOMS[dest]) == policy.ROOMS[dest] else "no",
        "weather_ok": "yes" if (("rain is likely" in letter) == (policy.RAIN[dest] >= policy.RAIN_WARNING_PERCENT))
                      else "no",
        "letter_ok": "yes" if wanted in letter and summary in letter else "no",
    }
    lines += ["", "AUDIT " + " ".join(f"{k}={v};" for k, v in audit.items())]
    return {"letter": letter, "final_output": "\n".join(lines)}
