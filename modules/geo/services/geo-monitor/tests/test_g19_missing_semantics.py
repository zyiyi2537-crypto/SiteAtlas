"""G-19 regression tests: one missing-data semantics for every sentiment path.

The mirror path (DataMirror.sentiment) and the direct/topic path
(reputation.topic_sentiment, used by the non-mirror bundle) must answer the
same fixture identically: empty sample -> ratios/health/prev_compare are
None (missing), never 0; a verified zero share is the number 0.0; and the
mirror egress reports each dataset's explicit availability state so an
empty collection is distinguishable from unsynced or missing data.
"""
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "monitor-service"))
from monitor_service.data_mirror import (
    DATASET_MISSING,
    DATASET_NOT_SYNCED,
    DATASET_PARTIAL,
    DATASET_SYNCED_EMPTY,
    DATASET_SYNCED_WITH_DATA,
    DataMirror,
    TZ,
)
from monitor_service.reputation import topic_sentiment
from monitor_service.unicorn import Upstream, platform_key

BRAND = "42662791-6c9c-45f3-a77d-a3d8fc46d3f2"
TODAY = datetime.now(TZ).date()
DAY = TODAY.isoformat()
PREV = (TODAY - timedelta(days=1)).isoformat()


_record_seq = 0


def record(day, sentiment, topic_id="t1"):
    # Each fixture row is a distinct labelled passage: the sentiment
    # archive keys identity by passage, so identical rows would be one
    # mention whose label was corrected, not two mentions.
    global _record_seq
    _record_seq += 1
    return {"platform": "doubao", "snapshot_date": day, "sentiment": sentiment,
            "topic_id": topic_id, "topic_keyword": "问题",
            "context_snippet": f"上下文{_record_seq}"}


class SentimentPathParityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.u = Upstream(Path(self.tmp.name))
        self.u.mirror = DataMirror(self.u)
        self.m = self.u.mirror
        self.tenant = self.u.owner

    def mirror_sentiment(self, rows, start=DAY, end=DAY):
        self.u.put(self.tenant, BRAND, "mirror:mentions", rows)
        return self.m.sentiment(self.tenant, BRAND, start, end, set(), "")

    def test_empty_fixture_same_semantics_on_both_paths(self):
        mirror = self.mirror_sentiment([])
        direct = topic_sentiment({}, [], "t1", platform_key)
        for result in (mirror, direct):
            self.assertEqual(result["total"]["total"], 0)
            self.assertIsNone(result["health_score"])
            self.assertEqual(result["health_label"], "暂无数据")
            self.assertIsNone(result["prev_compare"])
            for key in ("positive_ratio", "neutral_ratio", "negative_ratio"):
                self.assertIsNone(result[key], key)
        for key in ("positive_ratio", "neutral_ratio", "negative_ratio", "health_score", "health_label", "prev_compare"):
            self.assertEqual(mirror[key], direct[key], key)

    def test_verified_zero_ratio_is_zero_not_none_on_both_paths(self):
        rows = [record(DAY, "neutral"), record(DAY, "neutral")]
        mirror = self.mirror_sentiment(rows)
        direct = topic_sentiment({}, rows, "t1", platform_key)
        for result in (mirror, direct):
            self.assertEqual(result["positive_ratio"], 0.0)
            self.assertIsNotNone(result["positive_ratio"])
            self.assertEqual(result["negative_ratio"], 0.0)
            self.assertEqual(result["neutral_ratio"], 100.0)
            self.assertEqual(result["health_score"], 50.0)

    def test_prev_compare_parity_when_both_periods_have_data(self):
        current = [record(DAY, "positive"), record(DAY, "positive")]
        previous = [record(PREV, "positive"), record(PREV, "negative")]
        mirror = self.mirror_sentiment(current + previous)
        expected = {"prev_total": 2, "prev_health_score": 50.0, "health_score_delta": 50.0,
                    "total_delta": 0, "positive_ratio_delta": 50.0, "negative_ratio_delta": -50.0,
                    "period_from": PREV, "period_to": PREV}
        self.assertEqual(mirror["prev_compare"], expected)
        direct = topic_sentiment({}, current, "t1", platform_key,
                                 previous_records=previous, previous_window=(PREV, PREV))
        self.assertEqual(direct["prev_compare"], expected)

    def test_prev_compare_none_when_either_period_empty_on_both_paths(self):
        current = [record(DAY, "positive")]
        mirror = self.mirror_sentiment(current)
        self.assertIsNone(mirror["prev_compare"])
        direct = topic_sentiment({}, current, "t1", platform_key,
                                 previous_records=[], previous_window=(PREV, PREV))
        self.assertIsNone(direct["prev_compare"])
        mirror_empty_current = self.mirror_sentiment([record(PREV, "positive")])
        self.assertIsNone(mirror_empty_current["prev_compare"])
        direct_empty_current = topic_sentiment({}, [], "t1", platform_key,
                                               previous_records=current, previous_window=(PREV, PREV))
        self.assertIsNone(direct_empty_current["prev_compare"])

    def test_fallback_bundle_with_explicit_window_builds_prev_compare(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream = Upstream(Path(directory))
            current = [record(DAY, "positive"), record(DAY, "positive")]
            previous = [record(PREV, "positive"), record(PREV, "negative")]
            with patch.object(upstream, "cached", side_effect=[({}, 1),
                                                               ({"items": current, "total": 2}, 1),
                                                               ({"items": previous, "total": 2}, 1)]) as cached:
                result = upstream.bundle("tracker-local", "brand", 7, "", "t1", "sentiment", DAY, DAY)
            self.assertEqual(cached.call_count, 3)
            self.assertEqual(cached.call_args_list[2].args[3]["from"], PREV)
            compare = result["sentiment"]["prev_compare"]
            self.assertIsNotNone(compare)
            self.assertEqual(compare["prev_total"], 2)
            self.assertEqual(compare["health_score_delta"], 50.0)
            self.assertEqual(compare["period_from"], PREV)


class DatasetStateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.u = Upstream(Path(self.tmp.name))
        self.u.mirror = DataMirror(self.u)
        self.m = self.u.mirror
        self.tenant = self.u.owner

    def test_fresh_brand_is_not_synced(self):
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "history"), DATASET_NOT_SYNCED)
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "topics"), DATASET_NOT_SYNCED)
        annotated = self.m.read_annotated(self.tenant, BRAND, "topics", [])
        self.assertEqual(annotated, {"data": [], "state": DATASET_NOT_SYNCED})

    def test_synced_empty_is_distinguishable_from_missing(self):
        self.u.put(self.tenant, BRAND, "mirror:topics", [])
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "topics"), DATASET_SYNCED_EMPTY)
        self.u.put(self.tenant, BRAND, "mirror:history", {"trend": [], "ranks": [], "competitors": [], "from": PREV, "to": DAY})
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "history"), DATASET_SYNCED_EMPTY)
        self.u.put(self.tenant, BRAND, "mirror:history", {"trend": [{"date": DAY}], "ranks": [], "competitors": []})
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "history"), DATASET_SYNCED_WITH_DATA)
        self.u.put(self.tenant, "", "mirror:platforms", {"platforms": []})
        self.assertEqual(self.m.dataset_state(self.tenant, "", "platforms"), DATASET_SYNCED_EMPTY)
        annotated = self.m.read_annotated(self.tenant, BRAND, "topics", [])
        self.assertEqual(annotated, {"data": [], "state": DATASET_SYNCED_EMPTY})

    def test_mentions_checkpoint_marks_completed_sync(self):
        self.u.put(self.tenant, BRAND, "mirror:mentions", [])
        self.u.put(self.tenant, BRAND, "mirror:mentions-range", {"from": PREV, "to": DAY})
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "mentions"), DATASET_SYNCED_EMPTY)
        with tempfile.TemporaryDirectory() as directory:
            other = Upstream(Path(directory))
            other.mirror = DataMirror(other)
            other.put(other.owner, BRAND, "mirror:mentions-range", {"from": PREV, "to": DAY})
            self.assertEqual(other.mirror.dataset_state(other.owner, BRAND, "mentions"), DATASET_MISSING)

    def test_completed_and_partial_sync_classify_absent_datasets(self):
        self.u.put(self.tenant, BRAND, "mirror:status", {"state": "ready", "synced_at": "2026-12-07T00:00:00+00:00", "error": ""})
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "topics"), DATASET_MISSING)
        self.u.put(self.tenant, BRAND, "mirror:status", {"state": "partial", "synced_at": "2026-12-07T00:00:00+00:00", "error": "x"})
        self.assertEqual(self.m.dataset_state(self.tenant, BRAND, "topics"), DATASET_PARTIAL)

    def test_bundle_exposes_dataset_states_and_empty_sentiment_stays_missing(self):
        self.u.put(self.tenant, BRAND, "mirror:history", {"trend": [{"date": DAY, "platform": "doubao", "snapshot_count": 1}], "ranks": [], "competitors": []})
        self.u.put(self.tenant, BRAND, "mirror:mentions", [])
        self.u.put(self.tenant, BRAND, "mirror:mentions-range", {"from": DAY, "to": DAY})
        result = self.m.bundle(self.tenant, BRAND, 7, "", "", "sentiment")
        self.assertEqual(result["dataset_states"], {"history": DATASET_SYNCED_WITH_DATA, "mentions": DATASET_SYNCED_EMPTY})
        self.assertEqual(result["sentiment"]["total"]["total"], 0)
        self.assertIsNone(result["sentiment"]["positive_ratio"])
        self.assertIsNone(result["sentiment"]["health_score"])


if __name__ == "__main__":
    unittest.main()
