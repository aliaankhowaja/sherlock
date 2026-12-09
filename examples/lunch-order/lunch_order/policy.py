"""The cafe's printed menu and rules, and the arithmetic of an order.

The agents are configured through config.yaml; the receipt writer's AUDIT line checks their answers against this board.
"""

MENU = {"zinger burger": 450, "chicken biryani": 600, "shawarma": 350, "fries": 200, "cola": 100, "milkshake": 300,
        "brownie": 250}
DISCOUNT_PERCENT = 10
DISCOUNT_MIN_ORDER = 1500
DELIVERY_FEE = 150
FREE_DELIVERY_OVER = 2000


def discount(food: int, percent: float, min_order: int) -> int:
    """The lunch discount, in rupees: a share of the food, only when the food reaches the minimum."""
    return round(food * percent / 100) if food >= min_order else 0


def delivery(delivered: bool, after_discount: int, fee: int, free_over: int) -> int:
    """The rider's fee: none for a pick-up, and none once the food (after the discount) reaches the free-delivery line."""
    return fee if delivered and after_discount < free_over else 0


def board_verdict(items: list, delivered: bool, balance: int) -> str:
    """What the printed board says: the card covers the order when the total is within the card's balance."""
    food = sum(MENU[i["item"]] * i["qty"] for i in items)
    after = food - discount(food, DISCOUNT_PERCENT, DISCOUNT_MIN_ORDER)
    total = after + delivery(delivered, after, DELIVERY_FEE, FREE_DELIVERY_OVER)
    return "covered" if total <= balance else "not covered"
