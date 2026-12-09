"""The desk's printed rate board and rules, and the arithmetic of a trip.

The agents are configured through config.yaml; the plan writer's AUDIT line checks their answers against this board
and against the traveller's own words.
"""

import math
import re

FARES = {"Islamabad>Murree": 500, "Islamabad>Nathia Gali": 800, "Islamabad>Swat": 1200, "Islamabad>Naran": 1500,
         "Islamabad>Hunza": 3000, "Lahore>Murree": 1100, "Lahore>Naran": 2200, "Lahore>Hunza": 3500}  # one way, per person
ROOMS = {"Murree": 6000, "Nathia Gali": 5500, "Swat": 5000, "Naran": 7000, "Hunza": 6500}  # per room per night
ROOM_SLEEPS = 2
RAIN = {"Murree": 70, "Nathia Gali": 65, "Swat": 55, "Naran": 40, "Hunza": 20}
FUEL_SURCHARGE_PERCENT = 5
HOTEL_TAX_PERCENT = 10
FOOD_PER_PERSON_PER_DAY = 1500
ACTIVITY_PER_PERSON_PER_DAY = 1000
GROUP_DISCOUNT_PERCENT = 10
GROUP_DISCOUNT_FROM_PEOPLE = 4
SERVICE_CHARGE_PERCENT = 5
RAIN_WARNING_PERCENT = 60
LONG_TRIP_FROM_NIGHTS = 4


def nights_in(request: str) -> int:
    """What the traveller asked for: "a day trip" is 0 nights, "a 2-day trip" 1 night, "a 3-night trip" 3."""
    if m := re.search(r"(\d+)-night", request):
        return int(m.group(1))
    if m := re.search(r"(\d+)-day", request):
        return int(m.group(1)) - 1
    return 0


def trip_kind(nights: int, long_from: int) -> str:
    return "day" if nights == 0 else "long" if nights >= long_from else "overnight"


def transport_cost(people: int, fare: int, fuel_percent: float) -> int:
    """The bus there and back for everyone, plus the fuel surcharge."""
    return round(2 * fare * people * (1 + fuel_percent / 100))


def hotel_cost(people: int, nights: int, rate: int, tax_percent: float) -> int:
    """One room per two people, per night, plus hotel tax."""
    return round(math.ceil(people / ROOM_SLEEPS) * nights * rate * (1 + tax_percent / 100))


def food_cost(people: int, nights: int, per_day: int) -> int:
    return people * (nights + 1) * per_day


def activity_cost(people: int, nights: int, per_day: int) -> int:
    return people * (nights + 1) * per_day


def trip_total(subtotal: int, people: int, discount_percent: float, discount_from: int, service_percent: float) -> int:
    """The group discount (for a big enough group) comes off the whole trip, then the desk's service charge goes on."""
    off = discount_percent if people >= discount_from else 0
    return round(subtotal * (1 - off / 100) * (1 + service_percent / 100))


def board_total(origin: str, destination: str, people: int, nights: int) -> int:
    """What the printed board says the whole trip costs."""
    parts = [transport_cost(people, FARES[f"{origin}>{destination}"], FUEL_SURCHARGE_PERCENT),
             food_cost(people, nights, FOOD_PER_PERSON_PER_DAY)]
    if nights:
        parts.append(hotel_cost(people, nights, ROOMS[destination], HOTEL_TAX_PERCENT))
    if trip_kind(nights, LONG_TRIP_FROM_NIGHTS) == "long":
        parts.append(activity_cost(people, nights, ACTIVITY_PER_PERSON_PER_DAY))
    return trip_total(sum(parts), people, GROUP_DISCOUNT_PERCENT, GROUP_DISCOUNT_FROM_PEOPLE, SERVICE_CHARGE_PERCENT)


def board_verdict(origin: str, destination: str, people: int, nights: int, budget: int) -> str:
    return "fits" if board_total(origin, destination, people, nights) <= budget else "over"
