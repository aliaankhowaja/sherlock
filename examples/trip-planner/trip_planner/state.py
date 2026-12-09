"""What flows between the agents (State) and what each agent can be configured with (Context)."""

from dataclasses import dataclass
from pathlib import Path
from typing import TypedDict

import yaml

CONFIG = yaml.safe_load((Path(__file__).resolve().parent.parent / "config.yaml").read_text(encoding="utf-8"))


@dataclass
class Context:
    """Settings of the team, given per run. Sherlock sends config.yaml with every test run; when nothing is sent
    (LangGraph Studio, a plain call) the values in config.yaml are used. Each setting's agent is in node-map.yaml."""

    nights_rule: str = CONFIG["nights_rule"]  # request_reader
    rain_warning_percent: int = CONFIG["rain_warning_percent"]  # weather_check
    long_trip_from_nights: int = CONFIG["long_trip_from_nights"]  # trip_router
    fuel_surcharge_percent: float = CONFIG["fuel_surcharge_percent"]  # transport_finder
    hotel_tax_percent: float = CONFIG["hotel_tax_percent"]  # hotel_finder
    food_per_person_per_day: int = CONFIG["food_per_person_per_day"]  # food_estimator
    activity_per_person_per_day: int = CONFIG["activity_per_person_per_day"]  # activity_finder
    group_discount_percent: float = CONFIG["group_discount_percent"]  # budget_planner
    group_discount_from_people: int = CONFIG["group_discount_from_people"]  # budget_planner
    service_charge_percent: float = CONFIG["service_charge_percent"]  # budget_planner
    letter_tone: str = CONFIG["letter_tone"]  # plan_writer


class State(TypedDict, total=False):
    request: str
    trip: dict
    name: str
    origin: str
    destination: str
    people: int
    nights: int
    budget: int
    kind: str
    rain_chance: int
    rain_warning: bool
    fare_each: int
    transport_cost: int
    room_rate: int
    hotel_cost: int
    food_cost: int
    activity_cost: int
    subtotal: int
    total: int
    verdict: str
    issues: list
    letter: str
    final_output: str
