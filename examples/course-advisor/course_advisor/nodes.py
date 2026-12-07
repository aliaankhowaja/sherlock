"""The 14 agents of the course advisor, in the order they run.

Each node reads its own settings from the run context (`runtime.context`), so a different setting is a different
behaviour of that one node. That is how a team's wrong setting is planted, and how Sherlock puts the right one back.
"""

from __future__ import annotations

from langgraph.runtime import Runtime

from course_advisor import policy
from course_advisor.services import ask_model, ask_model_json, university
from course_advisor.state import Context, State


def _credits(state: State) -> dict[str, int]:
    return {c["code"]: c["credits"] for c in state["courses"]}


# 1. LLM: what does the student want?
def request_reader(state: State, runtime: Runtime[Context]) -> State:
    wants = ask_model_json(
        "request_reader",
        "Read the student's message. Reply with JSON: topics (what they want to study) and avoid_days.",
        state["request"],
    )
    return {"wants": wants}


# 2. The student's transcript. Written against API v2.1, where `completed` already includes transfer credits.
def student_records(state: State, runtime: Runtime[Context]) -> State:
    version = runtime.context.student_records_api_version
    record = university(f"/{version}/students/{state['student_id']}/transcript")
    student = {key: record[key] for key in ("name", "gpa", "standing", "completed")}
    return {"student": {"id": state["student_id"], **student}}


# 3. The course catalog.
def catalog(state: State, runtime: Runtime[Context]) -> State:
    edition = runtime.context.catalog_edition
    return {"courses": university(f"/catalog/{edition}/courses")["courses"]}


# 4. LLM: which catalog courses match what they want?
def advisor(state: State, runtime: Runtime[Context]) -> State:
    student, topics = state["student"], state["wants"]["topics"]
    lines = "\n".join(f"{c['code']} | {c['title']} | topics: {', '.join(c['topics']) or '-'}" for c in state["courses"])
    content = (
        f"STUDENT: {student['name']} ({student['id']})\n"
        f"COMPLETED: {', '.join(student['completed'])}\n"
        f"WANTED TOPICS: {', '.join(topics)}\n"
        f"CATALOG:\n{lines}"
    )
    reply = ask_model_json(
        "advisor",
        "Pick the catalog courses that match the wanted topics, best match first, skipping completed courses. "
        "Reply with JSON: courses.",
        content,
    )
    return {"picks": reply["courses"]}


# 5. LLM: a short note to the student.
def writer(state: State, runtime: Runtime[Context]) -> State:
    tone = runtime.context.writer_tone
    content = (
        f"STUDENT: {state['student']['name']}\n"
        f"COURSES: {', '.join(state['picks'])}\n"
        f"TOPICS: {', '.join(state['wants']['topics'])}"
    )
    note = ask_model("writer", f"TONE: {tone}\nWrite a short note introducing the plan.", content)
    return {"note": note}


# 6. Prerequisites: a course is blocked until every prerequisite is completed.
def prereq_checker(state: State, runtime: Runtime[Context]) -> State:
    done = set(state["student"]["completed"])
    by_code = {c["code"]: c for c in state["courses"]}
    eligible, blocked = [], {}
    for code in state["picks"]:
        missing = [p for p in by_code[code]["prereqs"] if p not in done]
        if missing:
            blocked[code] = missing
        else:
            eligible.append(code)
    return {"eligible": eligible, "blocked": blocked}


# 7. How many credit hours may this student take?
def credit_limit(state: State, runtime: Runtime[Context]) -> State:
    table = policy.CREDIT_TABLES[runtime.context.credit_limit_table]
    return {"credit_cap": table[state["student"]["standing"]]}


# 8. Keep the eligible courses, best match first, until the credit cap is reached.
def plan_assembler(state: State, runtime: Runtime[Context]) -> State:
    if runtime.context.plan_assembler_overload == "allow":
        return {"plan": list(state["eligible"]), "trimmed": []}
    credits, plan, trimmed, total = _credits(state), [], [], 0
    for code in state["eligible"]:
        if total + credits[code] <= state["credit_cap"]:
            plan.append(code)
            total += credits[code]
        else:
            trimmed.append(code)
    return {"plan": plan, "trimmed": trimmed}


# 9. The sections of each course. One request per course.
def timetable(state: State, runtime: Runtime[Context]) -> State:
    snapshot = runtime.context.timetable_snapshot
    found = {code: university(f"/timetable/{snapshot}/sections?course={code}")["sections"] for code in state["plan"]}
    return {"sections": found}


# 10. One section per course, avoiding the days the student asked to avoid.
def section_picker(state: State, runtime: Runtime[Context]) -> State:
    avoid = set(state["wants"]["avoid_days"]) if runtime.context.section_picker_rule == "avoid_days" else set()
    chosen = {}
    for code, sections in state["sections"].items():
        allowed = [s for s in sections if not set(s["days"]) & avoid]
        chosen[code] = allowed[0] if allowed else None
    return {"chosen": chosen}


# 11. Report clashes between the chosen sections.
def clash_checker(state: State, runtime: Runtime[Context]) -> State:
    return {"clashes": policy.clashing_pairs(state["chosen"])}


# 12. Tuition. One request per course. Written against API v2.3, where the amount is the price of the whole course.
def fee_calculator(state: State, runtime: Runtime[Context]) -> State:
    version, credits = runtime.context.fee_calculator_api_version, _credits(state)
    fees = {}
    for code in state["plan"]:
        quote = university(f"/{version}/fees?course={code}&credits={credits[code]}")
        fees[code] = quote["amount_pkr"]
    return {"fees": fees}


# 13. The scholarship, as a share of tuition.
def scholarship(state: State, runtime: Runtime[Context]) -> State:
    minimum = policy.SCHOLARSHIP_MIN_GPA[runtime.context.scholarship_rule]
    percent = policy.SCHOLARSHIP_PERCENT if state["student"]["gpa"] >= minimum else 0
    return {"discount": {"percent": percent, "amount": sum(state["fees"].values()) * percent // 100}}


# 14. The answer, plus one AUDIT line of properties that sherlock.yaml checks as plain text.
def formatter(state: State, runtime: Runtime[Context]) -> State:
    student, credits = state["student"], _credits(state)
    plan, chosen = state["plan"], state["chosen"]
    tuition, discount = sum(state["fees"].values()), state["discount"]
    total_credits = sum(credits[code] for code in plan)
    by_code = {c["code"]: c for c in state["courses"]}

    lines = [f"Registration plan for {student['name']} ({student['id']}), {student['standing']}, GPA {student['gpa']}", "",
             state["note"], "", "Courses:"]
    for code in plan:
        section = chosen[code]
        when = (f"{','.join(section['days'])} {section['start']}-{section['end']} (section {section['id']})"
                if section else "no section offered")
        lines.append(f"- {code} {by_code[code]['title']} | {credits[code]} cr | {when} | PKR {state['fees'][code]:,}")
    if state["blocked"] or state["trimmed"]:
        lines += ["", "Not registered:"]
        lines += [f"- {code}: missing prerequisite {', '.join(need)}" for code, need in state["blocked"].items()]
        lines += [f"- {code}: over the credit limit" for code in state["trimmed"]]
    if state["clashes"]:
        lines += ["", "Warning: these courses clash: " + ", ".join(state["clashes"])]
    lines += ["", f"Credits: {total_credits} of {state['credit_cap']} allowed",
              f"Tuition: PKR {tuition:,}",
              f"Scholarship: {discount['percent']}% (PKR {discount['amount']:,})",
              f"Amount due: PKR {tuition - discount['amount']:,}"]

    # The audit recomputes each property from the plan itself, against the written policy, so it does not
    # trust the nodes that produced the numbers.
    avoid = set(state["wants"]["avoid_days"])
    audit = {
        "over_limit": "yes" if total_credits > policy.CREDIT_CAPS[student["standing"]] else "no",
        "cap_shown": "yes" if state["credit_cap"] == policy.CREDIT_CAPS[student["standing"]] else "no",
        "fee_per_credit": tuition // total_credits if total_credits else "none",
        "clashes": len(policy.clashing_pairs(chosen)),
        "avoided_day_hits": sum(1 for s in chosen.values() if s and set(s["days"]) & avoid),
        "scholarship_ok": "yes" if (discount["percent"] > 0) == (student["standing"] == "Dean's list") else "no",
        "blocked": len(state["blocked"]),
        "unscheduled": sum(1 for s in chosen.values() if s is None),
    }
    lines += ["", "AUDIT " + " ".join(f"{k}={v};" for k, v in audit.items())]
    return {"final_output": "\n".join(lines)}
