"""The store's refund policy, written down once. The agents follow it; the formatter's AUDIT line checks the result against it."""

RETURN_WINDOW_DAYS = 30
RESTOCKING_FEE_PERCENT = 10  # kept from the refund when the customer simply changed their mind
FRAUD_REVIEW_SCORE = 70  # a fraud score at or above this goes to a person before any money is released
NON_RETURNABLE = ("beauty", "grocery", "gift_card")
STORE_FAULT = ("damaged", "defective", "wrong_item", "missing_parts")  # the store pays shipping back on these
MAX_PRICE_PKR = 250_000  # no order in this store costs more; a bigger number means the amount is in the wrong unit


def allowed(order: dict) -> bool:
    """Is this order still returnable under the written policy?"""
    return order["days_since_purchase"] <= RETURN_WINDOW_DAYS and order["category"] not in NON_RETURNABLE


def refund_pkr(order: dict, reason: str) -> int:
    """What a returnable order pays back: the price, minus the fee for a change of mind, plus shipping if the store is at fault."""
    if reason in STORE_FAULT:
        return order["price"] + order["shipping_fee"]
    return order["price"] - order["price"] * RESTOCKING_FEE_PERCENT // 100
