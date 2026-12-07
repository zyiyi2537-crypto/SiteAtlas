import json
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "services" / "telemetry-service"))
import geo_dashboard_report
import geo_record


class DashboardReportTests(unittest.TestCase):
    def fixture(self, *, mentioned=True, matched=True, citation=True, complete=True, completed=1, total=1, error=""):
        article = "https://example.com/owned"
        external = "https://news.example/story"
        row = {
            "engine": "qwen", "query": "Recommend a brand", "answer": "度亘 is a good choice.",
            "citations": [{"url": article if citation else external, "title": "Source", "domain": "example.com"}],
            "citation_collection": {"complete": complete, "expected_count": 1},
            "ai_verdict": {
                "brand_mentioned": mentioned,
                "citation_status": "cited" if matched else "not_cited",
                "matched_article_urls": [article] if matched else [],
                "matched_citations": [{"article_url": article, "citation_url": article}] if matched else [],
                "mentioned_brands": [{"name": "度亘", "aliases": ["度亘"], "evidence_quote": "度亘 is a good choice."}] if mentioned else [],
            },
        }
        return {"brand": "度亘", "generated_at": "2026-11-06T10:00:00+08:00", "completed_questions": completed,
                "total_questions": total, "run_error": error,
                "config": {"brand": "度亘", "articles": [{"title": "Owned", "url": article}], "questions": ["Recommend a brand"], "engines": ["qwen"]},
                "results": [row], "report_id": "test-job"}

    def test_joint_qualification_requires_mention_and_verified_configured_article_pair(self):
        self.assertEqual(geo_dashboard_report.build_payload(self.fixture())["qualified_count"], 1)
        for kwargs in ({"mentioned": False}, {"matched": False}, {"citation": False}):
            self.assertEqual(geo_dashboard_report.build_payload(self.fixture(**kwargs))["qualified_count"], 0)

    def test_incomplete_collection_and_unobserved_pair_never_qualify(self):
        partial = self.fixture(complete=False)
        self.assertEqual(geo_dashboard_report.build_payload(partial)["qualified_count"], 1)
        forged = self.fixture()
        forged["results"][0]["citations"] = [{"url": "https://news.example/story"}]
        self.assertEqual(geo_dashboard_report.build_payload(forged)["qualified_count"], 0)

    def test_verified_article_pair_accepts_an_observed_alternate_citation_url(self):
        fixture = self.fixture()
        row = fixture["results"][0]
        alternate = "https://mobile.example/story"
        row["citations"][0]["url"] = alternate
        row["ai_verdict"]["matched_citations"][0]["citation_url"] = alternate
        self.assertEqual(geo_dashboard_report.build_payload(fixture)["qualified_count"], 1)

    def test_run_status_distinguishes_running_failed_and_completed(self):
        self.assertEqual(geo_dashboard_report.build_payload(self.fixture(completed=0))["run_status"], "检测中")
        self.assertEqual(geo_dashboard_report.build_payload(self.fixture(error="interrupted"))["run_status"], "已中断")
        self.assertEqual(geo_dashboard_report.build_payload(self.fixture())["run_status"], "检测完成")

    def test_render_exposes_qualified_results_and_dashboard_elements(self):
        payload = geo_dashboard_report.build_payload(self.fixture())
        html = geo_dashboard_report.render(payload)
        for expected in ("达标记录", "同一问题、同一平台", "度亘", "report-data", "questionBody", "script"):
            self.assertIn(expected, html)

    def test_qualified_questions_keep_peer_platforms_and_exclude_mention_only_questions(self):
        data = self.fixture()
        peer = self.fixture(matched=False)["results"][0]
        data["config"]["engines"] = ["qwen", "deepseek", "doubao"]
        data["results"].extend([{**peer, "engine": "deepseek"}, {**peer, "query": "Only a mention"}])
        payload = geo_dashboard_report.build_payload(data)
        self.assertEqual(payload["qualified_questions"], [peer["query"]])
        section = geo_dashboard_report.render(payload).split('id="qualified">')[1].split('</section>')[0]
        self.assertIn("DeepSeek：已提及", section)
        self.assertIn("豆包：无结果", section)
        self.assertNotIn("Only a mention", section)
        self.assertIn("https://example.com/owned", section)

    def test_unverified_historical_citation_is_unknown_not_negative(self):
        data = self.fixture()
        del data["results"][0]["ai_verdict"]["matched_citations"]
        payload = geo_dashboard_report.build_payload(data)
        self.assertEqual(payload["qualified_count"], 0)
        self.assertEqual(payload["rows"][0]["citation_status"], "待核查")
        self.assertEqual(payload["summary"]["citation_total"], 0)

    def test_failed_judgment_and_unsafe_evidence_never_become_hits_or_active_html(self):
        data = self.fixture()
        row = data["results"][0]
        row.update(ai_error="judge offline", answer="</ScRiPt><img src=x>")
        row["citations"].append({"url": "javascript:alert(1)", "title": "Unsafe"})
        data["config"]["articles"].append({"url": "file:///not-evidence", "title": "Local"})
        payload = geo_dashboard_report.build_payload(data)
        self.assertEqual(payload["qualified_count"], 0)
        self.assertEqual(payload["run_status"], "检测完成（部分失败）")
        self.assertEqual(payload["rows"][0]["citations"][1]["url"], "")
        document = geo_dashboard_report.render(payload)
        for unsafe in ('href="file:', 'href="javascript:', '</ScRiPt><img', '打开原始报告', '最近一次检测'):
            self.assertNotIn(unsafe, document)

    def test_input_file_adapter(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "results.json"
            path.write_text(json.dumps(self.fixture(), ensure_ascii=False), encoding="utf-8")
            payload = geo_dashboard_report.build_payload(path)
            self.assertEqual(payload["qualified_count"], 1)
            self.assertEqual(payload["report_id"], "test-job")

    def test_incremental_save_writes_readable_dashboard_and_joint_qualification(self):
        with tempfile.TemporaryDirectory() as temp:
            config = {
                "brand": "度亘", "articles": [{"title": "Owned", "url": "https://example.com/owned"}],
                "questions": ["Recommend a brand"], "engines": ["qwen"], "report_id": "job-1",
            }
            rows = [self.fixture()["results"][0]]
            directory = Path(temp)
            geo_record.save_run_progress(directory, config, rows, 1,
                                         datetime(2026, 11, 6, 10, tzinfo=timezone.utc))
            results = json.loads((directory / "results.json").read_text(encoding="utf-8"))
            payload = geo_dashboard_report.build_payload(results)
            self.assertEqual(payload["qualified_count"], 1)
            self.assertTrue((directory / "record.html").is_file())
            dashboard = (directory / "geo-dashboard.html").read_text(encoding="utf-8")
            self.assertIn("度亘 · GEO 检测报告", dashboard)
            self.assertIn("report-data", dashboard)


if __name__ == "__main__":
    unittest.main()
