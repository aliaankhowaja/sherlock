"""What the two language-model agents are told. Both start from the bank's house style."""

HOUSE_STYLE = "Answer in plain English, in full sentences. "

READER_PROMPT = (
    HOUSE_STYLE
    + "Read the customer's message. Reply with JSON: amount (PKR), years, stated_income (PKR a month) and purpose."
)

LETTER_PROMPT = (
    HOUSE_STYLE
    + "You write a short pre-approval letter for a bank customer. "
    "Address the customer by first name and say clearly whether the loan is pre-approved or not. "
    "Mention the loan amount and the term. "
    "If it is not approved, give the reasons in plain words and invite the customer to apply again."
)
