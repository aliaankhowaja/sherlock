"""G1 card variants (g1.CARD_VARIANTS): small is the golden card byte for byte, big and full add fields and room."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from test_g3_unit import CHECKS, HISTORY
from test_sources import good_history

from sherlock.g1 import CARD_CHARS, CARD_VARIANTS, node_card


def test_small_card_is_the_golden_card_and_big_card_carries_the_extra_fields():
    small, cut = node_card("extractor", HISTORY, good_history(), CHECKS, **CARD_VARIANTS["small"])
    assert small == (Path(__file__).parent / "golden" / "g1_cards" / "extractor.txt").read_text(encoding="utf-8")
    assert not cut and len(small) <= CARD_CHARS
    big, _ = node_card("extractor", HISTORY, good_history(), CHECKS, **CARD_VARIANTS["big"])
    assert len(big) > len(small)
    assert "GOOD_IN: " in big and "UPSTREAM: router: " in big and "; retriever: " in big
    assert "WRITES_ALL" not in big  # the node ran once: WRITES_ALL would only repeat OUT_FAILED
    lines = [ln.split(":")[0] for ln in big.splitlines()]
    assert lines.index("FLAGS") < lines.index("CHECK") < lines.index("UPSTREAM") < lines.index("IN_FAILED")


def test_big_card_cuts_the_lowest_priority_fields_first():
    long_tail = "y" * 9000
    history = [dict(s, tasks=[dict(t, result={**(t.get("result") or {}), "note": long_tail})
                              for t in s.get("tasks") or []]) for s in HISTORY]
    big, truncated = node_card("extractor", history, good_history(), CHECKS, **CARD_VARIANTS["big"])
    assert truncated and len(big) <= CARD_VARIANTS["big"]["card_chars"]
    assert "WRITES_ALL" not in big  # the node ran once: nothing multi-run to add
    small, small_truncated = node_card("extractor", history, good_history(), CHECKS, **CARD_VARIANTS["small"])
    assert small_truncated and len(small) <= CARD_CHARS and "UPSTREAM" not in small and "WRITES_ALL" not in small
    assert small.splitlines()[1].startswith("FLAGS: ")  # P0 flags are never cut


def test_full_card_cuts_nothing():
    long_tail = "y" * 9000
    history = [dict(s, tasks=[dict(t, result={**(t.get("result") or {}), "note": long_tail})
                              for t in s.get("tasks") or []]) for s in HISTORY]
    full, truncated = node_card("extractor", history, good_history(), CHECKS, **CARD_VARIANTS["full"])
    big, big_truncated = node_card("extractor", history, good_history(), CHECKS, **CARD_VARIANTS["big"])
    assert big_truncated and not truncated  # the budget that cuts big does not exist for full
    assert len(full) > len(big)             # full carries what big had to cut
    assert "chars cut" not in full          # no snippet cap on the DIFF field either
    assert "WRITES_ALL" not in full  # still only for multi-run nodes (variant change, not schema change)
    for line in big.splitlines():  # full contains everything big shows, uncut
        assert line.split(":")[0] in {ln.split(":")[0] for ln in full.splitlines()}
