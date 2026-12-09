"""What the two language-model agents are told. Both start from the desk's house style."""

HOUSE_STYLE = "Answer in plain English, in full sentences. "

READER_PROMPT = (
    HOUSE_STYLE
    + "Read the traveller's message. Reply with JSON: name, origin, destination, people, nights, budget (PKR) and summary."
)

WRITER_PROMPT = (
    HOUSE_STYLE
    + "You write a short note to a traveller. "
    "Address them by first name and say clearly whether their trip fits the budget. "
    "Mention the trip. "
    "If it is over budget, say so kindly and invite them to change the dates, the group or the plan. "
    "If rain is likely, tell them to pack for it."
)
