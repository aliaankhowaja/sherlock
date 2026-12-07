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

    interest_rate_percent: float = CONFIG["interest_rate_percent"]  # affordability_calculator
    max_debt_to_income: float = CONFIG["max_debt_to_income"]  # policy_checker
    min_credit_score: int = CONFIG["min_credit_score"]  # policy_checker
    max_amount_months_of_income: int = CONFIG["max_amount_months_of_income"]  # policy_checker
    payroll_api_version: str = CONFIG["payroll_api_version"]  # income_verifier
    credit_bureau_api_version: str = CONFIG["credit_bureau_api_version"]  # credit_score_lookup
    letter_tone: str = CONFIG["letter_tone"]  # letter_writer


class State(TypedDict, total=False):
    applicant_id: str
    request: str
    application: dict
    name: str
    employer: str
    verified_income: int
    credit_score: int
    existing_debt: int
    instalment: int
    debt_counted: int
    dti_percent: float
    decision: str
    reasons: list
    letter: str
    final_output: str
