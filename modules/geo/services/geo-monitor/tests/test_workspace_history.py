import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'monitor-service'))
from monitor_service.store import JobStore


class WorkspaceJobHistoryTests(unittest.TestCase):
    def test_filter_precedes_limit_and_preserves_legacy_brand_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = JobStore(Path(tmp) / 'jobs.db')
            def create(tenant, brand, workspace=None):
                config = {'brand': brand, 'questions': ['Q']}
                if workspace:
                    config['workspace_id'] = workspace
                return store.create(tenant_id=tenant, user_id='operator', config=config)['id']
            owned = create('one', 'A', 'first')
            legacy = create('one', 'A')
            create('one', 'A', 'second')
            create('one', 'B', 'second')
            create('two', 'A', 'first')
            history = store.list('one', brand='A', workspace_id='first')
            self.assertEqual({row['id'] for row in history}, {owned, legacy})
            self.assertEqual(len(store.list('one', 1, 'A', 'first')), 1)

    def test_sqlite_uses_wal_and_health_reports_durable_queue_counts(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = JobStore(Path(tmp) / 'jobs.db')
            store.create(tenant_id='one', user_id='operator',
                         config={'brand': 'A', 'questions': ['Q1', 'Q2']})
            with closing(store._connect()) as conn:
                self.assertEqual(conn.execute('PRAGMA journal_mode').fetchone()[0].lower(), 'wal')
                self.assertEqual(conn.execute('PRAGMA busy_timeout').fetchone()[0], 30000)
            self.assertEqual(store.health(), {'queued': 1, 'running': 0, 'done': 0, 'failed': 0})
