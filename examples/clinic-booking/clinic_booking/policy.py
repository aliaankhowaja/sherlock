"""The clinic's printed rules and timetable, and the arithmetic of a booking.

The agents are configured through config.yaml; the confirmation writer's AUDIT line checks their answers against this board.
Today is always Monday 08:00 in this example, so the answers never depend on the date the test is run.
"""

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
NOW = 8  # hours after midnight on Monday
SKIN_SYMPTOMS = {"rash", "eczema", "acne", "itchy skin"}

CHILD_AGE_LIMIT = 12
URGENT_AFTER_DAYS = 3
LAST_HOUR = {"children": 17, "general": 20, "skin": 20}
SKIN_DAYS = "tue,thu"
CHILDREN_DISCOUNT = 10
COVERAGE_CAP = 80
FEES = {"children": 1500, "general": 2000, "skin": 3000}
TAX_PERCENT = 5
NOTICE_HOURS = 2
WINDOW_DAYS = 4

# What each plan pays back, in percent of the fee.
COVERAGE = {"jubilee silver": 60, "jubilee gold": 80, "efu basic": 40, "efu plus": 70, "adamjee standard": 50}

# (doctor, day, time, reserved for urgent patients) - what the clinic's timetable service lists, per department.
_ROWS = {
    "children": [
        ("Dr Sana Malik", 0, "11:30", True), ("Dr Sana Malik", 1, "10:00", False), ("Dr Sana Malik", 1, "16:30", False),
        ("Dr Sana Malik", 2, "09:30", False), ("Dr Sana Malik", 4, "12:00", False),
        ("Dr Imtiaz Hussain", 0, "17:30", False), ("Dr Imtiaz Hussain", 1, "12:00", False),
        ("Dr Imtiaz Hussain", 2, "14:00", False), ("Dr Imtiaz Hussain", 3, "10:30", False),
    ],
    "general": [
        ("Dr Farah Khan", 0, "10:30", True), ("Dr Farah Khan", 0, "18:00", False), ("Dr Farah Khan", 1, "11:00", False),
        ("Dr Farah Khan", 2, "18:30", False), ("Dr Farah Khan", 4, "19:30", False),
        ("Dr Zubair Ahmed", 0, "20:30", False), ("Dr Zubair Ahmed", 1, "09:30", False),
        ("Dr Zubair Ahmed", 2, "10:00", False), ("Dr Zubair Ahmed", 3, "14:30", False),
    ],
    "skin": [
        ("Dr Nadia Sheikh", 1, "11:00", False), ("Dr Nadia Sheikh", 1, "15:30", False),
        ("Dr Nadia Sheikh", 3, "10:00", False), ("Dr Nadia Sheikh", 3, "14:00", False),
        ("Dr Kamran Ali", 1, "09:00", True), ("Dr Kamran Ali", 2, "11:00", False), ("Dr Kamran Ali", 3, "16:00", False),
    ],
}
SCHEDULE = {
    dept: [{"doctor": d, "day": day, "time": t, "reserved": r, "department": dept} for d, day, t, r in rows]
    for dept, rows in _ROWS.items()
}


def department(age: int, symptom: str, child_age_limit: int) -> str:
    return "children" if age < child_age_limit else "skin" if symptom in SKIN_SYMPTOMS else "general"


def is_urgent(urgent_words: bool, days: int, after_days: int) -> bool:
    return urgent_words or days >= after_days


def hour_of(slot: dict) -> float:
    h, m = slot["time"].split(":")
    return int(h) + int(m) / 60


def pay(base: float, coverage_percent: float, tax_percent: float) -> int:
    """What the patient pays: the fee minus what the plan pays back, plus tax, to the nearest PKR 50 (the clinic quotes round amounts)."""
    return int((base * (100 - coverage_percent) / 100 * (1 + tax_percent / 100)) / 50 + 0.5) * 50


def pick(slots: list, urgent: bool, notice: int, window: int, deadline: int | None, last_hour: float, days: str = "") -> dict | None:
    """The earliest slot that is far enough away, within the window and the patient's deadline, before the department's
    last hour, on the skin days when given, and not reserved unless the patient is urgent."""
    allowed = [d.strip() for d in days.split(",")] if days else []
    last_day = window if deadline is None else min(window, deadline)
    fits = [s for s in slots
            if s["day"] * 24 + hour_of(s) >= NOW + notice and s["day"] <= last_day and hour_of(s) <= last_hour
            and (urgent or not s["reserved"]) and (not allowed or DAYS[s["day"]][:3].lower() in allowed)]
    return min(fits, key=lambda s: s["day"] * 24 + hour_of(s)) if fits else None


def board(patient: dict) -> dict:
    """What the printed board gives for this patient: department, slot and fee."""
    dept = department(patient["age"], patient["symptom"], CHILD_AGE_LIMIT)
    slot = pick(SCHEDULE[dept], is_urgent(patient["urgent_words"], patient["days"], URGENT_AFTER_DAYS), NOTICE_HOURS,
                WINDOW_DAYS, patient["by_day"], LAST_HOUR[dept], SKIN_DAYS if dept == "skin" else "")
    cover = min(COVERAGE.get(f"{patient['insurer']} {patient['plan']}".lower(), 0), COVERAGE_CAP)
    return {"department": dept, "slot": slot, "fee": pay(FEES[dept] * (100 - (CHILDREN_DISCOUNT if dept == "children" else 0)) / 100, cover, TAX_PERCENT)}
