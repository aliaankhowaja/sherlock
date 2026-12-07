"""The made-up university behind the example: students, courses, timetable. Used only by university_api.py."""

PER_CREDIT_HOUR = 18000  # PKR

BASE = ["CS101", "CS201", "MATH101"]
STUDENTS = {  # id: (name, gpa, standing, completed here, transferred in)
    "S1001": ("Ayesha Khan", 3.62, "Dean's list", BASE + ["MATH201"], []),
    "S1002": ("Bilal Ahmed", 2.90, "Good standing", BASE, []),
    "S1003": ("Hina Malik", 3.20, "Good standing", BASE, []),
    "S1004": ("Omar Farooq", 1.90, "Probation", BASE, []),
    "S1005": ("Sana Iqbal", 3.10, "Good standing", ["CS101", "MATH101"], ["CS201", "MATH201"]),
    "S1006": ("Usman Tariq", 3.30, "Good standing", BASE + ["MATH201", "CS320", "CS401"], []),
    "S1007": ("Zainab Ali", 2.80, "Good standing", BASE + ["CS320"], []),
    "S1008": ("Hamza Raza", 3.00, "Good standing", BASE, []),
    "S1009": ("Maryam Nawaz", 3.70, "Dean's list", BASE + ["MATH201", "CS401"], []),
    "S1010": ("Daniyal Sheikh", 3.40, "Good standing", BASE, []),
}

COURSES = [  # code, title, credit hours, topics, prerequisites
    ("CS201", "Data Structures", 3, [], []),
    ("CS310", "Database Systems", 3, ["Databases"], ["CS201"]),
    ("CS320", "Computer Networks", 3, ["Networks"], ["CS201"]),
    ("CS330", "Operating Systems", 3, ["Operating Systems"], ["CS201"]),
    ("CS340", "Compiler Construction", 3, ["Compilers"], ["CS201"]),
    ("CS350", "Software Engineering", 3, ["Software Engineering"], []),
    ("CS360", "Web Engineering", 3, ["Web Engineering"], ["CS201"]),
    ("CS401", "Artificial Intelligence", 3, ["AI"], ["CS201"]),
    ("CS402", "Machine Learning", 3, ["Machine Learning"], ["CS401", "MATH201"]),
    ("CS420", "Information Security", 3, ["Information Security"], ["CS320"]),
    ("MATH201", "Probability and Statistics", 3, ["Statistics"], []),
]
# The 2024-08 catalog still lists databases under their old code, which is no longer taught.
OLD_CODES = {"CS310": "CS305"}

MW, TT = ["Mon", "Wed"], ["Tue", "Thu"]


def section(sid, days, start, end):
    return {"id": sid, "days": days, "start": start, "end": end}


SECTIONS = {
    "CS201": [section("A", MW, "08:30", "10:00")],
    "CS330": [section("A", MW, "08:30", "10:00")],
    "CS401": [section("A", MW, "10:00", "11:30")],
    "CS402": [section("A", MW, "11:30", "13:00")],
    "CS350": [section("A", MW, "14:00", "15:30")],
    "CS360": [section("A", MW, "16:00", "17:30")],
    "CS340": [section("A", TT, "08:30", "10:00")],
    "CS420": [section("A", TT, "10:00", "11:30")],
    "CS310": [section("A", TT, "11:30", "13:00")],
    "CS320": [section("B", ["Fri"], "09:00", "12:00"), section("A", TT, "14:00", "15:30")],
    "MATH201": [section("A", TT, "16:00", "17:30")],
}
# The June draft timetable still lists a databases section that was cancelled later.
STALE_EXTRA = {"CS310": section("B", MW, "11:00", "12:30")}
