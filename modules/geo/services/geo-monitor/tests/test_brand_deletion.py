import json
import sys
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'monitor-service'))
from monitor_service import unicorn

A, B = str(uuid4()), str(uuid4())


class BrandDeletionTests(unittest.TestCase):
    def test_requires_exact_brand_name_and_cleans_only_deleted_brand_after_upstream_success(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream = unicorn.Upstream(Path(directory))
            with patch.object(unicorn, 'Upstream', return_value=upstream):
                router = unicorn.build_router(Path(directory), lambda request: {'tenant_id': 'tracker-local'})

            brands = [{'id': A, 'name': '度亘'}, {'id': B, 'name': '其他品牌'}]
            upstream.put('tracker-local', '', 'mirror:brands', brands)
            upstream.put('tracker-local', A, 'mirror:history', {'trend': [{'date': '2026-12-01'}]})
            upstream.put('tracker-local', B, 'mirror:history', {'trend': [{'date': '2026-12-01'}]})
            upstream.put('tracker-local', A, 'report:test', {'title': '待删除报告'})
            upstream.put('tracker-local', B, 'report:test', {'title': '保留报告'})
            upstream.put('tracker-local', '', 'rotation:v1', {
                'settings': {'enabled': True},
                'brands': {A: {'enabled': True}, B: {'enabled': True}},
                'brand_monitoring': {A: {'enabled': True}, B: {'enabled': True}},
                'questions': [{'id': 'qa', 'brand_id': A}, {'id': 'qb', 'brand_id': B}],
                'jobs': [{'id': 'ja', 'brand_id': A}, {'id': 'jb', 'brand_id': B}],
            })
            with closing(upstream.connect()) as conn, conn:
                conn.execute('INSERT INTO brand_workspaces VALUES(?,?,?,?,?,?,?)',
                             (upstream.scope, 'tracker-local', A, json.dumps({'brand': {'brandName': '度亘'}}), 1, 0, time.time()))

            app = FastAPI()
            app.include_router(router)
            client = TestClient(app)
            path = f'/api/upstream/brands/{A}'
            with patch.object(upstream, 'request', return_value={'deleted_brand_id': A}) as remote_delete:
                mismatch = client.request('DELETE', path, json={'name_confirm': '度亘品牌'})
                self.assertEqual(mismatch.status_code, 422)
                remote_delete.assert_not_called()

                with patch.object(upstream, 'request', side_effect=HTTPException(502, '上游暂不可用')):
                    failed = client.request('DELETE', path, json={'name_confirm': '度亘'})
                self.assertEqual(failed.status_code, 502)
                self.assertIsNotNone(upstream.get('tracker-local', A, 'mirror:history')[0])
                self.assertIsNotNone(upstream.get('tracker-local', A, 'report:test')[0])

                deleted = client.request('DELETE', path, json={'name_confirm': '度亘'})
                self.assertEqual(deleted.status_code, 200)
                remote_delete.assert_called_once_with('DELETE', f'/brands/{A}', body={'name_confirm': '度亘'})

            self.assertEqual([row['id'] for row in upstream.brands('tracker-local')], [B])
            self.assertIsNone(upstream.get('tracker-local', A, 'mirror:history')[0])
            self.assertIsNone(upstream.get('tracker-local', A, 'report:test')[0])
            self.assertEqual(upstream.get('tracker-local', B, 'report:test')[0]['title'], '保留报告')
            state = upstream.get('tracker-local', '', 'rotation:v1')[0]
            self.assertNotIn(A, state['brands'])
            self.assertEqual([row['brand_id'] for row in state['questions']], [B])
            self.assertEqual([row['brand_id'] for row in state['jobs']], [B])
            with closing(upstream.connect()) as conn:
                workspace = conn.execute('SELECT 1 FROM brand_workspaces WHERE scope=? AND tenant=? AND brand=?',
                                         (upstream.scope, 'tracker-local', A)).fetchone()
                task = conn.execute('SELECT 1 FROM mirror_tasks WHERE scope=? AND tenant=? AND brand=?',
                                    (upstream.scope, 'tracker-local', A)).fetchone()
            self.assertIsNone(workspace)
            self.assertIsNone(task)

    def test_delete_requires_verified_backup_and_exact_provider_acknowledgement(self):
        with tempfile.TemporaryDirectory() as directory:
            u = unicorn.Upstream(Path(directory))
            with patch.object(unicorn,'Upstream',return_value=u):
                router = unicorn.build_router(Path(directory),lambda request:{'tenant_id':'tracker-local'})
            app = FastAPI()
            app.include_router(router)
            client = TestClient(app)
            u.put(u.owner, '', 'mirror:brands', [{'id':A, 'name':'度亘'}])
            u.put(u.owner, A, 'report:test', {'title':'历史报告'})
            path = f'/api/upstream/brands/{A}'
            def delete():
                return client.request('DELETE', path, json={'name_confirm':'度亘'})
            with patch.object(u, 'request') as request, \
                    patch('monitor_service.workspaces.backup_connection', side_effect=HTTPException(503, '不可备份')):
                self.assertEqual(delete().status_code, 503)
                request.assert_not_called()
            for invalid in (None, {}, {'deleted':True,'id':B}, {'deleted':False,'deleted_brand_id':A}):
                with patch.object(u, 'request', return_value=invalid):
                    self.assertEqual(delete().status_code, 502)
                    self.assertTrue(u.get(u.owner,A,'report:test')[0])
            with patch.object(u, 'request', return_value={'deleted':True, 'id':A}):
                response = delete()
                self.assertEqual(response.status_code, 200)
                self.assertTrue((Path(directory)/'backups'/response.json()['backup_id']/u.db.name).exists())
                self.assertIsNone(u.get(u.owner,A,'report:test')[0])


if __name__ == '__main__':
    unittest.main()
