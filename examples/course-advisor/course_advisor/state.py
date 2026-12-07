"""What flows between the agents (State) and what each agent can be configured with (Context)."""

from dataclasses import dataclass
from typing import TypedDict


@dataclass
class Context:
    """Settings of the team, given per run. The defaults are the known-good setting of every agent.

    A name that starts with an agent's name belongs to that agent. The two that do not are listed in
    checks/node-map.yaml, which tells Sherlock which agent they configure.
    """

    transcript_api_version: str = "v2.1"  # student_records
    catalog_edition: str = "2025-08"  # catalog
    writer_tone: str = "friendly"  # writer
    credit_limit_table: str = "2025"  # credit_limit
    plan_assembler_overload: str = "trim"  # plan_assembler: "trim" keeps the plan within the cap
    timetable_snapshot: str = "2025-08"  # timetable
    section_picker_rule: str = "avoid_days"  # section_picker
    fees_api_version: str = "v2.3"  # fee_calculator
    scholarship_rule: str = "2025"  # scholarship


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
