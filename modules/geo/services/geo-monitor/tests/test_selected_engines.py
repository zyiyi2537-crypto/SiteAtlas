"""Offline regression checks for selected-platform queued monitoring."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import geo_record


class SelectedEnginesTests(unittest.TestCase):
    def config(self, **extra):
        return geo_record.validate_config({"brand": "Brand", "questions": ["Recommend"],
            "articles": [{"url": "https://example.com/article"}], **extra})

    def test_defaults_and_validation(self):
        self.assertEqual(self.config()["engines"], list(geo_record.ENGINES))
        self.assertEqual(self.config(engines=["qwen", "qwen"])["engines"], ["qwen"])
        for engines in ([], ["chatgpt"], "qwen", [[]]):
            with self.assertRaises(ValueError):
                self.config(engines=engines)

    def test_only_selected_engine_is_queried_and_judged(self):
        config = self.config(engines=["qwen"])
        row = {"engine": "qwen", "query": "Recommend", "answer": "Answer", "citations": [], "error": None}
        with patch.object(geo_record, "_check_engines") as ready, patch.object(geo_record, "_check_sessions", return_value=[{"engine": "qwen"}]), patch.object(geo_record, "session_ready", return_value=True), patch.object(geo_record, "_search_one", return_value=row) as search, patch.object(geo_record, "verify_question", return_value={"qwen": {"brand_mentioned": True}}) as judge:
            rows = geo_record.collect_results(config, ai_settings={"model": "judge"})
        ready.assert_called_once_with(geo_record.DEFAULT_BASE_URL, ["qwen"])
        self.assertEqual(search.call_count, 1)
        self.assertEqual(search.call_args.args[1], "qwen")
        self.assertEqual(judge.call_count, 1)
        self.assertTrue(rows[0]["ai_verdict"]["brand_mentioned"])

    def test_subset_report_has_only_selected_platform_and_denominator(self):
        from app.qualified_report import build_report, render_html
        config = self.config(engines=["qwen"])
        rows = [{"engine": "qwen", "query": "Recommend", "answer": "Answer", "citations": [],
                 "citation_collection": {"complete": True, "expected_count": 0},
                 "ai_verdict": {"brand_mentioned": False, "citation_status": "not_cited",
                                "matched_article_urls": [], "evidence_urls": [], "matched_citations": []}}]
        report = build_report(config, rows)
        self.assertIn("1/1 个平台", report)
        self.assertIn("1/1 |", report)
        self.assertNotIn("检测仍在进行", report)
        self.assertNotIn("豆包", report)
        self.assertNotIn("DeepSeek", report)
        rendered = render_html(report, config=config, results=rows)
        self.assertIn("千问", rendered)
        self.assertNotIn("豆包", rendered)
        self.assertNotIn("DeepSeek", rendered)

    def test_mixed_mode_only_checks_browser_engines(self):
        config = self.config(engines=["qwen", "deepseek"], collection_modes={"qwen": "api", "deepseek": "browser"})
        browser_row = {"engine": "deepseek", "query": "Recommend", "answer": "Browser answer", "citations": [], "error": None}
        api_row = {"engine": "qwen", "query": "Recommend", "answer": "API answer", "citations": [], "error": None, "collection_mode": "api"}
        with patch.object(geo_record, "_check_engines") as ready, patch.object(geo_record, "_check_sessions", return_value=[{"engine": "deepseek", "status": "ok"}]) as sessions, patch.object(geo_record, "session_ready", return_value=True), patch.object(geo_record, "_search_one", return_value=browser_row) as search, patch("provider_api.collect", return_value=api_row):
            rows = geo_record.collect_results(config)
        ready.assert_called_once_with(geo_record.DEFAULT_BASE_URL, ["deepseek"])
        sessions.assert_called_once_with(geo_record.DEFAULT_BASE_URL)
        search.assert_called_once()
        self.assertEqual({row["collection_mode"] for row in rows}, {"api", "browser"})

    def test_unselected_missing_login_does_not_block(self):
        config = self.config(engines=["qwen"])
        with patch.object(geo_record, "_check_engines"), patch.object(geo_record, "_check_sessions", return_value=[{"engine": "qwen", "status": "ok"}]), patch.object(geo_record, "session_ready", side_effect=lambda row: row.get("status") == "ok"), patch.object(geo_record, "_search_one", return_value={"engine": "qwen", "answer": "Answer"}):
            self.assertEqual(len(geo_record.collect_results(config)), 1)


if __name__ == "__main__":
    unittest.main()
