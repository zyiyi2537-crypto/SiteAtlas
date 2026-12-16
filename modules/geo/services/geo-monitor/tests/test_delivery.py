"""Regression tests for local evidence, delivery and reporting. No live requests."""
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'services' / 'monitor-service'))
from monitor_service.unicorn import Upstream, ReportInput
from monitor_service.data_mirror import DataMirror
from monitor_service.reports import freeze_report, report_summary
from monitor_service.owned_sources import article_key

DAY, PREV = '2026-12-12', '2026-12-11'
URL = 'https://example.com/中文?id=2&id=1&utm_medium=x'
BRAND = 'brand-a'
OWN = [{'entity_name': '品牌', 'is_our_brand': True, 'rank_position': 2}]


def snap(sid='s', platform='doubao-app', **fields):
    return dict(snapshot_id=sid, platform=platform, raw_response='原回答', **fields)


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.u = Upstream(Path(tmp.name))
        self.tenant = self.u.owner
        self.m = self.u.mirror = DataMirror(self.u)
        no_network = patch.object(self.u, 'request', side_effect=AssertionError('local read only'))
        no_network.start()
        self.addCleanup(no_network.stop)
        self.u.put(self.tenant, '', 'mirror:brands', [{'id': BRAND, 'name': '品牌'}])
        self.put('sources', [{'url': URL, 'confirmed': True, 'id': 'article'}])
        self.u.put(self.tenant, '', 'rotation:v1', {'questions': [
            {'brand_id': BRAND, 'id': 'q', 'question': '原问题', 'group': '技术'}], 'jobs': []})

    def put(self, key, value, brand=BRAND):
        self.u.put(self.tenant, brand, key, value)

    def evidence(self, job, day, snapshots, brand=BRAND):
        self.put('rotation-evidence:' + job, {'day': day, 'question_id': 'q', 'question': '原问题',
            'upstream_id': job, 'topic': {'topic_id': job, 'snapshots': snapshots}}, brand)

    def test_missing_job_maps_from_evidence_and_no_title_only_match(self):
        self.evidence('round-a', PREV, [snap(citations=[{'source_url': URL}])])
        self.evidence('round-b', DAY, [snap(citations=[])])
        self.evidence('foreign', DAY, [snap(citations=[{'source_url':'https://foreign.test'}])], 'brand-b')
        self.put('replay:'+DAY, {'date': DAY, 'topics': [
            {'topic_id': 'round-b', 'snapshots': [snap(citations=[{'source_url': URL}])]},
            {'topic_id': 'unmanaged', 'search_prompt': '原问题', 'snapshots': [snap('other')]}]})
        rows = self.m.observations(self.tenant, BRAND, PREV, DAY)
        self.assertCountEqual([r['question_id'] for r in rows], ['q', 'q', 'unmanaged'])
        both = self.m.question_citations(self.tenant, BRAND, PREV, DAY, 'q', 'doubao')
        self.assertEqual((both['sample_count'], both['citation_count']), (2, 2))
        self.assertEqual(self.m.question_citations(self.tenant, BRAND, DAY, DAY, 'q', 'doubao')['citation_count'], 1)
        self.assertEqual(self.m.question_citations(self.tenant, BRAND, PREV, DAY, 'round-a', 'doubao')['sample_count'], 1)

    def test_same_day_rounds_and_partial_fields_have_one_reader(self):
        self.evidence('first', DAY, [snap(mentioned_brands=OWN)])
        self.evidence('second', DAY, [snap(mentioned_brands=[])])
        self.put('replay:'+DAY, {'date': DAY, 'topics': [{'topic_id': 'first', 'snapshots': [
            {**snap(citations=[{'source_url': URL}]), 'raw_response': ''}]}]})
        rows = self.m.observations(self.tenant, BRAND, DAY, DAY)
        self.assertEqual(len(rows), 2)
        first = next(r for r in rows if r['upstream_topic_id'] == 'first')
        self.assertEqual(first['citations'][0]['source_url'], URL)
        self.assertEqual(first['round_id'], 'first')
        replay = self.u.replay(self.tenant, BRAND, DAY)['data']
        first_topic = next(r for r in replay['topics'] if r['topic_id'] == 'first')
        self.assertEqual(first_topic['snapshots'][0]['citations'], first['citations'])
        self.assertEqual(first_topic['question_id'], 'q')
        self.assertEqual(first['group'], '技术')
        self.assertEqual(report_summary({'observations':rows})['snapshot_count'], 2)

    def test_strict_matches_only_within_one_answer_and_frozen_list(self):
        self.evidence('win', DAY, [snap(mentioned_brands=OWN, citations=[{'source_url': URL}]),
            snap('b', 'deepseek-web', mentioned_brands=[], citations=[])])
        self.evidence('split', DAY, [snap('c', mentioned_brands=OWN, citations=[]),
            snap('d', 'qianwen-web', mentioned_brands=[], citations=[{'source_url': URL}])])
        self.evidence('partial', DAY, [snap('e', mentioned_brands=OWN)])
        self.evidence('flag', DAY, [snap('f', mentioned_brands=OWN, citations=[
            {'source_url':'https://example.com/other','is_my_source':True}])])
        self.evidence('unsupported', DAY, [snap('g', 'kimi-app', mentioned_brands=OWN, citations=[{'source_url': URL}])])
        frozen = freeze_report(self.u, self.tenant, BRAND, ReportInput(title='快照',days=1,report_type='snapshot'),date.fromisoformat(DAY))
        self.assertEqual(frozen['summary']['snapshot_count'], 6)
        self.assertEqual(frozen['summary']['qualified_count'], 1)
        self.assertEqual(frozen['summary']['qualified_round_count'], 1)
        self.assertTrue(frozen['qualification_version'])
        self.put('sources', [])
        stored = self.u.get(self.tenant,BRAND,'report:'+frozen['id'])[0]
        self.assertEqual(stored['summary']['qualified_count'], 1)
        self.assertEqual(stored['sources'][0]['url'], URL)

    def test_read_only_citations_and_url_identity(self):
        self.assertEqual(article_key(URL), 'https://example.com/%E4%B8%AD%E6%96%87?id=2&id=1')
        self.assertEqual(article_key('https://example.com/a?b=~&a=*'), 'https://example.com/a?a=*&b=%7E')
        self.put('owned-domains', [{'id': 'rule','domain':'example.com'}])
        self.evidence('round', DAY, [snap(citations=[{'source_url':URL},
            {'source_url':'https://example.com/other'}, {'source_url':'https://csdn.net/x','is_my_source':True}])])
        before = self.u.get(self.tenant, BRAND, 'source-candidates')
        self.assertCountEqual([r['url'] for r in before[0]], [URL, 'https://example.com/other'])
        self.assertFalse(any(row['confirmed'] for row in before[0]))
        result = self.m.bundle(self.tenant, BRAND, 1, '', '', 'citations', DAY, DAY)
        self.assertEqual(self.u.get(self.tenant, BRAND, 'source-candidates'), before)
        self.assertCountEqual([c['match_reason'] for c in result['citations']], ['article','domain','provider'])
        self.assertEqual(len(result['citation_details'][0]['own_articles']), 1)

    def test_unsupported_platform_and_invalid_rank_are_not_samples(self):
        rows = [snap('a', 'doubao-unknown'), snap('b', 'doubao', mentioned_brands=[{'is_our_brand':True,'rank_position':1.2}])]
        summary = report_summary({'observations':rows})
        self.assertEqual(summary['snapshot_count'], 1)
        self.assertIsNone(summary['first_rate'])
        self.assertIsNone(summary['top3_rate'])

    def test_field_provenance_survives_unrelated_update_and_late_correction(self):
        from monitor_service.snapshot_merge import merge_snapshot
        old = snap(citations=[{'source_url': URL}], mentioned_brands=OWN, video_archive_status='expired')
        late = merge_snapshot(old, {'updated_at': '2026-12-12T03:00:00Z', 'raw_response': '修订原文',
                                   'video_archive_status': 'missing'}, source='replay')
        self.assertIsNone(late['evidence_fields']['citations']['updated_at'])
        self.assertEqual(late['video_archive_status'], 'expired')
        self.assertEqual(merge_snapshot(late, {'citations': []}, source='rotation')['citations'], old['citations'])
        correction = {'citations': [], 'updated_at': '2026-12-12T02:00:00Z'}
        corrected = merge_snapshot(late, correction, source='replay', saved_at='first')
        self.assertEqual(corrected['citations'], [])
        self.assertEqual(corrected['raw_response'], '修订原文')
        self.assertEqual(corrected, merge_snapshot(corrected, correction, source='rotation', saved_at='later'))
        older = {**old, 'updated_at':'2026-12-12T01:00:00Z'}
        self.assertEqual(merge_snapshot(corrected, older, source='rotation')['citations'], [])
        self.assertEqual(merge_snapshot(corrected, old, source='rotation')['citations'], [])

    def test_saved_screenshot_archive_survives_sparse_copy(self):
        # SiteAtlas G-5: screenshot archive records mirror video protection.
        from monitor_service.snapshot_merge import merge_snapshot
        old = snap(screenshot_archive_status='saved', screenshot_archive_bytes=1234,
                   screenshot_archive_content_type='image/png')
        merged = merge_snapshot(old, {'screenshot_archive_status': 'pending'}, source='replay')
        self.assertEqual(merged['screenshot_archive_status'], 'saved')
        self.assertEqual(merged['screenshot_archive_bytes'], 1234)
        expired = snap(screenshot_archive_status='expired')
        merged = merge_snapshot(expired, {'screenshot_archive_status': 'missing'}, source='rotation')
        self.assertEqual(merged['screenshot_archive_status'], 'expired')

    def test_same_snapshot_id_on_different_channels_is_not_deduplicated(self):
        self.evidence('job', DAY, [snap(mentioned_brands=OWN), snap(platform='doubao-web', mentioned_brands=[])])
        self.put('replay:'+DAY, {'topics':[{'topic_id':'job','snapshots':[snap(citations=[{'source_url':URL}])]}]})
        rows = self.m.observations(self.tenant, BRAND, DAY, DAY)
        self.assertEqual(len(rows), 2)
        self.assertNotIn('citations', next(r for r in rows if r['platform']=='doubao-web'))
        summary = report_summary({'observations':rows})
        self.assertEqual(summary['platforms'], ['doubao'])
        self.assertEqual(summary['mention_rate'], 50)

    def test_workspace_removal_overrides_old_registry_and_keeps_frozen_report(self):
        import json
        import sqlite3
        from contextlib import closing
        from monitor_service.reports import workspace_owned_sources
        options = ReportInput(title='快照', days=1, report_type='snapshot')
        self.evidence('job', DAY, [snap(mentioned_brands=OWN, citations=[{'source_url':URL}])])
        with closing(self.u.connect()) as conn, conn:
            conn.execute('CREATE TABLE brand_workspaces(scope, tenant, brand, value, archived)')
            conn.execute('INSERT INTO brand_workspaces VALUES(?,?,?,?,0)',
                         (self.u.scope, self.tenant, BRAND, json.dumps({'brand':{'websites':[URL]}})))
        previous = freeze_report(self.u, self.tenant, BRAND, options, date.fromisoformat(DAY))
        with closing(self.u.connect()) as conn, conn:
            conn.execute('UPDATE brand_workspaces SET value=?', (json.dumps({'brand':{'websites':[]}}),))
        current = freeze_report(self.u, self.tenant, BRAND, options, date.fromisoformat(DAY))
        self.assertEqual(current['sources'], [])
        self.assertEqual(current['summary']['qualified_count'], 0)
        self.assertEqual(self.u.get(self.tenant, BRAND, 'report:'+previous['id'])[0]['summary']['qualified_count'], 1)
        with patch.object(self.u, 'connect', side_effect=sqlite3.OperationalError('database is locked')):
            with self.assertRaises(sqlite3.OperationalError):
                workspace_owned_sources(self.u, self.tenant, BRAND, previous['sources'])

    def test_unknown_counts_do_not_become_false_zeros_and_rank_bases_are_independent(self):
        trend = {'date': DAY, 'platform': 'doubao', 'snapshot_count':10, 'mention_rate_pct':75,
                 'mention_sample_count':None, 'position_sample_count':None, 'first_sample_count':4,
                 'first_place_rate_pct':25, 'top3_rate_pct':100}
        summary = report_summary({'schema_version':3, 'bundle':{'trend':[trend]}})
        self.assertEqual(summary['first_rate'], 25)
        self.assertEqual(summary['first_sample_count'], 4)
        for field in ('mention_rate','classified_count','mentioned_count','pending_count','rank_sample_count','top3_rate'):
            self.assertIsNone(summary[field], field)
        self.assertIsNone(summary['platform_metrics'][0]['pending_count'])
        trend['mention_sample_count'] = 11
        self.assertIsNone(report_summary({'schema_version':3, 'bundle':{'trend':[trend]}})['classified_count'])

    def test_legacy_article_writes_cannot_silently_override_a_workspace_list(self):
        import json
        from contextlib import closing
        from uuid import uuid4
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from monitor_service import unicorn
        brand = str(uuid4())
        with patch.object(unicorn, 'Upstream', return_value=self.u):
            router = unicorn.build_router(self.u.db.parent, lambda request: {'tenant_id':self.tenant})
        app = FastAPI()
        app.include_router(router)
        client = TestClient(app)
        self.u.put(self.tenant, '', 'mirror:brands', [{'id':brand,'name':'品牌'}])
        endpoint = f'/api/upstream/brands/{brand}/sources'
        result = client.post(endpoint, json={'url':URL,'title':'文章'})
        self.assertEqual(result.status_code, 201)
        source = result.json()['data']
        with closing(self.u.connect()) as conn, conn:
            conn.execute('INSERT INTO brand_workspaces VALUES(?,?,?,?,1,0,0)',
                         (self.u.scope, self.tenant, brand, json.dumps({'brand':{'websites':[]}})))
        for method, path, body in [('POST',endpoint,{'url':'https://example.com/new','title':'新文章'}),
                                   ('DELETE',endpoint+'/'+source['id'], None)]:
            response = client.request(method, path, json=body)
            self.assertEqual(response.status_code, 409)
        self.assertEqual(client.get(endpoint).json()['data'], [])
        self.assertEqual(self.u.get(self.tenant,brand,'sources')[0], [source])
