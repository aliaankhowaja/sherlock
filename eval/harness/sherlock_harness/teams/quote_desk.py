"""Swap demo team: every fault is in the world (an external feed), never in the run context.

parse -> (fx || vat || carrier_a || carrier_b) -> quote. The four tool nodes each read one value from a feed
service (GET STUB_URL/feed/<name>, served by the harness echo stub). A fault changes what the feed answers, so a
failed run and a passing run have the same input, code and run context: restoring a node through the run context
has nothing to change, and only swapping in its output from the passing run (`--operator output`) can test it.

Loaded by path by ``langgraph dev``; must not import from the rest of ``sherlock_harness``.
"""

from __future__ import annotations

import os
from typing import TypedDict

import httpx
from langgraph.graph import END, START, StateGraph

INPUT = {"order": "2 widget"}
PRICES = {"widget": 10.0}
FEED = {"fx": {"usd_per_eur": 1.1}, "vat": {"rate": 0.2}, "carrier_a": {"days": 3}, "carrier_b": {"days": 5}}
FAULTS = {  # name: (node, what changed, harmful alone, the feed's new answer)
    "fx.stale_rate": ("fx", "The rates feed serves an old EUR rate", True, {"fx": {"usd_per_eur": 1.0}}),
    "vat.renamed_field": ("vat", "The tax feed renamed `rate` to `percent`", True, {"vat": {"percent": 20}}),
    "carrier_a.down": ("carrier_a", "Carrier A's API answers 'unavailable' (carrier B covers)", False,
                       {"carrier_a": {"error": "unavailable"}}),
    "carrier_b.down": ("carrier_b", "Carrier B's API answers 'unavailable' (carrier A covers)", False,
                       {"carrier_b": {"error": "unavailable"}}),
}


def feed_for(faults: list[str]) -> dict:
    """What the feed service answers while `faults` are planted."""
    return {**FEED, **{k: v for f in faults for k, v in FAULTS[f][3].items()}}


class State(TypedDict, total=False):
    order: str
    items: list[list]
    fx: float
    vat: float
    eta_a: int | None
    eta_b: int | None
    final_output: str


def _feed(name: str) -> dict:
    with httpx.Client() as client:
        return client.get(f"{os.environ['STUB_URL']}/feed/{name}").json()


def parse(state: State) -> State:
    return {"items": [[name, int(qty)] for qty, name in (p.split() for p in state["order"].split(","))]}


def fx(state: State) -> State:
    return {"fx": _feed("fx").get("usd_per_eur", 1.0)}


def vat(state: State) -> State:
    return {"vat": _feed("vat").get("rate", 0.0)}  # a renamed field reads as "no tax"


def carrier_a(state: State) -> State:
    return {"eta_a": _feed("carrier_a").get("days")}


def carrier_b(state: State) -> State:
    return {"eta_b": _feed("carrier_b").get("days")}


def quote(state: State) -> State:
    net = sum(PRICES[name] * qty for name, qty in state["items"])
    etas = [d for d in (state.get("eta_a"), state.get("eta_b")) if d is not None]
    ships = f"Ships in {min(etas)} days" if etas else "Ships: unknown"
    return {"final_output": f"Total: USD {net * state['fx'] * (1 + state['vat']):.2f}\n{ships}"}


NODES = ["parse", "fx", "vat", "carrier_a", "carrier_b", "quote"]
TOOLS = ["fx", "vat", "carrier_a", "carrier_b"]

builder = StateGraph(State)
builder.add_node("parse", parse, metadata={"kind": "deterministic"})
for _name, _fn in (("fx", fx), ("vat", vat), ("carrier_a", carrier_a), ("carrier_b", carrier_b)):
    builder.add_node(_name, _fn, metadata={"kind": "tool"})
    builder.add_edge("parse", _name)
    builder.add_edge(_name, "quote")
builder.add_node("quote", quote, metadata={"kind": "deterministic"})
builder.add_edge(START, "parse")
builder.add_edge("quote", END)
graph = builder.compile()

CHECK = [{"type": "contains", "value": "Total: USD 26.40"}, {"type": "not-contains", "value": "Ships: unknown"}]
