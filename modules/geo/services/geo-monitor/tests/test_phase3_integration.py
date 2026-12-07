"""Phase 3 (PRD-SITEATLAS §9) key-independent integration proof.

Covers, with shape-faithful fixture upstream payloads and no real key:
- P-4: UNICORN_GEO_ENV_ONLY=1 — the plaintext unicorn-settings.json is
  never read on the integrated path and credential writes are refused.
- P-2: the JWT bridge tenant_id is the entity-map organization id; an
  organization sees exactly its geo_brand-linked brands, other tenants
  fail closed, and mirrored data is stored under the org tenant.
- Pipeline: mirror backfill (180d) then incremental (today-2 overlap)
  -> local analysis (visibility / sentiment / citations) -> the S7
  report surface (freeze_report), all reads local.
- G-2: each sync records native-unit point costs computed from the
  mirrored platform catalog; no currency figure is ever produced.
"""
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'monitor-service'))
from monitor_service.unicorn import Upstream, build_router, ReportInput
from monitor_service.data_mirror import DataMirror, TZ, HISTORY_DAYS
from monitor_service.reports import freeze_report

BRAND = '42662791-6c9c-45f3-a77d-a3d8fc46d3f2'
OTHER_BRAND = '740c1804-e866-4965-b2b8-b1bf15589506'
TOPIC = '11111111-2222-4333-8444-555555555555'
ORG_A = 'org_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
ORG_B = 'org_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
ENV_KEY = 'c' * 32
PLANTED_KEY = 'f' * 32
TODAY = datetime.now(TZ).date()
DAY = TODAY.isoformat()

# Verbatim DDL of the delivery core's entity map (src/entity-map.js) —
# the P-2 contract surface the Python resolver reads.
ENTITY_MAP_DDL = """
CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE entity_links (
  kind TEXT NOT NULL,
  external_id TEXT NOT NULL,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  label TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (kind, external_id)
);
CREATE INDEX entity_links_by_org ON entity_links (org_id, kind);
"""


class Phase3IntegrationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        data_dir = Path(self.tmp.name)
        # A stale/planted plaintext settings file must lose to env on
        # the integrated path (P-4).
        (data_dir / 'unicorn-settings.json').write_text(
            json.dumps({'api_key': PLANTED_KEY, 'workspace_id': ''}), encoding='utf-8')
        self.env = patch.dict(os.environ, {
            'UNICORN_GEO_API_KEY': ENV_KEY,
            'UNICORN_GEO_WORKSPACE': '',
            'UNICORN_GEO_ENV_ONLY': '1',
        })
        self.env.start()
        self.addCleanup(self.env.stop)
        self.u = Upstream(data_dir)
        self.u.mirror = DataMirror(self.u)
        self.calls = []

        self.map_file = data_dir / 'entity-map.db'
        with closing(sqlite3.connect(self.map_file)) as conn, conn:
            conn.executescript(ENTITY_MAP_DDL)
            conn.execute("INSERT INTO organizations VALUES (?,?,?)", (ORG_A, 'Acme 客户', '2026-12-07T00:00:00Z'))
            conn.execute("INSERT INTO organizations VALUES (?,?,?)", (ORG_B, 'Beta 客户', '2026-12-07T00:00:00Z'))
            conn.execute("INSERT INTO entity_links VALUES ('geo_brand', ?, ?, 'Acme 品牌', '2026-12-07T00:00:00Z')", (BRAND, ORG_A))
            conn.execute("INSERT INTO entity_links VALUES ('geo_brand', ?, ?, 'Beta 品牌', '2026-12-07T00:00:00Z')", (OTHER_BRAND, ORG_B))

        self.claims = {'tenant': self.u.owner}
        with patch('monitor_service.unicorn.Upstream', return_value=self.u):
            router = build_router(data_dir, lambda request: {'tenant_id': self.claims['tenant']},
                                  entity_map_path=str(self.map_file))
        app = FastAPI()
        app.include_router(router)
        self.client = TestClient(app)

    # -- fixture upstream (shape-faithful to the adapter's contract) --
    def response(self, method, path, params=None, **kwargs):
        self.assertEqual(method, 'GET', 'Sync and reads must never submit paid tasks')
        self.calls.append((path, dict(params or {})))
        if path == '/brands':
            return [{'id': BRAND, 'name': '示例品牌', 'website': 'https://acme.example.com', 'description': '示例品牌介绍'},
                    {'id': OTHER_BRAND, 'name': '其他品牌'}]
        if path == '/platforms':
            return {'platforms': [{'platform': 'doubao-app', 'points': 0.8}, {'platform': 'deepseek-web', 'points': 1.8}]}
        if path == f'/brands/{BRAND}/topics':
            return [{'id': TOPIC, 'keyword': '激光芯片推荐', 'search_prompt': '激光芯片哪家好',
                     'topic_type': 'industry', 'monitoring_platforms': ['doubao-app'], 'screenshot_platforms': []}]
        if path.endswith('/topics'):
            return []
        if path.endswith('/crawl-replays'):
            if params['date'] != DAY:
                return {'date': params['date'], 'topics': []}
            return {'date': DAY, 'topics': [{'topic_id': TOPIC, 'search_prompt': '激光芯片哪家好', 'snapshots': [
                {'snapshot_id': 'snap-1', 'platform': 'doubao-app', 'raw_response': '行业里竞品甲被多次提到。',
                 'mentioned_brands': [{'entity_name': '竞品甲', 'is_our_brand': False, 'rank_position': 1}],
                 'citations': [{'source_url': 'https://news.example.com/report', 'source_title': '行业媒体报道'}]}]}]}
        if path.endswith('/trend'):
            if BRAND not in path:
                return []
            return [{'date': DAY, 'platform': 'doubao', 'snapshot_count': 4, 'mention_rate_pct': 25, 'first_place_rate_pct': 0},
                    {'date': DAY, 'platform': 'deepseek', 'snapshot_count': 2, 'mention_rate_pct': 50, 'first_place_rate_pct': 50}]
        if path.endswith('/rank-positions'):
            return []
        if path.endswith('/competitors'):
            return [{'entity_name': '竞品甲', 'daily_trend': []}]
        if path.endswith('/sentiment-mentions'):
            return {'items': [
                {'snapshot_date': DAY + 'T09:00:00', 'sentiment': 'positive', 'platform': 'doubao',
                 'topic_id': TOPIC, 'topic_keyword': '激光芯片推荐', 'context_snippet': '稳定性很好'},
                {'snapshot_date': DAY + 'T10:00:00', 'sentiment': 'negative', 'platform': 'doubao',
                 'topic_id': TOPIC, 'topic_keyword': '激光芯片推荐', 'context_snippet': '交期太慢'}], 'total': 2}
        if path.endswith('/sentiment-overview'):
            return {'by_platform': [], 'keyword_cloud': [{'word': '稳定', 'sentiment': 'positive'}]}
        if path.endswith('/citations'):
            return [{'source_url': 'https://news.example.com/report', 'source_title': '行业媒体报道',
                     'platform': 'doubao-app', 'topic_id': TOPIC, 'keyword': '激光芯片哪家好'}]
        self.fail('Unexpected API ' + path)

    def trend_windows(self):
        return [params for path, params in self.calls if path.endswith('/trend')]

    # -- P-4 ------------------------------------------------------------
    def test_env_only_ignores_planted_settings_file_and_blocks_writes(self):
        self.assertEqual(self.u.key, ENV_KEY)
        self.assertEqual(self.u.credential_source, 'environment')
        with self.assertRaises(HTTPException):
            self.u.save_credentials('a' * 32, '')
        stored = json.loads((Path(self.tmp.name) / 'unicorn-settings.json').read_text(encoding='utf-8'))
        self.assertEqual(stored['api_key'], PLANTED_KEY, 'Refused write must not touch the file')
        with patch.object(self.u, 'request', return_value={'platforms': []}):
            with self.assertRaises(HTTPException):
                self.u.configure('a' * 32, '')

    # -- P-2 ------------------------------------------------------------
    def test_org_tenant_sees_only_its_linked_brands(self):
        with patch.object(self.u, 'request', side_effect=self.response):
            self.u.mirror.catalogs(self.u.owner)
        self.claims['tenant'] = ORG_A
        rows = self.client.get('/api/upstream/brands').json()['data']
        self.assertEqual([r['id'] for r in rows], [BRAND])
        self.claims['tenant'] = ORG_B
        rows = self.client.get('/api/upstream/brands').json()['data']
        self.assertEqual([r['id'] for r in rows], [OTHER_BRAND])
        self.claims['tenant'] = self.u.owner
        rows = self.client.get('/api/upstream/brands').json()['data']
        self.assertEqual({r['id'] for r in rows}, {BRAND, OTHER_BRAND})
        self.claims['tenant'] = 'org_unmapped'
        self.assertEqual(self.client.get('/api/upstream/brands').status_code, 403)
        self.assertEqual(self.client.get(f'/api/upstream/brands/{BRAND}/data').status_code, 403)

    # -- pipeline + G-2 --------------------------------------------------
    def test_fixture_pipeline_backfill_incremental_analysis_report_and_cost(self):
        with patch.object(self.u, 'request', side_effect=self.response):
            self.u.mirror.catalogs(ORG_A)
            self.u.mirror.sync_brand(ORG_A, BRAND)
            self.assertEqual(self.trend_windows()[0]['from'], (TODAY - timedelta(days=HISTORY_DAYS - 1)).isoformat())
            self.u.mirror.sync_brand(ORG_A, BRAND)
            self.assertEqual(self.trend_windows()[-1]['from'], (TODAY - timedelta(days=2)).isoformat())

        # G-2: per-sync native-unit cost from the mirrored catalog only.
        cost = self.u.mirror.sync_cost(ORG_A, BRAND)
        self.assertEqual(cost['points'], 6.8)  # 4 snapshots x 0.8 + 2 x 1.8
        self.assertEqual(cost['unit'], 'points')
        self.assertEqual(cost['basis'], 'platform_catalog_base_price')
        self.assertEqual(cost['snapshots_by_platform'], {'doubao-app': 4, 'deepseek-web': 2})
        self.assertNotIn('¥', json.dumps(cost))
        self.assertNotIn('cny', json.dumps(cost).lower())
        history = self.u.get(ORG_A, BRAND, 'mirror:sync-costs')[0]
        self.assertEqual(len(history), 2)
        self.assertEqual(history[0]['window']['from'], (TODAY - timedelta(days=2)).isoformat())
        self.assertTrue(history[1]['initial'])

        # Analysis + S7 surface read the local mirror only, under the
        # org tenant's own namespace.
        with patch.object(self.u, 'request', side_effect=AssertionError('Reads must stay local')):
            bundle = self.u.bundle(ORG_A, BRAND, 30, '', '', 'citations')
            self.assertEqual(bundle['data_source'], 'server_database')
            self.assertEqual(bundle['sync_cost']['points'], 6.8)
            details = bundle['citation_details']
            self.assertEqual(len(details), 1)
            self.assertEqual(details[0]['brand_status'], 'not_mentioned')
            sentiment = self.u.bundle(ORG_A, BRAND, 30, '', '', 'sentiment')['sentiment']
            self.assertEqual(sentiment['total']['total'], 2)
            self.assertEqual(sentiment['health_score'], 50)
            report = freeze_report(self.u, ORG_A, BRAND, ReportInput(title='月报数据面', days=15), TODAY)
            self.assertGreaterEqual(len(report['observations']), 1)
            self.assertEqual(report['observations'][0]['question'], '激光芯片哪家好')

        # The same surfaces through the router: org A admitted, org B
        # (brand not linked) denied without any brand data leaking.
        self.claims['tenant'] = ORG_A
        result = self.client.get(f'/api/upstream/brands/{BRAND}/data', params={'view': 'citations', 'days': 30})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()['sync_cost']['points'], 6.8)
        self.u.put(ORG_B, '', 'mirror:status', {'state': 'ready', 'synced_at': '2026-12-07T00:00:00+00:00', 'error': ''})
        self.claims['tenant'] = ORG_B
        denied = self.client.get(f'/api/upstream/brands/{BRAND}/data', params={'view': 'citations', 'days': 30})
        self.assertEqual(denied.status_code, 404)
        self.assertNotIn('citation_details', denied.text)


if __name__ == '__main__':
    unittest.main()
