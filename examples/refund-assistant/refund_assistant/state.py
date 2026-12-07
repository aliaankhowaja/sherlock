"""What flows between the agents (State) and what each agent can be configured with (Context)."""

from dataclasses import dataclass, field
from typing import TypedDict


@dataclass
class Context:
    """The store's refund settings, given per run. The defaults match config.yaml, the known-good setting of every agent.

    config.yaml says which agent reads each one; checks/node-map.yaml tells Sherlock the same thing.
    """

    orders_api_version: str = "v1"  # order_lookup
    return_window_days: int = 30  # policy_checker
    non_returnable_categories: list[str] = field(default_factory=lambda: ["beauty", "grocery", "gift_card"])  # policy_checker
    restocking_fee_percent: int = 10  # refund_calculator
    fraud_threshold: int = 70  # fraud_check
    reply_tone: str = "friendly"  # reply_writer


class State(TypedDict, total=False):
    message: str
    request: dict
    order: dict
    eligibility: dict
    refund: dict
    fraud: dict
    reply: str
    final_output: str
