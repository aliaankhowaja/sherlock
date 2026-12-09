"""What the two language-model agents are told. Both start from the clinic's house style."""

HOUSE_STYLE = "Answer in plain English, in full sentences. "

READER_PROMPT = (
    HOUSE_STYLE
    + "Read the patient's message. Reply with JSON: name, age (years), symptom, days (how long it has lasted), "
    "urgent_words (true if they say urgent, emergency, asap or today), by_day (the latest day they can come, or null), "
    "insurer, plan (both null if none) and summary."
)

LETTER_PROMPT = (
    HOUSE_STYLE
    + "You write a short note to a clinic patient. "
    "Address the patient by first name and say clearly whether the appointment is booked. "
    "Mention what they asked for. "
    "If there is no slot, say so kindly and invite them to call the front desk."
)
