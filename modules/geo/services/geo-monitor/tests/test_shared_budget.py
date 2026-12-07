import copy
import json
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

import test_question_rotation as fixtures
from monitor_service.rotation import BrandPlan, Rotation, RotationSettings
from monitor_service.budget_allocation import distribute, paced_budget

ROOT, A, B = fixtures.ROOT, fixtures.A, fixtures.B
sys.path.insert(0, str(ROOT / 'tools'))
from rotation_advisor import validate_priorities


class SharedBudgetTests(unittest.TestCase):
    setUp = fixtures.QuestionRotationTests.setUp
    add = fixtures.QuestionRotationTests.add

    def prepare(self, count=2, mode='balanced', **settings):
        brands = [A, B] + [str(uuid4()) for _ in range(max(0, count - 2))]
        for brand in brands[:count]:
            self.provider.topics.setdefault(brand, [])
            self.add(brand)
            self.service.brand_plan(brand, BrandPlan(enabled=True, daily_limit=1))
        self.service.settings(RotationSettings(enabled=True, allocation_mode=mode, **settings))
        return brands[:count]

    def test_closed_brand_has_no_share_even_if_plan_remains_enabled(self):
        self.prepare()
        self.service.set_monitoring(A, False)
        allocation = self.service.allocation()
        rows = {r['brand_id']: r for r in allocation['clients']}
        self.assertFalse(rows[A]['enabled'])
        self.assertEqual(rows[A]['count'], 0)
        self.assertGreater(rows[B]['count'], 0)
        self.service.admit_shared()
        self.assertTrue(self.service.load()['brands'][A]['enabled'])
        self.assertTrue(all(j['brand_id'] == B for j in self.service.load()['jobs']))

    def test_shared_allocations_admit_atomically_and_ignore_old_manual_counts(self):
        self.prepare()
        result = self.service.allocation()
        self.assertEqual(sorted(r['count'] for r in result['clients']), [15, 15])
        self.assertEqual(self.service.status()['total_jobs'], 0)
        self.service.admit_shared()
        self.service.admit_shared()
        self.assertEqual(self.service.status()['total_jobs'], 30)
        self.assertEqual(self.service.status()['usage']['reserved_day'], 150)
        self.assertFalse(any(m == 'POST' for m, _, _ in self.provider.calls))
        restarted = Rotation(self.upstream, lambda: self.now)
        restarted.admit_shared()
        self.assertEqual(restarted.status()['total_jobs'], 30)

    def test_three_four_five_clients_recalculate_fair_shares(self):
        brands = self.prepare(3)
        for number, expected in [(3, [10, 10, 10]), (4, [7, 7, 8, 8]), (5, [6] * 5)]:
            if number > 3:
                brand = str(uuid4()); brands.append(brand)
                self.provider.topics[brand] = []
                self.add(brand)
                self.service.brand_plan(brand, BrandPlan(enabled=True))
            result = self.service.allocation()
            self.assertEqual(sorted(r['count'] for r in result['clients']), expected)
            self.assertEqual(sum(r['estimated_points'] for r in result['clients']), 150)

    def test_new_customer_does_not_cancel_existing_tasks_or_exceed_today_budget(self):
        self.prepare(); self.service.admit_shared()
        before = copy.deepcopy(self.service.load()['jobs'])
        brand = str(uuid4()); self.provider.topics[brand] = []; self.add(brand)
        self.service.brand_plan(brand, BrandPlan(enabled=True))
        result = self.service.allocation()
        self.assertEqual(sorted(r['reference_count'] for r in result['clients']), [10, 10, 10])
        self.assertEqual(sum(r['count'] for r in result['clients']), 0)
        self.service.admit_shared()
        self.assertEqual(before, self.service.load()['jobs'])

    def test_pause_and_empty_library_release_their_share(self):
        self.prepare(3)
        self.service.brand_plan(B, BrandPlan(enabled=False))
        empty = str(uuid4()); self.provider.topics[empty] = []
        self.service.brand_plan(empty, BrandPlan(enabled=True))
        result = self.service.allocation()
        self.assertEqual(sorted(r['count'] for r in result['clients']), [0, 0, 15, 15])

    def test_small_budget_does_not_starve_later_customers_across_days(self):
        brands = self.prepare(3, daily_budget=5)
        served = {brand: 0 for brand in brands}
        for _ in range(9):
            self.service.admit_shared()
            state = self.service.load()
            today_jobs = [j for j in state['jobs'] if j['day'] == self.now.date().isoformat()]
            self.assertEqual(len(today_jobs), 1)
            served[today_jobs[0]['brand_id']] += 1
            for job in state['jobs']:
                job['status'] = 'released'
                job['release_at'] = self.now.isoformat()
            self.service.save(state)
            self.now += timedelta(days=1)
        self.assertEqual(sorted(served.values()), [3, 3, 3])

    def test_monthly_pacing_and_actual_balance_are_hard_limits(self):
        self.prepare(monthly_budget=550)
        result = self.service.allocation()
        self.assertEqual(result['daily_target'], 10)
        self.assertEqual(sum(r['estimated_points'] for r in result['clients']), 10)
        self.provider.points = 244
        self.assertEqual(sum(r['count'] for r in self.service.allocation()['clients']), 0)
        self.provider.points = 4890
        self.now = self.now.replace(day=31)
        result = self.service.allocation()
        self.assertEqual(result['days_remaining'], 1)
        self.assertLessEqual(sum(r['estimated_points'] for r in result['clients']), 150)

    def test_different_platform_prices_share_points_instead_of_question_counts(self):
        self.prepare(daily_budget=30)
        self.service.brand_plan(B, BrandPlan(enabled=True, platforms=['doubao-app']))
        result = self.service.allocation()
        a, b = ({r['brand_id']: r for r in result['clients']}[brand] for brand in [A, B])
        self.assertGreater(b['count'], a['count'])
        self.assertLessEqual(a['estimated_points'] + b['estimated_points'], 30)
        self.assertLessEqual(abs(a['estimated_points'] - b['estimated_points']), 5)

    def test_slots_pending_and_cooling_are_enforced_globally(self):
        self.prepare(topic_limit=2)
        self.service.admit_shared()
        self.assertEqual(self.service.status()['total_jobs'], 2)
        state = self.service.load()
        for job in state['jobs']:
            job['status'] = 'released'; job['release_at'] = (self.now + timedelta(hours=25)).isoformat()
        self.service.save(state)
        result = self.service.allocation()
        self.assertEqual(result['cooling_slots'], 2)
        self.assertEqual(sum(r['count'] for r in result['clients']), 0)

    def test_manual_run_obeys_its_automatic_share(self):
        self.prepare()
        self.assertEqual(self.service.preview(A, 100)['count'], 15)
        self.assertEqual(self.service.submit(A, 100)['accepted'], 15)
        self.assertEqual(self.service.preview(A, 100)['count'], 0)
        self.assertEqual(self.service.preview(B, 100)['count'], 15)

    def test_ai_is_cached_across_polls_and_restarts_and_invalidated_on_client_changes(self):
        self.prepare(mode='ai')
        with patch('rotation_advisor.advise', return_value={A: {'weight': 1.2, 'reason': '覆盖不足'}, B: {'weight': .8, 'reason': '已覆盖较多'}}) as ai:
            first = self.service.allocation()
            self.assertEqual(first['source'], 'ai')
            by_brand = {r['brand_id']: r['count'] for r in first['clients']}
            self.assertGreater(by_brand[A], by_brand[B])
            self.service.allocation()
            Rotation(self.upstream, lambda: self.now).allocation()
            self.assertEqual(ai.call_count, 1)
            self.assertNotIn('question', json.dumps(ai.call_args.args[0]))
            self.service.brand_plan(B, BrandPlan(enabled=False))
            self.service.allocation()
            self.assertEqual(ai.call_count, 2)
            self.now += timedelta(days=1)
            self.service.allocation()
            self.assertEqual(ai.call_count, 3)

    def test_ai_failure_uses_visible_fair_fallback_without_retry_storm(self):
        self.prepare(mode='ai')
        with patch('rotation_advisor.advise', side_effect=ValueError('secret-provider-key')) as ai:
            for _ in range(2):
                result = self.service.allocation()
                self.assertEqual(result['source'], 'fallback')
                self.assertNotIn('secret', json.dumps(result))
                self.assertEqual(sorted(r['count'] for r in result['clients']), [15, 15])
            self.assertEqual(ai.call_count, 1)

    def test_pending_advice_is_not_reissued_or_used_to_spend(self):
        self.prepare(mode='ai')
        state = self.service.load()
        state['allocation_advice'] = {'fingerprint': self.service._fingerprint(state), 'source': 'pending', 'expires': self.now.timestamp() + 100}
        self.service.save(state)
        with patch('rotation_advisor.advise') as ai:
            self.service.admit_shared()
            self.assertEqual(self.service.status()['total_jobs'], 0)
            ai.assert_not_called()

    def test_configuration_changed_while_ai_runs_is_not_overwritten(self):
        self.prepare(mode='ai')
        def change(clients, **settings):
            self.service.brand_plan(B, BrandPlan(enabled=False))
            return {A: {'weight': 1.2, 'reason': '旧建议'}}
        with patch('rotation_advisor.advise', side_effect=change):
            result = self.service.allocation()
        self.assertEqual(sum(r['count'] for r in result['clients']), 0)
        self.assertTrue(result['blockers'])
        self.assertFalse(self.service.load()['brands'][B]['enabled'])

    def test_overlapping_admission_does_not_overspend(self):
        self.prepare()
        def admit():
            self.service.admit_shared()
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda _: admit(), range(2)))
        self.assertEqual(self.service.status()['usage']['reserved_day'], 150)
        self.assertEqual(self.service.status()['total_jobs'], 30)

    def test_advisor_rejects_foreign_duplicates_nonfinite_and_out_of_range_weights(self):
        good = {'brand_id': A, 'weight': 1.0, 'reason': '依据'}
        self.assertIn(A, validate_priorities(json.dumps({'priorities': [good]}), {A}))
        bad_rows = [[], [good, good], [{**good, 'brand_id': B}], [{**good, 'weight': True}],
                    [{**good, 'weight': 10}], [{**good, 'weight': float('nan')}], [{**good, 'reason': ''}]]
        for rows in bad_rows:
            with self.assertRaises(ValueError):
                validate_priorities(json.dumps({'priorities': rows}), {A})

    def test_fractional_prices_never_round_up_the_spendable_budget(self):
        date = self.now.date()
        rows = [{'brand_id': 'a', 'cost': .8, 'capacity': 100, 'spent_today': 0, 'admitted_today': 0}]
        self.assertEqual(distribute(rows, 2.3999, 100, date)['a'], 2)
        self.assertEqual(distribute(rows, 2.4, 100, date)['a'], 3)
        target, remaining, days = paced_budget(today=date, daily=150, monthly_remaining=4500, balance_available=4500, already_today=150)
        self.assertEqual((target, remaining, days), (150, 0, 31))


if __name__ == '__main__':
    unittest.main()
