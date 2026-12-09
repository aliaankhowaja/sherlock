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

    child_age_limit: int = CONFIG["child_age_limit"]  # triage_router
    urgent_after_days: int = CONFIG["urgent_after_days"]  # triage_router
    children_last_hour: int = CONFIG["children_last_hour"]  # children_desk
    children_discount_percent: float = CONFIG["children_discount_percent"]  # children_desk
    general_last_hour: int = CONFIG["general_last_hour"]  # general_desk
    skin_days: str = CONFIG["skin_days"]  # skin_desk
    coverage_cap_percent: float = CONFIG["coverage_cap_percent"]  # insurance_checker
    fee_children: int = CONFIG["fee_children"]  # fee_calculator
    fee_general: int = CONFIG["fee_general"]  # fee_calculator
    fee_skin: int = CONFIG["fee_skin"]  # fee_calculator
    tax_percent: float = CONFIG["tax_percent"]  # fee_calculator
    notice_hours: int = CONFIG["notice_hours"]  # slot_picker
    booking_window_days: int = CONFIG["booking_window_days"]  # slot_picker
    letter_tone: str = CONFIG["letter_tone"]  # confirmation_writer


class State(TypedDict, total=False):
    request: str
    patient: dict
    department: str
    urgent: bool
    limits: dict
    slots: list
    coverage: float
    slot: dict | None
    fee: int
    review: str
    letter: str
    final_output: str
