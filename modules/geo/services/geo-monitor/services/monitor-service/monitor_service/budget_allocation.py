"""Deterministic, integer-point weighted fair sharing. The model cannot spend."""
from __future__ import annotations

import calendar
from datetime import datetime, timedelta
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


def coverage_forecast(rows, *, now, days, settings, balance_available, remaining, slots, jobs, blocked):
    """Simulate the same shared allocator through month end. An admitted job
    takes a slot today and through the following day's cooling window. Existing
    open slots with no release date stay unavailable throughout the forecast.
    """
    today = now.date()
    available = min(units(balance_available), units(remaining))
    releases = []
    for job in jobs:
        if job['status'] == 'released' and job.get('release_at'):
            try:
                release = datetime.fromisoformat(str(job['release_at']).replace('Z','+00:00'))
                if release.tzinfo is not None and release > now:
                    releases.append(release)
            except (TypeError, ValueError):
                pass  # Keep invalid or undated slots occupied in this forecast.
    simulated = []
    for row in rows:
        row['estimated_completion_date'] = None
        row['estimated_days_to_cover'] = None
        row['forecast_note'] = ''
        row['forecast_gap'] = max(0, row['uncovered_count'] - row['in_flight_count'])
        if not row['library_count'] or not row['enabled'] or row['cost'] is None:
            row['forecast_note'] = row['reason']
        elif not row['uncovered_count']:
            row['estimated_days_to_cover'] = 0
            row['forecast_note'] = '本月已覆盖'
        elif blocked:
            row['forecast_note'] = '待核对上游操作或外部计划'
        elif not settings['enabled']:
            row['forecast_note'] = '自动轮换已关闭'
        elif row['blocked_count']:
            row['forecast_note'] = '存在待核对任务'
        elif row['forecast_gap'] == 0:
            row['forecast_note'] = '待在途回答收齐'
        if row['enabled'] and row['cost'] is not None and row['library_count']:
            simulated.append({**row, 'capacity': min(100, row['library_count'])})
    if blocked or not settings['enabled']:
        return
    for offset in range(days):
        day = today + timedelta(days=offset)
        time = max(now, now.replace(hour=settings['start_hour'],minute=0,second=0,microsecond=0) + timedelta(days=offset))
        if offset:
            slots += sum(release <= time for release in releases)
            releases = [release for release in releases if release > time]
            budget = min(units(settings['daily_budget']), available // (days - offset))
            counts = distribute(simulated, budget / 10000, slots, day)
        else:
            counts = {row['brand_id']:row['count'] for row in rows}
        count = sum(counts.values())
        slots -= count
        releases.extend([time + timedelta(hours=25)] * count)
        for client in simulated:
            n = counts.get(client['brand_id'], 0)
            available = max(0, available - n * units(client['cost']))
            if n:
                client['last_served'] = day.isoformat()
            client['admitted_today'] = client['spent_today'] = 0
        for row in rows:
            if row['forecast_note'] or row['estimated_completion_date']:
                continue
            row['forecast_gap'] = max(0, row['forecast_gap'] - counts.get(row['brand_id'], 0))
            if not row['forecast_gap']:
                row['estimated_completion_date'] = day.isoformat()
                row['estimated_days_to_cover'] = offset + 1
    for row in rows:
        if not row['forecast_note'] and not row['estimated_completion_date']:
            row['forecast_note'] = ('实际可用余额不足' if units(balance_available) < units(row['cost']) else
                                    '月度预算不足' if units(remaining) < units(row['cost']) else
                                    '本月按当前预算和名额预计仍缺%d题' % row['forecast_gap'])
