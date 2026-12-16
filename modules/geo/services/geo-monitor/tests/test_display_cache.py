"""Conditional GETs exercised through the real FastAPI router and temporary SQLite."""
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'monitor-service'))
from monitor_service import display_cache, unicorn
from monitor_service.sentiment_archive import merge_mentions

A = '42662791-6c9c-45f3-a77d-a3d8fc46d3f2'
B = '740c1804-e866-4965-b2b8-b1bf15589506'
DAY = display_cache.today().isoformat()
BASE = '/api/upstream/brands/' + A
VISIBILITY = BASE + '/data?view=visibility&days=7'


class DisplayCacheTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.u = unicorn.Upstream(self.root)
        self.tenant = self.u.owner
        self.claims = {'tenant_id': self.tenant}
        self.u.put(self.tenant, '', 'mirror:brands', [{'id': A, 'name': '甲'}, {'id': B, 'name': '乙'}])
        self.u.put(self.tenant, A, 'mirror:history', {'trend': []})
        with patch.object(unicorn, 'Upstream', return_value=self.u):
            router = unicorn.build_router(self.root, lambda request: self.claims)
        app = FastAPI()
        app.include_router(router)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.namespace = self.client.get('/api/upstream/status').json()['cache_namespace']
        offline = patch.object(self.u, 'request', side_effect=AssertionError('external request'))
        offline.start()
        self.addCleanup(offline.stop)

    def read(self, path, tag='', status=200):
        response = self.client.get(path, headers={'If-None-Match': tag} if tag else {})
        self.assertEqual(response.status_code, status, (path, response.text[:100]))
        if status in (200, 304):
            self.assertEqual(response.headers['x-geo-cache-namespace'], self.namespace)
            self.assertRegex(response.headers['etag'], '^W/"geo-[a-f0-9]{64}"$')
        if status == 304:
            self.assertEqual(response.headers['etag'], tag)
            self.assertEqual(response.content, b'')
        elif status == 200:
            self.assertNotEqual(response.headers['etag'], tag)
        return response

    def test_unchanged_skips_assembly_even_after_duplicate_sync_and_restart(self):
        tag = self.read(VISIBILITY).headers['etag']
        worker = unicorn.Upstream(self.root)
        worker.put(self.tenant, A, 'mirror:history', {'trend': []})
        worker.put(self.tenant, A, 'mirror:status', {'state': 'ready', 'synced_at': '2026-01-02T03:04:05Z'})
        worker.put(self.tenant, B, 'mirror:history', {'trend': [{'date': DAY}]})
        worker.put(self.tenant, A, 'sources', [{'url': 'https://example.test/a'}])
        worker.put(self.tenant, A, 'replay:2020-01-01', {'topics': []})
        with patch.object(self.u, 'bundle', side_effect=AssertionError('must not build analytics')), \
                patch.object(self.u.mirror, 'request_sync', side_effect=AssertionError('must not enqueue sync')):
            result = self.read(BASE + '/data?days=7&view=visibility', tag, 304)
            self.assertEqual(result.headers['x-geo-synced-at'], '2026-01-02T03:04:05Z')
        worker.put(self.tenant, A, 'mirror:history', {'trend': [{'date': DAY, 'platform': 'doubao', 'snapshot_count': 10}]})
        changed = self.read(VISIBILITY, tag)
        self.assertEqual(changed.json()['trend'][0]['snapshot_count'], 10)
        worker.invalidate(self.tenant, A, 'mirror:history')
        self.assertIn('sync', self.read(VISIBILITY, changed.headers['etag']).json()['errors'])

    def test_identity_ownership_filter_validation_and_beijing_calendar_precede_304(self):
        tag = self.read(VISIBILITY).headers['etag']
        self.read(VISIBILITY.replace('days=7', 'days=15'), tag)
        self.read(VISIBILITY.replace('days=7', 'days=0'), tag, 422)
        self.read(VISIBILITY.replace(A, B), tag)
        fixed = BASE + f'/data?view=visibility&from={DAY}&to={DAY}'
        fixed_tag = self.read(fixed).headers['etag']
        tomorrow = display_cache.today() + timedelta(days=1)
        with patch.object(display_cache, 'today', return_value=tomorrow):
            self.read(VISIBILITY, tag)
            self.read(fixed, fixed_tag, 304)
        self.claims['tenant_id'] = 'wrong-tenant'
        self.read(VISIBILITY, tag, 403)
        self.claims['tenant_id'] = self.tenant
        self.u.put(self.tenant, '', 'mirror:brands', [{'id': B, 'name': '乙'}])
        self.u.put(self.tenant, '', 'mirror:status', {'synced_at': DAY})
        self.read(VISIBILITY, tag, 404)

    def test_display_routes_only_and_frozen_reports_list(self):
        for path in ['/api/upstream/brands', '/api/upstream/platforms', '/api/upstream/workspaces',
                     BASE + '/topics', BASE + '/meta', BASE + '/sources', BASE + '/replays?date=' + DAY,
                     BASE + '/owned-domains', BASE + '/reports', BASE + '/sentiment-mentions',
                     BASE + f'/question-citations?from={DAY}&to={DAY}&topic_id={B}&platform=doubao']:
            with self.subTest(path=path):
                tag = self.read(path).headers['etag']
                self.read(path, tag, 304)
        for path in ['/api/upstream/status', BASE + '/workspace', BASE + '/sync', BASE + '/monitoring']:
            response = self.client.get(path, headers={'If-None-Match': tag})
            self.assertEqual(response.status_code, 200)
            self.assertNotIn('etag', response.headers)
        tag = self.read(BASE + '/reports').headers['etag']
        self.u.put(self.tenant, A, 'report:' + B, {'id': B, 'summary': {'snapshot_count': 2}})
        self.assertEqual(self.read(BASE + '/reports', tag).json()['data'][0]['id'], B)

    def test_rotation_heartbeat_is_not_a_new_answer_but_relabel_and_archive_are(self):
        state = {'questions': [{'id': B, 'brand_id': A, 'question': '原始问题'}], 'jobs': []}
        self.u.put(self.tenant, '', 'rotation:v1', state)
        tag = self.read(VISIBILITY).headers['etag']
        state.update(last_tick='later')
        state['questions'].append({'brand_id': B, 'question': '其他品牌'})
        self.u.put(self.tenant, '', 'rotation:v1', state)
        self.read(VISIBILITY, tag, 304)
        state['questions'][0]['question'] = '更正问题'
        self.u.put(self.tenant, '', 'rotation:v1', state)
        tag = self.read(VISIBILITY, tag).headers['etag']
        self.u.put(self.tenant, A, 'rotation-evidence:job', {'day': DAY, 'question_id': B, 'question': '更正问题', 'topic': {}})
        tag = self.read(VISIBILITY, tag).headers['etag']
        self.u.put(self.tenant, A, 'rotation-ranks:job', [])
        self.read(VISIBILITY, tag)

    def test_checkpoint_clock_does_not_redownload_sentiment_but_new_labels_do(self):
        path = BASE + '/data?view=sentiment'
        merge_mentions(self.u, self.tenant, A, [], checkpoint={'synced_at': 'first'})
        tag = self.read(path).headers['etag']
        merge_mentions(self.u, self.tenant, A, [], checkpoint={'synced_at': 'second'})
        self.read(path, tag, 304)
        merge_mentions(self.u, self.tenant, A, [{'id': '1', 'snapshot_date': DAY, 'sentiment': 'positive', 'platform': 'doubao'}])
        self.assertEqual(self.read(path, tag).json()['sentiment']['total']['total'], 1)

    def test_workspace_articles_and_archived_workspaces_refresh_independently(self):
        path = BASE + '/data?view=citations'
        tag = self.read(path).headers['etag']
        registry = self.read('/api/upstream/workspaces').headers['etag']
        saved = self.client.put(BASE + '/workspace', json={'version': 0, 'state': {
            'brand': {'websites': ['https://example.test/article']}, 'unicornBrandId': A}})
        self.assertEqual(saved.status_code, 200)
        self.read(path, tag)
        self.read('/api/upstream/workspaces', registry, 304)
        with closing(self.u.connect()) as conn, conn:
            conn.execute('UPDATE brand_workspaces SET archived=1 WHERE brand=?', (A,))
        self.assertIn(A, self.read('/api/upstream/workspaces', registry).json()['archived_brand_ids'])

    def test_version_never_stamps_an_old_body_with_a_concurrent_write(self):
        def writing_reader(*args):
            self.u.put(self.tenant, A, 'mirror:history', {'trend': [], 'ranks': []})
            return {'old': True}
        with patch.object(self.u, 'bundle', side_effect=writing_reader):
            first = self.read(VISIBILITY)
        self.assertNotIn('old', self.read(VISIBILITY, first.headers['etag']).json())

    def test_qualifying_an_archived_answer_invalidates_visibility_and_replays_only(self):
        url = 'https://example.test/article'
        self.u.put(self.tenant, A, 'replay:'+DAY, {'date':DAY, 'topics':[{'topic_id':B, 'snapshots':[
            {'snapshot_id':'sample', 'platform':'doubao-app', 'raw_response':'原文',
             'mentioned_brands':[{'entity_name':'甲', 'is_our_brand':True}], 'citations':[{'source_url':url}]}]}]})
        replay_path = BASE + '/replays?date=' + DAY
        old = self.read(VISIBILITY)
        self.assertEqual(old.json()['metrics']['qualified_round_count'], 0)
        replay = self.read(replay_path)
        sentiment = self.read(BASE + '/data?view=sentiment')
        self.u.put(self.tenant, A, 'sources', [{'url':url, 'id':'a', 'confirmed':True}])
        added = self.read(VISIBILITY,old.headers['etag'])
        self.assertEqual(added.json()['metrics']['qualified_round_count'], 1)
        self.read(VISIBILITY,added.headers['etag'],304)
        replay = self.read(replay_path,replay.headers['etag'])
        self.assertEqual(replay.json()['data']['topics'][0]['qualification'],'qualified')
        result = self.client.put(BASE + '/workspace',json={'version':0,'state':{'brand':{'websites':[]},'unicornBrandId':A}})
        self.assertEqual(result.status_code,200)
        self.assertEqual(self.read(VISIBILITY,added.headers['etag']).json()['metrics']['qualified_round_count'], 0)
        self.assertEqual(self.read(replay_path,replay.headers['etag']).json()['data']['topics'][0]['qualification'],'not_qualified')
        self.read(BASE + '/data?view=sentiment', sentiment.headers['etag'], 304)
