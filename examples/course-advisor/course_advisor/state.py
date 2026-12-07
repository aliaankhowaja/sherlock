"""What flows between the agents (State) and what each agent can be configured with (Context)."""

from dataclasses import dataclass
from typing import TypedDict


@dataclass
class Context:
    """Settings of the team, given per run. The defaults are the known-good setting of every agent.

    The values come from config.yaml (Sherlock sends that file with every test run). A name that starts with an
    agent's name belongs to that agent, which is how Sherlock knows whom a changed setting is about.
    """

    student_records_api_version: str = "v2.1"
    catalog_edition: str = "2025-08"
    writer_tone: str = "friendly"
    credit_limit_table: str = "2025"
    plan_assembler_overload: str = "trim"
    timetable_snapshot: str = "2025-08"
    section_picker_rule: str = "avoid_days"
    fee_calculator_api_version: str = "v2.3"
    scholarship_rule: str = "2025"


class State(TypedDict, total=False):
    student_id: str
    request: str
    wants: dict
    student: dict
    courses: list
    picks: list
    note: str
    eligible: list
    blocked: dict
    credit_cap: int
    plan: list
    trimmed: list
    sections: dict
    chosen: dict
    clashes: list
    fees: dict
    discount: dict
    final_output: str
