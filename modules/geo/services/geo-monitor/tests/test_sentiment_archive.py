"""Offline regression coverage for the durable sentiment archive."""
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "monitor-service"))
from monitor_service.unicorn import Upstream
from monitor_service.sentiment_archive import fetch_mentions, merge_mentions

DAY = "2026-12-08"


class SentimentArchiveTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.u = Upstream(Path(self.tmp.name))
        self.tenant = self.u.owner

    def row(self, **patch):
        return {"snapshot_date": DAY, "topic_id": "deleted-topic", "platform": "doubao",
                "entity_name": "品牌", "context_snippet": "已标注片段", "sentiment": "positive", **patch}

    def test_empty_incremental_result_preserves_history_and_corrections_are_idempotent(self):
        merge_mentions(self.u, self.tenant, "brand", [self.row()])
        merge_mentions(self.u, self.tenant, "brand", [])
        merge_mentions(self.u, self.tenant, "brand", [self.row(platform="doubao-app", sentiment="negative")])
        merge_mentions(self.u, self.tenant, "brand", [self.row(platform="doubao-app", sentiment="negative")])
        saved = self.u.get(self.tenant, "brand", "mirror:mentions")[0]
        self.assertEqual(len(saved), 1)
        self.assertEqual(saved[0]["sentiment"], "negative")
        merge_mentions(self.u, self.tenant, "brand", [self.row()], overwrite=False)
        self.assertEqual(self.u.get(self.tenant, "brand", "mirror:mentions")[0], saved)
        restarted = Upstream(Path(self.tmp.name))
        self.assertEqual(restarted.get(self.tenant, "brand", "mirror:mentions")[0], saved)

    def test_snapshot_channel_day_and_passage_remain_distinct(self):
        rows = [self.row(), self.row(platform="doubao-web"), self.row(snapshot_date="2026-12-07"),
                self.row(context_snippet="第二片段"), self.row(snapshot_id="another-snapshot")]
        merge_mentions(self.u, self.tenant, "brand", rows)
        merge_mentions(self.u, self.tenant, "brand", rows)
        self.assertEqual(len(self.u.get(self.tenant, "brand", "mirror:mentions")[0]), 5)

    def test_concurrent_rotation_and_sync_do_not_lose_updates(self):
        def save(i):
            independent = Upstream(Path(self.tmp.name))
            merge_mentions(independent, self.tenant, "brand", [self.row(topic_id=str(i))])
        with ThreadPoolExecutor(max_workers=8) as workers:
            list(workers.map(save, range(20)))
        saved = self.u.get(self.tenant, "brand", "mirror:mentions")[0]
        self.assertEqual({r["topic_id"] for r in saved}, {str(i) for i in range(20)})

    def test_account_brand_and_tenant_are_isolated(self):
        merge_mentions(self.u, self.tenant, "brand", [self.row()])
        merge_mentions(self.u, "another-tenant", "brand", [self.row(sentiment="negative")])
        merge_mentions(self.u, self.tenant, "another-brand", [self.row(sentiment="neutral")])
        self.u.save_credentials("temporary-offline-fixture", "")
        self.assertIsNone(self.u.get(self.tenant, "brand", "mirror:mentions")[0])
        merge_mentions(self.u, self.tenant, "brand", [self.row(sentiment="neutral")])
        self.u.save_credentials("", "")
        self.assertEqual(self.u.get(self.tenant, "brand", "mirror:mentions")[0][0]["sentiment"], "positive")
        self.assertEqual(self.u.get("another-tenant", "brand", "mirror:mentions")[0][0]["sentiment"], "negative")
        self.assertEqual(self.u.get(self.tenant, "another-brand", "mirror:mentions")[0][0]["sentiment"], "neutral")

    def test_repeated_or_incomplete_pages_are_rejected_before_publish(self):
        merge_mentions(self.u, self.tenant, "brand", [self.row()])
        for payload in ({"items": [], "total": 1}, {"items": [self.row()], "total": 2},
                        {"items": [self.row()], "total": 0}, {"items": [self.row(snapshot_date="bad")], "total": 1}):
            with self.subTest(payload=payload), patch.object(self.u, "request", return_value=payload):
                with self.assertRaises(HTTPException):
                    records = fetch_mentions(self.u, "brand", DAY, DAY)
                    merge_mentions(self.u, self.tenant, "brand", records)
            self.assertEqual(self.u.get(self.tenant, "brand", "mirror:mentions")[0], [self.row()])

    def test_all_pages_are_read_before_filtering_managed_topic(self):
        pages = [{"items": [self.row(topic_id="other-topic")], "total": 2},
                 {"items": [self.row()], "total": 2}]
        with patch.object(self.u, "request", side_effect=pages) as request:
            self.assertEqual(fetch_mentions(self.u, "brand", DAY, DAY, "deleted-topic"), [self.row()])
        self.assertEqual(request.call_count, 2)
        self.assertEqual(request.call_args.kwargs["params"]["page"], 2)


if __name__ == "__main__":
    unittest.main()
