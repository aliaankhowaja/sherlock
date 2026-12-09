"""What the two language-model agents are told. Both start from the cafe's house style."""

HOUSE_STYLE = "Answer in plain English, in full sentences. "

READER_PROMPT = (
    HOUSE_STYLE
    + "Read the customer's message. Reply with JSON: name, items (a list of item and qty), delivery (true or false), "
    "card_balance (PKR) and summary."
)

RECEIPT_PROMPT = (
    HOUSE_STYLE
    + "You write a short note to a cafe customer. "
    "Address the customer by first name and say clearly whether their lunch card covers the order. "
    "Mention what they ordered. "
    "If the card does not cover it, say so kindly and invite them to top up or change the order."
)
