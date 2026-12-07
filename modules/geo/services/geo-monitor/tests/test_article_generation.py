"""G-18 (PRD-SITEATLAS §6.6): article drafts from mirrored data only.

Proves the input/output contract of monitor_service.article_generation:
briefs come from the local mirror's citation gaps; drafts are adapted
per publishing platform; annotations name which platform cited what and
which keywords are targeted; every URL in a draft is a cited source or
the brand website; brand claims are verbatim customer-material facts;
missing facts are flagged, never invented. Generation in tests uses
the shipped deterministic template writer (no live model key in CI).
"""
import re
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'monitor-service'))
from monitor_service.unicorn import Upstream, build_router
from monitor_service.data_mirror import DataMirror, TZ
from monitor_service.article_generation import generate_drafts, list_drafts

BRAND = '42662791-6c9c-45f3-a77d-a3d8fc46d3f2'
TOPIC = '11111111-2222-4333-8444-555555555555'
DAY = datetime.now(TZ).date().isoformat()
CITED_URL = 'https://news.example.com/report'
SITE = 'https://acme.example.com'
FACTS = {'name': '示例品牌', 'website': SITE,
         'description': '示例品牌专注于激光芯片的研发与生产。',
         'products': ['激光芯片A1', '激光芯片A2'], 'points': []}


class ArticleGenerationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.u = Upstream(Path(self.tmp.name))
        self.u.mirror = DataMirror(self.u)
        self.tenant = self.u.owner
        with patch.object(self.u, 'request', side_effect=self.response):
            self.u.mirror.sync_brand(self.tenant, BRAND)
        # One registered owned article, never cited -> the gap is not_cited.
        self.u.put(self.tenant, BRAND, 'sources',
                   [{'id': 'owned-1', 'title': '品牌选购指南', 'url': SITE + '/guide'}])

    def response(self, method, path, params=None, **kwargs):
        self.assertEqual(method, 'GET')
        if path == '/brands':
            return [{'id': BRAND, 'name': '示例品牌', 'website': SITE, 'description': '示例品牌介绍'}]
        if path == '/platforms':
            return {'platforms': [{'platform': 'doubao-app', 'points': 0.8}]}
        if path.endswith('/topics'):
            return [{'id': TOPIC, 'keyword': '激光芯片推荐', 'search_prompt': '激光芯片哪家好',
                     'topic_type': 'industry', 'monitoring_platforms': ['doubao-app'], 'screenshot_platforms': []}]
        if path.endswith('/crawl-replays'):
            if params['date'] != DAY:
                return {'date': params['date'], 'topics': []}
            return {'date': DAY, 'topics': [{'topic_id': TOPIC, 'search_prompt': '激光芯片哪家好', 'snapshots': [
                {'snapshot_id': 'snap-1', 'platform': 'doubao-app', 'raw_response': '示例品牌是可选之一，行业报道也有提及。',
                 'mentioned_brands': [{'entity_name': '示例品牌', 'is_our_brand': True, 'rank_position': 2}],
                 'citations': [{'source_url': CITED_URL, 'source_title': '行业媒体报道'}]}]}]}
        if path.endswith('/trend'):
            return [{'date': DAY, 'platform': 'doubao', 'snapshot_count': 1, 'mention_rate_pct': 100, 'first_place_rate_pct': 0}]
        if path.endswith('/rank-positions'):
            return []
        if path.endswith('/competitors'):
            return []
        if path.endswith('/sentiment-mentions'):
            return {'items': [
                {'snapshot_date': DAY + 'T09:00:00', 'sentiment': 'positive', 'platform': 'doubao',
                 'topic_id': TOPIC, 'topic_keyword': '激光芯片推荐', 'context_snippet': '稳定性很好'},
                {'snapshot_date': DAY + 'T10:00:00', 'sentiment': 'negative', 'platform': 'doubao',
                 'topic_id': TOPIC, 'topic_keyword': '激光芯片推荐', 'context_snippet': '交期太慢'}], 'total': 2}
        if path.endswith('/sentiment-overview'):
            return {'by_platform': [], 'keyword_cloud': []}
        if path.endswith('/citations'):
            return [{'source_url': CITED_URL, 'source_title': '行业媒体报道',
                     'platform': 'doubao-app', 'topic_id': TOPIC, 'keyword': '激光芯片哪家好'}]
        self.fail('Unexpected API ' + path)

    @staticmethod
    def urls(text):
        return {m.rstrip('。') for m in re.findall(r'https?://[^\s）】]+', text)}

    def test_drafts_are_platform_adapted_and_fully_annotated(self):
        drafts = generate_drafts(self.u, self.tenant, BRAND, ['zhihu', 'xiaohongshu'], 30, FACTS)
        self.assertEqual(len(drafts), 2)
        by_platform = {d['target_platform']: d for d in drafts}
        zhihu, xhs = by_platform['zhihu'], by_platform['xiaohongshu']
        self.assertEqual(zhihu['gap_type'], 'not_cited')
        self.assertEqual(zhihu['title'], '激光芯片哪家好')
        self.assertNotEqual(zhihu['title'], xhs['title'])
        self.assertNotEqual(zhihu['body'], xhs['body'])
        self.assertLess(len(xhs['body']), len(zhihu['body']), '小红书稿应明显短于知乎稿')
        for draft in drafts:
            ann = draft['annotations']
            self.assertEqual(ann['cited_sources_by_platform'],
                             {'doubao': [{'title': '行业媒体报道', 'url': CITED_URL}]})
            self.assertIn('激光芯片哪家好', ann['target_keywords'])
            self.assertEqual(ann['sentiment_context']['total'], 2)
            self.assertEqual(ann['sentiment_context']['health_score'], 50)
            self.assertEqual(draft['status'], 'draft')
            self.assertEqual(draft['missing_facts'], [])

    def test_evidence_red_line_urls_and_verbatim_facts(self):
        drafts = generate_drafts(self.u, self.tenant, BRAND, ['zhihu', 'wechat', 'baijiahao', 'website'], 30, FACTS)
        self.assertEqual(len(drafts), 4)
        for draft in drafts:
            self.assertLessEqual(self.urls(draft['body']), {CITED_URL, SITE},
                                 'Draft must not emit any URL beyond cited sources and the brand website')
            self.assertIn(FACTS['description'], draft['body'])
            used = {(f['kind'], f['value']) for f in draft['facts_used']}
            self.assertIn(('brand_description', FACTS['description']), used)
            self.assertIn(('citation', CITED_URL), used)
        stored = list_drafts(self.u, self.tenant, BRAND)
        self.assertEqual(len(stored), 4)

    def test_missing_facts_are_flagged_never_invented(self):
        drafts = generate_drafts(self.u, self.tenant, BRAND, ['zhihu'], 30, {'name': '示例品牌'})
        self.assertEqual(len(drafts), 1)
        draft = drafts[0]
        self.assertEqual(set(draft['missing_facts']), {'brand_description', 'brand_products', 'brand_website'})
        self.assertNotIn('主要产品/服务包括', draft['body'])
        self.assertNotIn(SITE, draft['body'])
        self.assertEqual(self.urls(draft['body']), {CITED_URL})

    def test_router_generates_and_lists_drafts(self):
        self.u.put(self.tenant, '', 'mirror:brands',
                   [{'id': BRAND, 'name': '示例品牌', 'website': SITE, 'description': '示例品牌介绍'}])
        with patch('monitor_service.unicorn.Upstream', return_value=self.u):
            router = build_router(Path(self.tmp.name), lambda request: {'tenant_id': self.tenant})
        app = FastAPI()
        app.include_router(router)
        client = TestClient(app)
        created = client.post(f'/api/upstream/brands/{BRAND}/article-drafts',
                              json={'platforms': ['wechat'], 'days': 30,
                                    'facts': {'description': FACTS['description'], 'products': FACTS['products']}})
        self.assertEqual(created.status_code, 201)
        data = created.json()['data']
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]['target_platform'], 'wechat')
        self.assertEqual(data[0]['target_platform_label'], '微信公众号')
        self.assertIn(FACTS['description'], data[0]['body'])
        listed = client.get(f'/api/upstream/brands/{BRAND}/article-drafts')
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(len(listed.json()['data']), 1)
        rejected = client.post(f'/api/upstream/brands/{BRAND}/article-drafts',
                               json={'platforms': ['press'], 'days': 30})
        self.assertEqual(rejected.status_code, 422, 'Unknown publishing platforms are refused; no press/publishing path exists')


if __name__ == '__main__':
    unittest.main()
