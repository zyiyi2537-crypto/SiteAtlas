"""Deterministic, integer-point weighted fair sharing. The model cannot spend."""
from __future__ import annotations

import calendar
from decimal import Decimal, ROUND_FLOOR


def units(value):
    return int((Decimal(str(value)) * 10000).to_integral_value(rounding=ROUND_FLOOR))


def paced_budget(*, today, daily, monthly_remaining, balance_available, already_today):
    days = calendar.monthrange(today.year, today.month)[1] - today.day + 1
    # Include today's reservations before pacing, then subtract them exactly once.
    total = min(units(daily), (min(units(monthly_remaining), units(balance_available)) + units(already_today)) // days)
    return max(0, total) / 10000, max(0, total - units(already_today)) / 10000, days


def distribute(rows, budget, slots, day):
    """Allocate points fairly, honoring today's commitments and rotating ties.

    Every customer gets a first turn before weighted top-ups. Older last-service
    dates win ties, so a one-question daily budget does not starve later brands.
    Caller owns validation, eligibility, and atomic reservations.
    """
    counts = {r['brand_id']: 0 for r in rows}
    remaining = units(max(0, budget))
    ordered = sorted(rows, key=lambda r: r['brand_id'])
    offset = day.toordinal() % max(1, len(ordered))
    ordered = ordered[offset:] + ordered[:offset]
    order = {r['brand_id']: i for i, r in enumerate(ordered)}
    for _ in range(max(0, slots)):
        eligible = [r for r in rows if counts[r['brand_id']] < r['capacity'] and units(r['cost']) <= remaining]
        if not eligible:
            break
        def rank(row):
            count = counts[row['brand_id']]
            spent = units(row['spent_today']) + count * units(row['cost'])
            return (0 if not row['admitted_today'] and not count else 1,
                    spent / row.get('weight', 1), row.get('last_served') or '', order[row['brand_id']])
        chosen = min(eligible, key=rank)
        counts[chosen['brand_id']] += 1
        remaining -= units(chosen['cost'])
    return counts
