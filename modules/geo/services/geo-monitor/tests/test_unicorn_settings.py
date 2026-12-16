import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "monitor-service"))
from monitor_service.unicorn import Upstream, upstream_error_detail
from monitor_service.data_mirror import DataMirror
from fastapi import HTTPException


class UnicornSettingsTests(unittest.TestCase):
    def test_competitor_bundle_forwards_the_same_date_platform_and_topic_to_both_endpoints(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream = Upstream(Path(directory))
            with patch.object(upstream, "cached", return_value=([], 1)) as cached:
                result = upstream.bundle("tracker-local", "brand", 7, "doubao-app,deepseek-web", "topic", "competitors", "2026-11-26", "2026-11-26")
            self.assertEqual(cached.call_count, 2)
            for call in cached.call_args_list:
                params = call.args[3]
                self.assertEqual(params["from"], "2026-11-26")
                self.assertEqual(params["to"], "2026-11-26")
                self.assertEqual(params["platform"], "doubao-app,deepseek-web")
                self.assertEqual(params["topic_id"], "topic")
                self.assertNotIn("days", params)
            self.assertEqual(cached.call_args_list[0].args[3]["include_self_brand"], "true")
            self.assertNotIn("include_self_brand", cached.call_args_list[1].args[3])
            self.assertEqual(result["filter"]["from"], "2026-11-26")

    def test_brand_quota_error_is_specific_to_brand_creation(self):
        self.assertEqual(
            upstream_error_detail("quota_exceeded", "POST", "/brands"),
            "\u54c1\u724c\u989d\u5ea6\u5df2\u6ee1",
        )
        self.assertEqual(
            upstream_error_detail("quota_exceeded", "POST", "/brands/123/topics"),
            "\u8d85\u51fa\u4e0a\u6e38\u5957\u9910\u914d\u989d\uff0c\u8bf7\u68c0\u67e5\u54c1\u724c/\u95ee\u9898\u989d\u5ea6",
        )

    def test_invalidate_removes_cached_brand_list(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream = Upstream(Path(directory))
            upstream.put("tracker-local", "", "cache:/brands:{}", [{"id": "old"}])
            upstream.invalidate("tracker-local", "", "cache:/brands:{}")
            self.assertIsNone(upstream.get("tracker-local", "", "cache:/brands:{}")[0])

    def test_configure_verifies_before_persisting_and_never_returns_key(self):
        key = "0123456789abcdef0123456789abcdef"
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=False):
            os.environ.pop("UNICORN_GEO_API_KEY", None)
            upstream = Upstream(Path(directory))
            with patch.object(upstream, "request", return_value={"platforms": [{"platform": "doubao"}]}) as request:
                result = upstream.configure(key, "12345678")
            request.assert_called_once_with("GET", "/platforms", api_key=key, workspace_id="12345678")
            self.assertEqual(result["platform_count"], 1)
            self.assertNotIn(key, json.dumps(result))
            self.assertEqual(json.loads((Path(directory) / "unicorn-settings.json").read_text())["api_key"], key)
            restarted = Upstream(Path(directory))
            self.assertEqual(restarted.key, key)
            self.assertEqual(restarted.workspace, "12345678")
            self.assertEqual(restarted.credential_source, "dashboard")
            if os.name == "posix":
                self.assertEqual((Path(directory) / "unicorn-settings.json").stat().st_mode & 0o777, 0o600)

    def test_rotating_same_account_key_requires_explicit_action_and_migrates_without_deleting_source(self):
        old_key='a'*32;new_key='b'*32
        with tempfile.TemporaryDirectory() as directory:
            upstream=Upstream(Path(directory));upstream.save_credentials(old_key,'12345678')
            mirror=DataMirror(upstream)
            upstream.put(upstream.owner,'brand','rotation:v1',{'questions':[{'id':'q'}]})
            mirror.request_sync(upstream.owner,'brand')
            old_scope=upstream.scope
            def read_account(method,path,**kwargs):
                self.assertEqual(method,'GET')
                return {'platforms':[]} if path=='/platforms' else [{'id':'00000000-0000-4000-8000-000000000001'}]
            with patch.object(upstream,'request',side_effect=read_account):
                with self.assertRaises(HTTPException) as raised:upstream.configure(new_key,'12345678')
                self.assertEqual(raised.exception.status_code,409)
                result=upstream.configure(new_key,'12345678','migrate')
            self.assertTrue(result['historical_data_migrated'])
            self.assertEqual(upstream.scope,old_scope)
            self.assertEqual(Upstream(Path(directory)).scope,old_scope)
            self.assertTrue((Path(directory)/'backups'/result['backup_id']/'manifest.json').exists())
            self.assertEqual(upstream.get(upstream.owner,'brand','rotation:v1')[0],{'questions':[{'id':'q'}]})
            from contextlib import closing
            with closing(upstream.connect()) as conn:
                self.assertIsNotNone(conn.execute('SELECT 1 FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key=?',(old_scope,upstream.owner,'brand','rotation:v1')).fetchone())
                self.assertIsNotNone(conn.execute('SELECT 1 FROM mirror_tasks WHERE scope=? AND tenant=? AND brand=?',(upstream.scope,upstream.owner,'brand')).fetchone())

    def test_failed_platform_validation_does_not_replace_existing_key(self):
        old_key = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        new_key = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        with tempfile.TemporaryDirectory() as directory:
            upstream = Upstream(Path(directory))
            upstream.save_credentials(old_key, "")
            with patch.object(upstream, "request", return_value={"unexpected": []}):
                with self.assertRaisesRegex(Exception, "格式异常"):
                    upstream.configure(new_key, "")
            self.assertEqual(Upstream(Path(directory)).key, old_key)

    def test_changed_or_unverifiable_accounts_do_not_inherit_previous_data(self):
        from uuid import uuid4
        previous, current = str(uuid4()), str(uuid4())
        with tempfile.TemporaryDirectory() as directory:
            u = Upstream(Path(directory))
            u.save_credentials('a'*32, 'shared')
            scope = u.scope
            for before, after in [([], []), ([{'id':previous}], [{'id':current}]), ([{'id':'invalid'}],[{'id':'invalid'}])]:
                def request(method, path, **args):
                    self.assertEqual(method, 'GET')
                    if path == '/platforms':
                        return {'platforms':[]}
                    if args['workspace_id']:
                        return [{'id':current}]
                    return before if args['api_key'] == u.key else after
                with patch.object(u, 'request', side_effect=request), self.assertRaises(HTTPException) as rejected:
                    u.configure('b'*32, 'shared', 'migrate')
                self.assertEqual(rejected.exception.status_code, 409)
                self.assertEqual(Upstream(Path(directory)).scope, scope)
                self.assertEqual(u.key, 'a'*32)

    def test_isolation_waits_for_pending_jobs_and_unconfirmed_brand_stop(self):
        with tempfile.TemporaryDirectory() as directory:
            u = Upstream(Path(directory))
            u.save_credentials('a'*32, '')
            with patch.object(u, 'request', side_effect=lambda method, path, **args: {'platforms':[]} if path=='/platforms' else []):
                for state in [{'jobs':[{'id':'pending','brand_id':'brand','status':'delete_uncertain'}]},
                              {'brand_monitoring':{'brand':{'enabled':False,'status':'error'}}}]:
                    u.put(u.owner, '', 'rotation:v1', state)
                    with self.assertRaises(HTTPException) as raised:
                        u.configure('b'*32, '', 'separate')
                    self.assertEqual(raised.exception.status_code, 409)
                    self.assertEqual(u.key,'a'*32)
                u.put(u.owner, '', 'rotation:v1', {'jobs':[]})
                u.put(u.owner, 'brand', 'report:test', {'frozen':True})
                u.configure('b'*32, '', 'separate')
                self.assertIsNone(u.get(u.owner, 'brand', 'report:test')[0])
                u.configure('a'*32, '', 'separate')
                self.assertTrue(u.get(u.owner, 'brand', 'report:test')[0]['frozen'])

    def test_backup_failure_preserves_old_config(self):
        with tempfile.TemporaryDirectory() as directory:
            u = Upstream(Path(directory))
            u.save_credentials('a'*32, '')
            before = u.settings_file.read_bytes()
            with patch.object(u, 'request', side_effect=[{'platforms':[]}, []]), \
                    patch('monitor_service.connection_safety.shutil.disk_usage', side_effect=OSError('disk full')), \
                    self.assertRaises(HTTPException) as raised:
                u.configure('b'*32, '', 'separate')
            self.assertEqual(raised.exception.status_code, 503)
            self.assertEqual(u.settings_file.read_bytes(), before)
            self.assertEqual(Upstream(Path(directory)).key, 'a'*32)

    def test_offline_backup_restores_media_and_evidence_without_worker_leases(self):
        import shutil
        import sqlite3
        from contextlib import closing
        from monitor_service.rotation import Rotation
        from monitor_service.connection_safety import backup_connection
        with tempfile.TemporaryDirectory() as directory, tempfile.TemporaryDirectory() as restore:
            root = Path(directory)
            u = Upstream(root)
            u.save_credentials('a'*32, '')
            DataMirror(u)
            service = Rotation(u)
            u.put(u.owner, 'brand', 'report:test', {'title':'已冻结报告'})
            media = root/'replay-media'/'brand'/'2026-12-10'/'record.mp4'
            media.parent.mkdir(parents=True)
            media.write_bytes(b'offline media fixture')
            media.with_suffix('.part').write_bytes(b'unfinished')
            with closing(u.connect()) as conn, conn:
                conn.execute("INSERT INTO mirror_lease VALUES(1,'old',9999999999)")
            with service.transaction():
                name = backup_connection(u, 'test')
            source = root/'backups'/name
            self.assertFalse((source/u.settings_file.name).exists())
            self.assertEqual(json.loads((source/'manifest.json').read_text())['media_files'], 1)
            destination = Path(restore)/'restored'
            shutil.copytree(source, destination)
            self.assertEqual((destination/media.relative_to(root)).read_bytes(), media.read_bytes())
            with closing(sqlite3.connect(destination/u.db.name)) as db:
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                for table in ('rotation_locks', 'mirror_lease'):
                    self.assertEqual(db.execute('SELECT COUNT(*) FROM '+table).fetchone()[0], 0)
                saved = db.execute('SELECT value FROM unicorn_state WHERE scope=? AND key=?', (u.scope,'report:test')).fetchone()
                self.assertEqual(json.loads(saved[0])['title'], '已冻结报告')


if __name__ == "__main__":
    unittest.main()
