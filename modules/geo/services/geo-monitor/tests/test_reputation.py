import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT / "services" / "monitor-service"))
from monitor_service.reputation import topic_sentiment
from monitor_service.unicorn import Upstream, platform_key


class ReputationTests(unittest.TestCase):
    def test_selected_topic_uses_complete_annotation_counts_and_keeps_platform_scores_separate(self):
        overview={"total":{"positive":99,"neutral":0,"negative":0,"total":99},"by_topic":[{"topic_id":"t","keyword":"问题","avg_score":0.65}],"heatmap":{"topics":[{"topic_id":"t","keyword":"问题"}],"cells":[{"topic_id":"t","platform":"doubao","total":2,"avg_score":0.65}]},"keyword_cloud":[{"word":"很差","weight":99,"sentiment":"negative"}]}
        rows=[{"platform":"doubao-app","snapshot_date":"2026-11-26","sentiment":"positive","context_snippet":"很差"},{"platform":"doubao","snapshot_date":"2026-11-27","sentiment":"neutral","context_snippet":"上下文"}]
        result=topic_sentiment(overview,rows,"t",platform_key)
        self.assertEqual(result["total"],{"positive":1,"neutral":1,"negative":0,"total":2})
        self.assertEqual(result["health_score"],75)
        self.assertEqual(result["by_platform"][0]["avg_score"],0.65)
        self.assertEqual(len(result["trend"]),2)
        self.assertEqual(result["keyword_cloud"],[{"word":"很差","weight":1,"sentiment":"positive"}])
        self.assertIsNone(result["prev_compare"])
        self.assertEqual(overview["total"]["total"],99)

    def test_topic_aggregation_reads_beyond_the_first_page(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream=Upstream(Path(directory))
            item={"platform":"doubao","snapshot_date":"2026-11-26","sentiment":"positive"}
            with patch.object(upstream,"cached",side_effect=[({},1),({"items":[item]*100,"total":101},1),({"items":[item],"total":101},1)]) as cached:
                result=upstream.bundle("tracker-local","brand",7,"doubao-app","topic","sentiment")
            self.assertEqual(cached.call_count,3)
            self.assertEqual(cached.call_args_list[2].args[3]["page"],2)
            self.assertEqual(result["sentiment"]["total"]["positive"],101)
            self.assertEqual(result["sentiment"]["health_score"],100)

    def test_incomplete_or_excessive_topic_records_do_not_return_unfiltered_statistics(self):
        for page in ({"items":[],"total":1},{"items":[],"total":5001}):
            with tempfile.TemporaryDirectory() as directory:
                upstream=Upstream(Path(directory))
                with patch.object(upstream,"cached",side_effect=[({"health_score":99},1),(page,1)]):
                    result=upstream.bundle("tracker-local","brand",7,"","topic","sentiment")
                self.assertIn("sentiment",result["errors"])
                self.assertNotIn("sentiment",result)

    def test_empty_topic_does_not_turn_into_neutral_fifty(self):
        result=topic_sentiment({},[],"topic",platform_key)
        self.assertIsNone(result["health_score"])
        self.assertEqual(result["health_label"],"暂无数据")


if __name__ == "__main__": unittest.main()
