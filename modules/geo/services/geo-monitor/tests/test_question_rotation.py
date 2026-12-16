import copy
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "monitor-service"))
from monitor_service.unicorn import Upstream
from monitor_service import unicorn
from monitor_service.rotation import Rotation, BrandPlan, LibraryQuestion, RotationSettings

A, B = str(uuid4()), str(uuid4())


class Provider:
    def __init__(self):
        self.topics = {A: [], B: []}
        self.calls = []
        self.create_timeout = False
        self.delete_timeout = False
        self.partial = False
        self.disable_failure = False
        self.rank_partial = False
        self.rank_failure = False
        self.sentiment_failure = False
        self.sentiment_partial = False
        self.sentiment_empty = False
        self.video_url = None
        self.points = 4890

    def request(self, method, path, params=None, body=None):
        self.calls.append((method, path, copy.deepcopy(body)))
        if path == "/platforms":
            return {"platforms": [{"platform": p, "points": v} for p, v in [("deepseek", 1.8), ("doubao", .8), ("wenxin", .8), ("yuanbao", .8), ("qianwen-app", .8)]]}
        if path == "/account/balance":
            return {"balance_points": self.points}
        if path == "/brands":
            return [{"id": brand} for brand in self.topics]
        if path.startswith("/brands/"):
            brand = path.split("/")[2]
            if path.endswith("/topics"):
                if method == "GET":
                    return copy.deepcopy(self.topics[brand])
                rows = []
                for item in body["topics"]:
                    row = {"id": str(uuid4()), **item, "monitoring_enabled": True}
                    rows.append(row)
                    self.topics[brand].append(row)
                if self.create_timeout:
                    self.create_timeout = False
                    raise HTTPException(502, "timeout, result unknown")
                return {"topics": rows}
            if path.endswith("/crawl-replays"):
                return {"topics": [{"topic_id": r["id"], "search_prompt": r["search_prompt"], "status": "completed", "snapshots": [{"snapshot_id": r["id"] + p, "platform": p, "raw_response": "平台原始回答", "video_url": self.video_url, "citations": [{"source_url": "https://example.com/article"}], "mentioned_brands": [{"is_our_brand": True, "entity_name": "测试品牌", "rank_position": 2}]} for p in (r["monitoring_platforms"][:1] if self.partial else r["monitoring_platforms"])]} for r in self.topics[brand]]}
            if path.endswith('/sentiment-mentions'):
                if self.sentiment_failure:
                    raise HTTPException(502, '口碑服务暂不可用')
                rows = [{'topic_id':r['id'],'topic_keyword':r['keyword'],'snapshot_date':params['to'],
                         'platform':p,'sentiment':'positive','entity_name':'测试品牌','context_snippet':'真实已标注的片段'}
                        for r in self.topics[brand] if not params.get('topic_id') or params['topic_id']==r['id']
                        for p in (r['monitoring_platforms'][:1] if self.sentiment_partial else r['monitoring_platforms'])]
                return {'items':[] if self.sentiment_empty else rows,'total':0 if self.sentiment_empty else len(rows)}
            if path.endswith('/rank-positions'):
                if self.rank_failure:
                    raise HTTPException(502, '排名统计读取失败')
                return [{'topic_id':r['id'],'date':params['to'],'platform':p,'brand_mentioned':True,'brand_rank':2,'rank_score':80}
                        for r in self.topics[brand] for p in (r['monitoring_platforms'][:1] if self.rank_partial else r['monitoring_platforms'])]
        if path.startswith("/topics/"):
            identifier = path.split("/")[2]
            if method == "PUT":
                if self.disable_failure:
                    raise HTTPException(502, "could not disable")
                for rows in self.topics.values():
                    for row in rows:
                        if row["id"] == identifier:
                            row["monitoring_enabled"] = False
                return {"monitoring_enabled": False}
            if method == "DELETE":
                for brand in self.topics:
                    self.topics[brand] = [r for r in self.topics[brand] if r["id"] != identifier]
                if self.delete_timeout:
                    self.delete_timeout = False
                    raise HTTPException(502, "unknown deletion result")
                return {"deleted": True}
        raise AssertionError((method, path))


class QuestionRotationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.upstream = Upstream(Path(self.tmp.name))
        self.provider = Provider()
        self.patch = patch.object(self.upstream, "request", self.provider.request)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.now = datetime(2026, 12, 1, 1, tzinfo=timezone.utc)
        self.service = Rotation(self.upstream, lambda: self.now)

    def add(self, brand=A, count=200):
        return self.service.import_questions(brand, [LibraryQuestion(question=f"完整的原始问题{index}？") for index in range(count)])

    def test_400_questions_stay_local_and_import_is_idempotent(self):
        self.assertEqual(self.add(A)["added"], 200)
        self.assertEqual(self.add(B)["added"], 200)
        self.assertEqual(self.add(A)["added"], 0)
        self.assertEqual(len(self.service.status()["questions"]), 400)
        self.assertEqual(self.provider.calls, [])
        restarted = Rotation(self.upstream, lambda: self.now)
        self.assertEqual(len(restarted.status(B)["questions"]), 200)

    def test_daily_ledger_is_complete_brand_scoped_and_read_only(self):
        self.add(A, 1)
        state = self.service.load()
        question = state['questions'][0]
        question['group'] = '今日轮询分组'
        job = {'id': 'job', 'brand_id': A, 'question_id': question['id'], 'question': question['question'],
               'day': '2026-12-01', 'created_at': self.now.isoformat(), 'status': 'released', 'cost': 5,
               'platforms': ['doubao-app'], 'upstream_id': 'removed-topic', 'completed_at': self.now.isoformat()}
        state['jobs'] = [{**job, 'id': str(index), 'created_at': (self.now + timedelta(seconds=index)).isoformat()}
                         for index in range(205)]
        state['jobs'] += [{**job, 'id': 'other-brand', 'brand_id': B},
                          {**job, 'id': 'yesterday', 'day': '2026-11-30'},
                          {**job, 'id': 'tomorrow', 'day': '2026-12-02'}]
        self.service.save(state)
        before = copy.deepcopy(self.service.load())
        result = self.service.status(A)
        self.assertEqual(len(result['jobs']), 200)
        self.assertEqual(result['daily']['day'], '2026-12-01')
        self.assertEqual(len(result['daily']['jobs']), 205)
        self.assertTrue(all(j['group'] == '今日轮询分组' for j in result['daily']['jobs']))
        self.assertEqual(len(self.service.status(B)['daily']['jobs']), 1)
        result['daily']['jobs'][0]['platforms'].append('wenxin-web')
        self.assertEqual(before, self.service.load())

    def test_deleting_brand_preserves_consumed_point_ledger(self):
        self.add(A,1)
        state=self.service.load()
        question=state['questions'][0]
        state['jobs']=[{'id':'spent-job','brand_id':A,'question_id':question['id'],'question':question['question'],
                        'day':'2026-12-01','created_at':self.now.isoformat(),'status':'released','cost':7.5,
                        'platforms':['doubao-app'],'completed_at':self.now.isoformat()}]
        self.service.save(state)
        before=self.service.usage(self.service.load())
        self.service.forget_brand(A)
        after=self.service.usage(self.service.load())
        self.assertEqual(after['reserved_month'],before['reserved_month'])
        self.assertEqual(after['reserved_day'],before['reserved_day'])
        self.assertEqual(self.service.load()['usage_ledger'],[{'job_id':'spent-job','day':'2026-12-01','cost':7.5}])
        self.service.forget_brand(A)
        self.assertEqual(len(self.service.load()['usage_ledger']),1)

    def test_rotation_video_is_archived_locally_before_upstream_topic_deletion(self):
        from monitor_service.data_mirror import DataMirror
        self.add(A,1);self.service.submit(A,1)
        self.provider.video_url='https://signed.video.test/file.mp4'
        mirror=DataMirror(self.upstream);self.upstream.mirror=mirror
        def archive(_brand,_day,snapshot):
            snapshot['video_archive_status']='saved';snapshot['video_archive_extension']='.mp4'
        with patch.object(mirror,'_archive_video',side_effect=archive) as archive_video:
            self.service.tick();self.service.tick()
        job=self.service.load()['jobs'][0]
        saved=self.upstream.get(self.upstream.owner,A,'rotation-evidence:'+job['id'])[0]
        self.assertEqual(job['status'],'released')
        self.assertGreater(archive_video.call_count,0)
        for snapshot in saved['topic']['snapshots']:
            self.assertEqual(snapshot['video_archive_status'],'saved')
            self.assertNotIn('video_url',snapshot)
        self.assertFalse(self.provider.topics[A])

    def test_daily_ledger_rolls_over_at_beijing_midnight(self):
        self.add(A, 1)
        state = self.service.load()
        state['jobs'] = [{'id': 'pending', 'brand_id': A, 'question_id': state['questions'][0]['id'],
                          'question': '原始问题', 'day': '2026-12-01', 'created_at': self.now.isoformat(),
                          'status': 'reserved', 'cost': 5, 'platforms': ['doubao-app']}]
        self.service.save(state)
        self.now = datetime(2026, 12, 1, 15, 59, tzinfo=timezone.utc)
        self.assertEqual(len(self.service.status(A)['daily']['jobs']), 1)
        self.now += timedelta(minutes=1)
        result = self.service.status(A)
        self.assertEqual(result['daily'], {'day': '2026-12-02', 'jobs': []})
        self.assertEqual(len(result['jobs']), 1)

    def test_preview_is_read_only_and_reservations_share_daily_monthly_and_slot_limits(self):
        self.add(A); self.add(B)
        state = copy.deepcopy(self.service.load())
        preview = self.service.preview(A, 15)
        self.assertEqual((preview["count"], preview["estimated_points"]), (15, 75))
        self.assertEqual(state, self.service.load())
        self.service.submit(A, 15)
        self.service.submit(B, 15)
        self.assertEqual(self.service.status()["usage"]["reserved_day"], 150)
        self.assertEqual(self.service.preview(A, 15)["count"], 0)
        self.assertEqual(self.service.preview(B, 15)["available_slots"], 170)
        self.assertFalse(any(method == "POST" for method, _, _ in self.provider.calls))

    def test_archive_then_disable_then_delete_and_25_hour_cooling(self):
        self.add(count=3)
        self.service.submit(A, 2)
        self.service.tick()
        jobs = self.service.load()["jobs"]
        self.assertEqual({j["status"] for j in jobs}, {"collecting"})
        for job in jobs:
            posted = next(body["topics"][0] for method, path, body in self.provider.calls if method == "POST" and body["topics"][0]["keyword"] == job["keyword"])
            self.assertEqual(posted["search_prompt"], job["question"])
            self.assertEqual(posted["screenshot_platforms"], [])
        self.service.tick()
        self.assertTrue(all(j["status"] == "released" for j in self.service.load()["jobs"]))
        report = self.service.report(A)
        self.assertEqual(len(report["observations"]), 2)
        self.assertEqual(len(report["observations"][0]["evidence"]["topic"]["snapshots"]), 5)
        self.assertEqual(self.service.preview(A, 1)["cooling_slots"], 2)
        self.assertEqual(self.service.preview(A, 1)["available_slots"], 198)
        self.now += timedelta(hours=26)
        self.assertEqual(self.service.preview(A, 1)["cooling_slots"], 0)
        self.assertEqual(self.service.preview(A, 1)["questions"][0]["observations"] if "observations" in self.service.preview(A, 1)["questions"][0] else 0, 0)
        writes = [m for m, p, b in self.provider.calls if p.startswith("/topics/")]
        self.assertEqual(writes, ["PUT", "DELETE", "PUT", "DELETE"])

    def test_video_archive_retries_before_release_then_marks_missing_media(self):
        from monitor_service.data_mirror import DataMirror
        self.add(A,1);self.service.submit(A,1);self.provider.video_url='https://signed.video.test/file.mp4'
        mirror=DataMirror(self.upstream);self.upstream.mirror=mirror
        attempts=[]
        def archive(_brand,_day,snapshot):
            attempts.append(snapshot['snapshot_id'])
            snapshot['video_archive_status']='saved' if self.now>=self.now.replace(minute=15) else 'unavailable'
            snapshot['video_archive_checked_at']=self.now.isoformat()
        with patch.object(mirror,'_archive_video',side_effect=archive):
            self.service.tick();self.service.tick()
            job=self.service.load()['jobs'][0]
            self.assertEqual(job['status'],'stopping')
            self.assertEqual(job['video_archive_status'],'retrying')
            self.assertTrue(job.get('completed_at'))
            self.assertFalse(any(method=='DELETE' for method,_,_ in self.provider.calls))
            self.assertTrue(self.upstream.get(self.upstream.owner,A,'rotation-evidence:'+job['id'])[0]['topic']['snapshots'])
            self.now+=timedelta(minutes=15)
            self.service.tick()
        job=self.service.load()['jobs'][0]
        self.assertEqual(job['status'],'released')
        self.assertEqual(job['video_archive_status'],'complete')
        self.assertEqual(sum(method=='DELETE' for method,_,_ in self.provider.calls),1)
        self.assertGreaterEqual(len(attempts),10)

    def test_ambiguous_create_is_reconciled_after_restart_and_not_repeated(self):
        self.add(count=3)
        self.provider.create_timeout = True
        self.service.submit(A, 1)
        self.service.tick()
        self.assertEqual(self.service.load()["jobs"][0]["status"], "uncertain")
        self.assertEqual(self.service.preview(A, 1)["count"], 0)
        restarted = Rotation(self.upstream, lambda: self.now)
        restarted.tick()
        self.assertEqual(restarted.load()["jobs"][0]["status"], "uncertain")
        self.now += timedelta(minutes=1)
        restarted.tick()
        self.assertEqual(restarted.load()["jobs"][0]["status"], "collecting")
        restarted.tick()
        self.assertEqual(restarted.load()["jobs"][0]["status"], "released")
        self.assertEqual(sum(method == "POST" for method, _, _ in self.provider.calls), 1)

    def test_sentiment_is_committed_before_deletion_and_survives_empty_sync_and_restart(self):
        from monitor_service.data_mirror import DataMirror
        self.add(count=1); self.service.submit(A,1); self.service.tick(); self.service.tick()
        job=self.service.load()['jobs'][0]
        self.assertEqual(job['status'],'released')
        self.assertEqual(job['sentiment_archive_status'],'complete')
        frozen=self.upstream.get(self.upstream.owner,A,'rotation-sentiment:'+job['id'])[0]
        self.assertEqual(len(frozen['records']),5)
        self.assertEqual(frozen['question'],job['question'])
        reads=[i for i,(method,path,_) in enumerate(self.provider.calls) if path.endswith('/sentiment-mentions')]
        deletes=[i for i,(method,path,_) in enumerate(self.provider.calls) if method=='DELETE']
        self.assertLess(reads[-1],deletes[0])
        restarted=Upstream(Path(self.tmp.name)); mirror=DataMirror(restarted)
        with patch.object(restarted,'request',side_effect=AssertionError('Local analytics only')):
            records=mirror.mentions(restarted.owner,A,job['day'],job['day'],set(),job['question_id'])
            self.assertEqual(len(records),5)
            self.assertEqual({r['topic_keyword'] for r in records},{job['question']})
            self.assertEqual({r['topic_id'] for r in records},{job['question_id']})
            self.assertEqual(mirror.sentiment(restarted.owner,A,job['day'],job['day'],set(),'')['total']['total'],5)

    def test_sentiment_failure_and_partial_pages_prevent_deletion_without_rebilling(self):
        self.add(count=1); self.service.submit(A,1); self.service.tick()
        self.provider.sentiment_failure=True
        self.service.tick()
        self.assertEqual(self.service.load()['jobs'][0]['status'],'stopping')
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.assertFalse(any(m=='DELETE' for m,_,_ in self.provider.calls))
        self.provider.sentiment_failure=False
        self.now += timedelta(minutes=1)
        original=self.provider.request
        def incomplete(method,path,**kwargs):
            if path.endswith('/sentiment-mentions'):return {'items':[],'total':1}
            return original(method,path,**kwargs)
        with patch.object(self.upstream,'request',side_effect=incomplete):self.service.tick()
        self.assertFalse(any(m=='DELETE' for m,_,_ in self.provider.calls))
        self.now += timedelta(minutes=2)
        self.service.tick()
        self.assertEqual(self.service.load()['jobs'][0]['status'],'released')
        self.assertEqual(sum(m=='POST' for m,_,_ in self.provider.calls),1)

    def test_delayed_sentiment_is_saved_before_release(self):
        self.add(count=1); self.service.submit(A,1); self.service.tick()
        self.provider.sentiment_partial=True; self.service.tick()
        job=self.service.load()['jobs'][0]
        self.assertEqual(job['sentiment_archive_status'],'waiting')
        self.assertEqual(len(job['sentiment_missing_platforms']),4)
        self.assertEqual(len(self.upstream.get(self.upstream.owner,A,'mirror:mentions')[0]),1)
        self.now+=timedelta(hours=1)
        self.provider.sentiment_partial=False; self.service.tick()
        job=self.service.load()['jobs'][0]
        self.assertEqual(job['status'],'released')
        self.assertEqual(job['sentiment_archive_status'],'complete')
        self.assertEqual(len(self.upstream.get(self.upstream.owner,A,'mirror:mentions')[0]),5)

    def test_missing_labels_are_explicit_after_grace_and_never_classified_from_mentions(self):
        self.add(count=1); self.service.submit(A,1); self.service.tick()
        self.provider.sentiment_empty=True; self.service.tick()
        job=self.service.load()['jobs'][0]
        self.assertEqual(job['sentiment_archive_status'],'waiting')
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.now+=timedelta(hours=24,minutes=1)
        self.service.tick(); job=self.service.load()['jobs'][0]
        self.assertEqual(job['status'],'released')
        self.assertEqual(job['sentiment_archive_status'],'unavailable')
        self.assertEqual(len(job['sentiment_missing_platforms']),5)
        self.assertEqual(self.upstream.get(self.upstream.owner,A,'mirror:mentions')[0],[])
        self.assertEqual(sum(m=='POST' for m,_,_ in self.provider.calls),1)

    def test_rank_statistics_are_archived_before_deletion_and_survive_restart(self):
        self.add(count=1); self.service.submit(A, 1); self.service.tick()
        self.provider.rank_partial = True
        self.service.tick()
        job = self.service.load()['jobs'][0]
        self.assertEqual(job['status'], 'stopping')
        self.assertIn('排名统计尚未收齐', job['error'])
        self.assertTrue(job.get('completed_at'))
        self.assertFalse(any(method=='DELETE' for method, _, _ in self.provider.calls))
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.provider.rank_partial = False
        self.now += timedelta(minutes=15)
        restarted = Rotation(self.upstream, lambda: self.now)
        restarted.tick()
        job = restarted.load()['jobs'][0]
        self.assertEqual(job['status'], 'released')
        frozen = self.upstream.get(self.upstream.owner,A,'rotation-ranks:'+job['id'])[0]
        self.assertEqual(len(frozen),5)
        self.assertEqual({r['rank_score'] for r in frozen},{80})
        self.assertEqual(sum(method=='POST' for method, _, _ in self.provider.calls),1)

    def test_rank_failure_stops_monitoring_but_does_not_delete_the_topic(self):
        self.add(count=1); self.service.submit(A,1); self.service.tick()
        self.provider.rank_failure = True
        self.service.tick()
        self.assertEqual(self.service.load()['jobs'][0]['status'],'stopping')
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.assertFalse(any(method=='DELETE' for method, _, _ in self.provider.calls))

    def test_incomplete_results_do_not_release_question_or_count_as_complete(self):
        self.add(count=2)
        self.provider.partial = True
        self.service.submit(A, 1)
        self.service.tick(); self.service.tick()
        self.assertEqual(self.service.load()["jobs"][0]["status"], "collecting")
        self.now += timedelta(hours=15)
        self.service.tick()
        self.assertEqual(self.service.load()["jobs"][0]["status"], "paused")
        self.assertFalse(any(method == "DELETE" for method, _, _ in self.provider.calls))
        self.assertEqual(sum(q["observations"] for q in self.service.status(A)["questions"]), 0)
        self.assertEqual(len(self.service.report(A)["observations"]), 1)

    def test_failed_disable_preserves_archived_evidence_and_does_not_delete(self):
        self.add(count=1); self.service.submit(A, 1); self.service.tick()
        self.provider.disable_failure = True
        self.service.tick()
        self.assertEqual(self.service.load()["jobs"][0]["status"], "stopping")
        self.assertFalse(any(method == "DELETE" for method, _, _ in self.provider.calls))
        self.assertEqual(len(self.service.report(A)["observations"]), 1)
        self.provider.disable_failure = False
        self.provider.partial = True
        self.now += timedelta(minutes=1)
        self.service.tick()
        evidence = self.service.report(A)["observations"][0]["evidence"]
        self.assertEqual(len(evidence["topic"]["snapshots"]), 5)
        self.assertEqual(self.service.load()["jobs"][0]["status"], "released")

    def test_ambiguous_delete_holds_slot_and_does_not_repeat_mutation(self):
        self.add(count=1); self.service.submit(A, 1); self.service.tick()
        self.provider.delete_timeout = True
        self.service.tick()
        self.assertEqual(self.service.load()["jobs"][0]["status"], "delete_uncertain")
        self.service.tick()
        self.assertEqual(self.service.load()["jobs"][0]["status"], "delete_uncertain")
        self.now += timedelta(minutes=1)
        self.service.tick()
        self.assertEqual(self.service.load()["jobs"][0]["status"], "released")
        self.assertEqual(sum(method == "DELETE" for method, _, _ in self.provider.calls), 1)

    def test_low_balance_unmanaged_tasks_and_unknown_prices_block_submission(self):
        self.add(count=2)
        self.provider.points = 244
        self.assertEqual(self.service.preview(A, 2)["count"], 0)
        self.provider.points = 4890
        self.provider.topics[B] = [{"id": str(uuid4()), "monitoring_enabled": True}]
        self.assertIn("每日监测", self.service.preview(A, 2)["blockers"][0])
        self.provider.topics[B] = []
        self.service.brand_plan(A, BrandPlan(platforms=["doubao-web"]))
        with self.assertRaises(HTTPException): self.service.submit(A, 1)

    def test_capacity_includes_cooling_and_pending_creates(self):
        self.add(A); self.add(B)
        self.service.settings(RotationSettings(topic_limit=2))
        self.service.submit(A, 2)
        self.assertEqual(self.service.preview(B, 1)["available_slots"], 0)
        self.service.tick(); self.service.tick()
        self.assertEqual(self.service.preview(B, 1)["available_slots"], 0)
        self.now += timedelta(hours=26)
        self.assertEqual(self.service.preview(B, 1)["count"], 1)

    def test_least_recent_first_and_no_same_day_repeat(self):
        self.add(count=3)
        first = self.service.preview(A, 2)["questions"]
        self.service.submit(A, 2); self.service.tick(); self.service.tick()
        remaining = self.service.preview(A, 3)["questions"]
        self.assertEqual(len(remaining), 1)
        self.assertNotIn(remaining[0]["id"], {q["id"] for q in first})
        self.now += timedelta(days=2)
        self.assertEqual(self.service.preview(A, 2)["questions"][0]["id"], remaining[0]["id"])

    def test_settings_dont_reset_ledger_and_process_lock_prevents_overlap(self):
        self.add(count=1); self.service.submit(A, 1)
        self.service.settings(RotationSettings(monthly_budget=1000))
        self.assertEqual(self.service.status()["usage"]["reserved_month"], 5)
        other = Rotation(self.upstream, lambda: self.now)
        with self.service.transaction():
            with self.assertRaises(HTTPException): other.preview(A, 1)

    def test_pending_jobs_are_not_starved_by_incomplete_earlier_jobs(self):
        self.add(count=10)
        self.provider.partial = True
        self.service.submit(A, 10)
        for _ in range(6):
            self.service.tick()
            self.now += timedelta(minutes=1)
        self.assertEqual(sum(m == "POST" for m, _, _ in self.provider.calls), 10)
        self.assertTrue(all(j["status"] == "collecting" for j in self.service.load()["jobs"]))

    def test_automatic_admission_takes_turns_between_brands(self):
        self.add(A, 3); self.add(B, 3)
        self.service.brand_plan(A, BrandPlan(enabled=True, daily_limit=2))
        self.service.brand_plan(B, BrandPlan(enabled=True, daily_limit=2))
        self.service.settings(RotationSettings(enabled=True))
        self.service.tick(); self.service.tick()
        jobs = self.service.load()["jobs"]
        self.assertEqual(sum(j["brand_id"] == A for j in jobs), 2)
        self.assertEqual(sum(j["brand_id"] == B for j in jobs), 2)

    def test_managed_upstream_topics_cannot_be_edited_by_daily_plan_controls(self):
        self.add(count=1); self.service.submit(A, 1); self.service.tick()
        identifier = self.service.load()["jobs"][0]["upstream_id"]
        with self.assertRaises(HTTPException): self.service.require_unmanaged(identifier)
        self.service.tick()
        self.service.require_unmanaged(identifier)

    def test_late_stop_is_attempted_even_when_evidence_endpoint_is_down(self):
        self.add(count=1); self.service.submit(A, 1); self.service.tick()
        self.now += timedelta(hours=15)
        original = self.provider.request
        def unavailable(method, path, **kwargs):
            if path.endswith('/crawl-replays'):
                raise HTTPException(502, 'replay unavailable')
            return original(method, path, **kwargs)
        with patch.object(self.upstream, 'request', side_effect=unavailable):
            self.service.tick()
        self.assertTrue(self.service.load()['jobs'][0].get('stopped_at'))
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.assertFalse(any(m == 'DELETE' for m, _, _ in self.provider.calls))

    def test_api_persists_local_import_and_rejects_foreign_brands_without_upstream_creation(self):
        with patch.object(unicorn, 'Upstream', return_value=self.upstream):
            router = unicorn.build_router(Path(self.tmp.name), lambda request: {'tenant_id': 'tracker-local'})
        app = FastAPI(); app.include_router(router)
        with patch.object(self.upstream, 'require_brand', side_effect=lambda tenant, brand: None if brand in {A, B} else (_ for _ in ()).throw(HTTPException(404, 'brand not owned'))):
            client = TestClient(app)
            url = f'/api/upstream/brands/{A}/rotation'
            response = client.post(url + '/questions', json={'questions': [{'question': '完整问题，保持原样？'}]})
            self.assertEqual(response.status_code, 201)
            self.assertEqual(client.get(url).json()['data']['questions'][0]['question'], '完整问题，保持原样？')
            self.assertEqual(client.post(url + '/preview', json={'limit': 2}).json()['data']['estimated_points'], 5)
            self.assertEqual(client.get(f'/api/upstream/brands/{uuid4()}/rotation').status_code, 404)
            self.assertEqual(client.post(url + '/questions', json={'questions': [{'question': 'x' * 51}]}).status_code, 422)
            self.assertFalse(any(m == 'POST' for m, _, _ in self.provider.calls))

    def test_brand_stop_blocks_new_work_cancels_unsent_and_preserves_other_customer(self):
        self.add(A, 4); self.add(B, 4)
        self.service.submit(A, 2); self.service.submit(B, 1)
        self.service.tick()
        self.service.submit(A, 1)
        daily_a = {'id': str(uuid4()), 'keyword': '每日计划A', 'search_prompt': '每日计划A完整问题', 'monitoring_enabled': True, 'monitoring_platforms': ['doubao-app']}
        daily_b = {'id': str(uuid4()), 'keyword': '每日计划B', 'search_prompt': '每日计划B完整问题', 'monitoring_enabled': True, 'monitoring_platforms': ['doubao-app']}
        self.provider.topics[A].append(daily_a); self.provider.topics[B].append(daily_b)
        original_questions = copy.deepcopy(self.service.load()['questions'])
        self.upstream.put(self.upstream.owner, A, 'sources', [{'url': 'https://example.com/owned'}])
        self.upstream.put(self.upstream.owner, A, 'report:old', {'title': '历史报告'})
        self.provider.partial = True
        self.assertEqual(self.service.set_monitoring(A, False)['status'], 'stopping')
        self.assertFalse(any(r['monitoring_enabled'] for r in self.provider.topics[A]))
        self.assertTrue(all(r['monitoring_enabled'] for r in self.provider.topics[B]))
        for call in (lambda: self.service.submit(A, 1), lambda: self.service.preview(A, 1)):
            with self.assertRaises(HTTPException) as raised: call()
            self.assertEqual(raised.exception.status_code, 409)
        self.service.tick()
        self.assertEqual(self.service.monitoring_status(A)['status'], 'stopped')
        self.assertEqual(self.service.load()['questions'], original_questions)
        self.assertEqual(self.upstream.get(self.upstream.owner, A, 'report:old')[0]['title'], '历史报告')
        self.assertEqual(len(self.upstream.get(self.upstream.owner, A, 'sources')[0]), 1)
        self.assertTrue(any(j['brand_id'] == A and j['status'] == 'cancelled' for j in self.service.load()['jobs']))
        self.assertEqual(len(self.service.report(A)['observations']), 2)
        self.assertFalse(any(m == 'DELETE' for m, _, _ in self.provider.calls))
        restarted = Rotation(self.upstream, lambda: self.now)
        self.assertFalse(restarted.monitoring_status(A)['enabled'])
        self.assertEqual(restarted.status(A)['monitoring']['status'], 'stopped')

    def test_brand_stop_failure_is_visible_durable_and_reconciled_before_resume(self):
        self.add(A, 2); self.service.submit(A, 1); self.service.tick()
        self.provider.disable_failure = True
        result = self.service.set_monitoring(A, False)
        self.assertEqual(result['status'], 'error')
        self.assertTrue(result['errors'])
        with self.assertRaises(HTTPException): self.service.set_monitoring(A, True)
        with self.assertRaises(HTTPException): self.service.submit(A, 1)
        self.provider.disable_failure = False
        self.service.set_monitoring(A, False)
        self.service.sync_monitoring()
        self.assertEqual(self.service.monitoring_status(A)['status'], 'stopped')
        self.assertEqual(self.service.set_monitoring(A, True)['status'], 'enabled')
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.assertEqual(sum(m == 'POST' for m, _, _ in self.provider.calls), 1)

    def test_brand_stop_batches_many_daily_topics_and_rechecks_external_reenable(self):
        self.provider.topics[A] = [{'id': str(uuid4()), 'monitoring_enabled': True} for _ in range(10)]
        self.service.set_monitoring(A, False)
        self.assertEqual(sum(r['monitoring_enabled'] for r in self.provider.topics[A]), 6)
        for _ in range(3): self.service.sync_monitoring()
        self.assertEqual(self.service.monitoring_status(A)['status'], 'stopped')
        self.assertEqual(len(self.provider.topics[A]), 10)
        self.provider.topics[A][0]['monitoring_enabled'] = True
        self.now += timedelta(minutes=2)
        self.service.sync_monitoring()
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.assertFalse(any(m in {'POST', 'DELETE'} for m, _, _ in self.provider.calls))

    def test_brand_stop_recovers_ambiguous_create_without_creating_again(self):
        self.add(A, 2); self.provider.create_timeout = True
        self.service.submit(A, 1); self.service.tick()
        self.assertEqual(self.service.load()['jobs'][0]['status'], 'uncertain')
        self.service.set_monitoring(A, False)
        self.provider.partial = True
        self.now += timedelta(minutes=1)
        self.service.tick(); self.service.tick()
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.assertEqual(sum(m == 'POST' for m, _, _ in self.provider.calls), 1)
        self.assertTrue(self.service.report(A)['observations'])

    def test_brand_stop_does_not_claim_complete_while_a_create_is_unresolved(self):
        self.add(A, 2); self.provider.create_timeout = True
        self.service.submit(A, 1); self.service.tick()
        pending = copy.deepcopy(self.provider.topics[A])
        self.provider.topics[A] = []
        result = self.service.set_monitoring(A, False)
        self.assertFalse(result['enabled'])
        self.assertEqual(result['status'], 'error')
        with self.assertRaises(HTTPException): self.service.set_monitoring(A, True)
        self.provider.topics[A] = pending
        self.now += timedelta(minutes=1)
        self.service.tick(); self.service.tick()
        self.service.set_monitoring(A, False)
        self.service.sync_monitoring()
        self.assertEqual(self.service.monitoring_status(A)['status'], 'stopped')
        self.assertEqual(sum(m == 'POST' for m, _, _ in self.provider.calls), 1)

    def test_closed_brand_rejects_daily_creation_and_reenable_and_foreign_control(self):
        with patch.object(unicorn, 'Upstream', return_value=self.upstream):
            router = unicorn.build_router(Path(self.tmp.name), lambda request: {'tenant_id': 'tracker-local'})
        app = FastAPI(); app.include_router(router)
        self.provider.topics[A].append({'id': str(uuid4()), 'monitoring_enabled': True})
        with patch.object(self.upstream, 'require_brand', side_effect=lambda tenant, brand: None if brand in {A, B} else (_ for _ in ()).throw(HTTPException(404, 'brand not owned'))):
            client = TestClient(app); base = f'/api/upstream/brands/{A}'
            self.assertEqual(client.put(base+'/monitoring', json={'enabled': False}).status_code, 200)
            self.assertFalse(client.get(base+'/monitoring').json()['data']['enabled'])
            self.assertEqual(client.put(base+'/monitoring', json={'enabled': False, 'brand_id': B}).status_code, 422)
            self.assertEqual(client.put(f'/api/upstream/brands/{uuid4()}/monitoring', json={'enabled': False}).status_code, 404)
            response = client.post(base+'/topics', json={'topics':[{'keyword':'问题','search_prompt':'原始完整问题','topic_type':'industry','monitoring_platforms':['doubao-app']}]})
            self.assertEqual(response.status_code, 409)
            identifier = self.provider.topics[A][0]['id']
            self.assertEqual(client.put(base+'/topics/'+identifier, json={'monitoring_enabled':True}).status_code, 409)
            self.assertFalse(any(m == 'POST' for m, _, _ in self.provider.calls))

    def test_manual_checks_are_read_only_across_timeouts_and_restart(self):
        self.add(A, 1)
        self.service.submit(A, 1)
        self.provider.create_timeout = True
        self.service.tick()
        job = self.service.load()['jobs'][0]
        self.assertEqual(job['status'], 'uncertain')
        restarted = Rotation(self.upstream, lambda: self.now)
        for expected in ('collecting','released'):
            before = len(self.provider.calls)
            for _ in range(2):
                restarted.check_job(A, job['id'])
            self.assertTrue(all(method == 'GET' for method, _, _ in self.provider.calls[before:]))
            self.assertEqual(restarted.load()['jobs'][0]['status'], expected)
            if expected == 'collecting':
                self.provider.delete_timeout = True
                restarted.tick()
                self.assertEqual(restarted.load()['jobs'][0]['status'], 'delete_uncertain')
                restarted = Rotation(self.upstream, lambda: self.now)
        with self.assertRaises(HTTPException):
            restarted.check_job(B, job['id'])
        restarted.tick()
        self.assertEqual([m for m, _, _ in self.provider.calls if m != 'GET'], ['POST','PUT','DELETE'])

    def test_late_stop_failure_is_persisted_once_before_retry(self):
        self.add(A, 1)
        self.service.submit(A, 1)
        self.service.tick()
        self.now += timedelta(hours=15)
        self.provider.disable_failure = True
        with self.assertLogs('monitor_service.rotation', level='WARNING'):
            self.service.tick()
        self.service.tick()
        self.assertEqual([m for m, _, _ in self.provider.calls if m != 'GET'], ['POST','PUT'])
        exception = self.service.status(A)['exceptions'][0]
        self.assertEqual(exception['status'], 'stopping')
        self.assertEqual(exception['failure_count'], 1)
        self.assertTrue(exception['next_retry_at'])
        self.assertFalse(exception.get('stopped_at'))
        self.now += timedelta(minutes=1)
        self.provider.disable_failure = False
        self.service.tick()
        self.assertEqual(self.service.load()['jobs'][0]['status'], 'released')

    def test_unconfirmed_disable_requires_fresh_evidence_before_delete(self):
        self.add(A, 1)
        self.service.submit(A, 1)
        self.service.tick()
        def no_ack(method, path, **kwargs):
            if method == 'PUT':
                return {'ok': True}
            return self.provider.request(method, path, **kwargs)
        with patch.object(self.upstream, 'request', side_effect=no_ack):
            self.service.tick()
            self.assertFalse(self.service.load()['jobs'][0].get('stopped_at'))
            self.assertFalse(any(m == 'DELETE' for m, _, _ in self.provider.calls))
            self.now += timedelta(minutes=1)
            self.provider.topics[A][0]['monitoring_enabled'] = False
            self.service.tick()
        self.assertEqual(self.service.load()['jobs'][0]['status'], 'released')

    def test_batch_reads_once_per_day_stops_before_download_and_works_outside_lease(self):
        from monitor_service.data_mirror import DataMirror
        self.add(A, 3)
        self.service.submit(A, 3)
        self.service.tick()
        self.provider.video_url = 'https://signed.video.test/file.mp4'
        self.upstream.mirror = DataMirror(self.upstream)
        events = []
        def archive(brand, day, snapshot):
            with self.service.transaction():
                events.append([t['monitoring_enabled'] for t in self.provider.topics[brand]])
            snapshot['video_archive_status'] = 'saved'
        with patch.object(self.upstream.mirror, '_archive_video', side_effect=archive):
            self.service.tick()
        self.assertEqual(len(events), 15)
        self.assertTrue(all(states == [False, False, False] for states in events))
        self.assertTrue(all(j['status'] == 'released' for j in self.service.load()['jobs']))
        for endpoint in ('/crawl-replays', '/rank-positions'):
            self.assertEqual(sum(path.endswith(endpoint) for _, path, _ in self.provider.calls), 1)

    def test_balance_is_rechecked_before_dispatch_and_cancelled_reservations_are_free(self):
        self.add(A, 2)
        self.service.submit(A, 2)
        self.provider.points = 244
        self.service.tick()
        result = self.service.status(A)
        self.assertTrue(all(j['status'] == 'cancelled' for j in result['jobs']))
        self.assertFalse(any(method=='POST' for method, _, _ in self.provider.calls))
        self.assertEqual(result['usage']['reserved_day'], 0)

    def test_outstanding_exceptions_are_not_lost_beyond_recent_history(self):
        self.add(A, 1)
        self.service.submit(A, 1)
        state = self.service.load()
        job = state['jobs'][0]
        job.update(status='delete_uncertain', upstream_id='pending', created_at='2026-10-01T09:00:00+08:00')
        state['jobs'].extend({**job, 'id':str(uuid4()), 'status':'released', 'created_at':self.now.isoformat()}
                             for _ in range(202))
        self.service.save(state)
        view = self.service.status(A)
        self.assertEqual(len(view['jobs']), 200)
        self.assertNotIn(job['id'], [j['id'] for j in view['jobs']])
        self.assertEqual([row['id'] for row in view['exceptions']], [job['id']])
        self.assertTrue(view['exceptions'][0]['can_check'])
        self.assertGreater(view['exceptions'][0]['wait_seconds'], 3600)
        self.assertEqual(self.service.status(B)['exceptions'], [])

    def test_rotation_export_uses_merged_replay_and_does_not_include_unmanaged_rounds(self):
        self.add(A, 1)
        self.service.submit(A, 1)
        self.service.tick()
        self.service.tick()
        job = self.service.load()['jobs'][0]
        previous = self.service.report(A)['observations'][0]['evidence']['topic']['snapshots'][0]
        url = 'https://example.com/late'
        corrected = {'snapshot_id':previous['snapshot_id'], 'platform':previous['platform'],
                     'citations':[{'source_url':url}], 'updated_at':self.now.isoformat()}
        self.upstream.put(self.upstream.owner,A,'replay:'+job['day'],{'topics':[
            {'topic_id':job['upstream_id'],'snapshots':[corrected]},
            {'topic_id':'unmanaged','snapshots':[previous]}]})
        with patch.object(self.upstream,'request',side_effect=AssertionError('no external reads')):
            rows = self.service.report(A)['observations']
        self.assertEqual(len(rows),1)
        snapshots = rows[0]['evidence']['topic']['snapshots']
        self.assertEqual(len(snapshots),5)
        corrected = next(r for r in snapshots if r['snapshot_id']==previous['snapshot_id'])
        self.assertEqual(corrected['raw_response'],previous['raw_response'])
        self.assertEqual(corrected['citations'],[{'source_url':url}])

    def test_worker_status_reports_missing_status_without_suppressing_heartbeat(self):
        state = self.service.load()
        state['jobs'] = [{'id':'old','brand_id':A}, {'id':'failed','brand_id':B,'status':'failed'}]
        self.service.save(state)
        status = self.service.worker_status()
        self.assertEqual(status['failed_jobs'], 2)
        self.assertEqual(status['pending_jobs'], 1)

    def test_delayed_brand_verdict_keeps_sentiment_collection_open(self):
        self.add(count=1)
        self.service.submit(A, 1)
        self.service.tick()
        def not_classified(method,path,**kwargs):
            data = self.provider.request(method,path,**kwargs)
            if path.endswith('/crawl-replays'):
                for s in data['topics'][0]['snapshots']:
                    s.pop('mentioned_brands')
            return data
        self.provider.sentiment_empty = True
        with patch.object(self.upstream,'request',side_effect=not_classified):
            self.service.tick()
        job = self.service.load()['jobs'][0]
        self.assertEqual(job['pending_mentions'],5)
        self.assertEqual(job['sentiment_archive_status'],'waiting')
        self.assertFalse(self.provider.topics[A][0]['monitoring_enabled'])
        self.assertNotIn('sentiment_archived_at',job)
        self.now += timedelta(minutes=16)
        self.provider.sentiment_empty = False
        self.service.tick()
        self.assertEqual(self.service.load()['jobs'][0]['status'],'released')
        saved = self.upstream.get(self.upstream.owner,A,'rotation-sentiment:'+job['id'])[0]
        self.assertEqual(len(saved['records']),5)
        self.assertEqual(sum(m=='POST' for m,_,_ in self.provider.calls),1)


if __name__ == "__main__":
    unittest.main()
