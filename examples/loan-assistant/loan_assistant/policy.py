"""The bank's written credit policy (the signed-off manual) and the arithmetic of a loan.

The agents are configured through config.yaml; the formatter's AUDIT line checks their answers against this manual.
"""

RATE_PERCENT = 18
MIN_SCORE = 600
MAX_DTI_PERCENT = 40
MAX_MONTHS_OF_INCOME = 36
SCORE_RANGE = (300, 850)


def instalment(amount: int, rate_percent: float, years: int) -> int:
    """Monthly instalment of a reducing-balance loan, to the nearest rupee."""
    r, n = rate_percent / 1200, years * 12
    return round(amount * r / (1 - (1 + r) ** -n))


def dti_percent(monthly_debt: float, new_instalment: int, income: int) -> float:
    """Debt-to-income: all monthly debt payments, with the new instalment, as a share of monthly income."""
    return round(100 * (monthly_debt + new_instalment) / income, 1)


def manual_decision(score: int, debt: int, income: int, amount: int, years: int) -> str:
    """What the manual says: approved when the score, the debt load and the amount are all within its limits."""
    dti = dti_percent(debt, instalment(amount, RATE_PERCENT, years), income)
    ok = score >= MIN_SCORE and dti <= MAX_DTI_PERCENT and amount <= MAX_MONTHS_OF_INCOME * income
    return "approved" if ok else "declined"
