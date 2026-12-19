"""Band outcomes and band relations, in integers only.

The JavaScript filing SDK (filing/js/filing-sdk.js) implements the very same
rules; filing/tests/cases.json is run by both languages to prove it.
"""

OUTCOMES = ("HOLD", "MARK", "MARK+", "SLIP")
RELATIONS = ("below", "above", "overlap", "inside", "contains", "meets")


def _require_int(value, name):
    if isinstance(value, bool) or not isinstance(value, int):
        raise TypeError(f"{name} must be an integer, got {value!r}")


def median(values):
    """Median of integers; for an even count, the LOWER middle value (stays integer)."""
    if not values:
        raise ValueError("median of no values")
    for v in values:
        _require_int(v, "value")
    ordered = sorted(values)
    return ordered[(len(ordered) - 1) // 2]


def plus_line(target, plus_margin_bp):
    """target + target * plus_margin_bp / 10000, by integer division."""
    _require_int(target, "target")
    _require_int(plus_margin_bp, "plus_margin_bp")
    if target < 0 or plus_margin_bp < 0:
        raise ValueError("target and plus_margin_bp must not be negative")
    return target + (target * plus_margin_bp) // 10000


def classify(values, band, floor_value):
    """Outcome of one period, judged on the MEDIAN (never the mean).

    median < floor -> SLIP; floor <= median < target -> HOLD;
    target <= median < plus line -> MARK; median >= plus line -> MARK+.
    Returns {"median", "plus_line", "outcome"}.
    """
    _require_int(floor_value, "floor_value")
    m = median(values)
    target = band["target"]
    plus = plus_line(target, band["plus_margin_bp"])
    if m < floor_value:
        outcome = "SLIP"
    elif m >= plus:
        outcome = "MARK+"
    elif m >= target:
        outcome = "MARK"
    else:
        outcome = "HOLD"
    return {"median": m, "plus_line": plus, "outcome": outcome}


def relate(a, b):
    """Relation word for two bands a = [floor, ceiling], b = [floor, ceiling]."""
    for pair in (a, b):
        if len(pair) != 2:
            raise ValueError("a band is [floor, ceiling]")
        _require_int(pair[0], "floor")
        _require_int(pair[1], "ceiling")
        if pair[0] > pair[1]:
            raise ValueError("floor must not be above ceiling")
    af, ac = a
    bf, bc = b
    if ac == bf or bc == af:
        return "meets"
    if ac < bf:
        return "below"
    if af > bc:
        return "above"
    if bf <= af and ac <= bc:
        return "inside"
    if af <= bf and bc <= ac:
        return "contains"
    return "overlap"
