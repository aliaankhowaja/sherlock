"""University policy, written down once. The nodes follow it; the Formatter's audit line checks the result against it."""

PER_CREDIT_HOUR = 18000  # PKR, tuition per credit hour

# Most credit hours a student may register for, by academic standing.
CREDIT_CAPS = {"Probation": 12, "Good standing": 18, "Dean's list": 21}
# The table that was in force before 2025: probation students could register like everyone else.
LEGACY_CREDIT_CAPS = {**CREDIT_CAPS, "Probation": 18}
CREDIT_TABLES = {"2025": CREDIT_CAPS, "2019": LEGACY_CREDIT_CAPS}

SCHOLARSHIP_PERCENT = 15  # of tuition, for the Dean's list
# Current rule: GPA 3.5 and above. The old rule paid it from GPA 3.0.
SCHOLARSHIP_MIN_GPA = {"2025": 3.5, "legacy": 3.0}


def minutes(clock: str) -> int:
    hours, mins = clock.split(":")
    return int(hours) * 60 + int(mins)


def overlap(a: dict, b: dict) -> bool:
    """Two sections clash when they share a day and their times overlap (touching at one instant is fine)."""
    if not set(a["days"]) & set(b["days"]):
        return False
    return minutes(a["start"]) < minutes(b["end"]) and minutes(b["start"]) < minutes(a["end"])


def clashing_pairs(chosen: dict) -> list[str]:
    """`chosen` maps a course code to its section (or None). Returns the clashing pairs, as 'CS310/CS401'."""
    codes = sorted(code for code, section in chosen.items() if section)
    return [f"{a}/{b}" for i, a in enumerate(codes) for b in codes[i + 1:] if overlap(chosen[a], chosen[b])]
