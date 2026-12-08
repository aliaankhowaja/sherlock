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

    discount_percent: float = CONFIG["discount_percent"]  # discount_applier
    discount_min_order: int = CONFIG["discount_min_order"]  # discount_applier
    delivery_fee: int = CONFIG["delivery_fee"]  # delivery_fee
    free_delivery_over: int = CONFIG["free_delivery_over"]  # delivery_fee
    letter_tone: str = CONFIG["letter_tone"]  # receipt_writer


class State(TypedDict, total=False):
    request: str
    order: dict
    name: str
    lines: list
    food_total: int
    discount: int
    after_discount: int
    fee_charged: int
    total: int
    card_balance: int
    verdict: str
    letter: str
    final_output: str
