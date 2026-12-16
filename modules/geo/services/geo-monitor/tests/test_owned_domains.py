import copy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'services'/'monitor-service'))
from monitor_service import unicorn
from monitor_service.owned_sources import normalize_domain, matches_domain, discover_sources

A, B = str(uuid4()), str(uuid4())
RULE = {'id':str(uuid4()),'domain':'example.com','note':'官网','include_subdomains':True}


class OwnedDomainTests(unittest.TestCase):
    def test_normalizes_domains_and_rejects_article_urls_and_credentials(self):
        self.assertEqual(normalize_domain('https://Example.COM/'), 'example.com')
        self.assertEqual(normalize_domain('例子.公司'), 'xn--fsqu00a.xn--55qx5d')
        for value in ['example.com/a', 'example.com?x=1', 'localhost', '127.0.0.1', 'https://a:b@example.com', 'https://example.com:8080','bad..com']:
            with self.assertRaises(ValueError): normalize_domain(value)

    def test_domain_boundary_subdomains_and_identical_prefix_attacks(self):
        for url in ['https://example.com/a','https://blog.example.com/a']:
            self.assertTrue(matches_domain(url,RULE))
        for url in ['https://notexample.com/a','https://example.com.evil.net/a','https://example.com@evil.net/a','javascript:example.com']:
            self.assertFalse(matches_domain(url,RULE))
        self.assertFalse(matches_domain('https://blog.example.com/a',{**RULE,'include_subdomains':False}))

    def test_discovered_articles_register_once_and_preserve_original_citation_counts(self):
        citations=[{'source_url':'https://blog.example.com/a?id=1&utm_source=x','source_title':'原始标题','cite_count':3},
                   {'source_url':'https://blog.example.com/a?id=1','cite_count':2},
                   {'source_url':'https://notexample.com/a','cite_count':9}]
        rows, marked=discover_sources(citations,[RULE],[], 'today')
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]['title'],'原始标题')
        self.assertEqual([r['cite_count'] for r in marked],[3,2,9])
        self.assertEqual([r.get('is_my_source',False) for r in marked],[True,True,False])
        again,_=discover_sources(citations,[RULE],rows,'tomorrow')
        self.assertEqual(again,rows)
        after_remove, marked=discover_sources(citations,[],rows,'tomorrow')
        self.assertEqual(after_remove,rows)
        self.assertTrue(marked[0]['is_my_source'])
        self.assertFalse(marked[2].get('is_my_source',False))

    def test_store_limit_does_not_drop_existing_articles(self):
        existing=[{'id':str(i),'url':f'https://other.example/a/{i}','title':'原文'} for i in range(500)]
        rows, marked=discover_sources([{'source_url':'https://example.com/new'}],[RULE],existing,'today')
        self.assertEqual(rows,existing)
        self.assertTrue(marked[0]['is_my_source'])

    def test_api_persists_rules_and_discovers_existing_and_future_citations_without_crawling(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream=unicorn.Upstream(Path(directory))
            with patch.object(unicorn,'Upstream',return_value=upstream):
                router=unicorn.build_router(Path(directory),lambda request:{'tenant_id':'tracker-local'})
            app=FastAPI();app.include_router(router);client=TestClient(app)
            citations=[{'source_url':'https://example.com/a','source_title':'测试文章','cite_count':2,'platform':'doubao-app'}]
            def owns(tenant,brand):
                if brand not in {A,B}:raise HTTPException(404,'未知品牌')
            def cached(tenant,brand,path,params=None,ttl=60):
                self.assertEqual(brand,A)
                return copy.deepcopy(citations if path.endswith('/citations') else []), 1000000000
            day=__import__('datetime').datetime.now(unicorn.SHANGHAI).date().isoformat()
            upstream.put('tracker-local',A,'mirror:history',{'trend':[{'date':day,'platform':'doubao-app','snapshot_count':2}]})
            upstream.put('tracker-local',A,'mirror:citations:'+day,citations)
            with patch.object(upstream,'require_brand',side_effect=owns),patch.object(upstream,'cached',side_effect=cached),patch.object(upstream,'request') as remote:
                base=f'/api/upstream/brands/{A}'
                result=client.post(base+'/owned-domains',json={'domain':'https://Example.COM/','note':'官网'})
                self.assertEqual(result.status_code,201)
                rule=result.json()['data']
                self.assertEqual(client.get(base+'/sources').json()['data'][0]['title'],'测试文章')
                self.assertFalse(client.get(base+'/sources').json()['data'][0]['confirmed'])
                self.assertEqual(client.get(f'/api/upstream/brands/{B}/owned-domains').json()['data'],[])
                self.assertEqual(client.get(f'/api/upstream/brands/{B}/sources').json()['data'],[])
                self.assertEqual(client.post(base+'/owned-domains',json={'domain':'example.com'}).status_code,409)
                self.assertEqual(client.post(base+'/owned-domains',json={'domain':'example.com/path'}).status_code,422)
                citations.append({'source_url':'https://blog.example.com/new','cite_count':1,'platform':'doubao-app'})
                upstream.put('tracker-local',A,'mirror:citations:'+day,citations)
                data=client.get(base+'/data?days=30&view=citations').json()
                self.assertTrue(all(c['is_my_source'] for c in data['citations']))
                self.assertEqual(len(client.get(base+'/sources').json()['data']),2)
                restarted=unicorn.Upstream(Path(directory))
                self.assertEqual(restarted.get('tracker-local',A,'owned-domains')[0][0]['domain'],'example.com')
                self.assertEqual(client.delete(f'/api/upstream/brands/{B}/owned-domains/{rule["id"]}').status_code,404)
                self.assertEqual(client.delete(base+'/owned-domains/'+rule['id']).status_code,200)
                self.assertEqual(len(client.get(base+'/sources').json()['data']),2)
                self.assertEqual(client.get(base+'/owned-domains').json()['data'],[])
                remote.assert_not_called()


if __name__=='__main__':unittest.main()
