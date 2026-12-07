"""Dashboard HTML downloads use only an owned job's saved results; no worker is started."""
from contextlib import closing
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "monitor-service"))
from monitor_service import config
from monitor_service.store import JobStore


class DownloadTests(unittest.TestCase):
    def test_owned_historical_results_and_missing_or_corrupt_files(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(config, "DB_PATH", Path(tmp) / "test.db"):
            from monitor_service import main
            store = JobStore(config.DB_PATH)
            job = store.create(tenant_id="one", user_id="owner", config={"brand": "测试", "questions": ["Q"]})
            job_id = job["id"]
            store.finish(job_id, status="failed", report_dir=tmp)
            url = f"/api/jobs/{job_id}/dashboard"
            with patch.object(main, "store", store), closing(TestClient(main.app)) as client:
                with patch.object(config, "MONITOR_LOCAL_ACCESS", False):
                    self.assertEqual(client.get(url + "/download").status_code, 401)
                with patch.object(main, "_user_claims", return_value={"tenant_id": "two"}):
                    self.assertEqual(client.get(url + "/download").status_code, 404)
                with patch.object(main, "_user_claims", return_value={"tenant_id": "one"}):
                    self.assertEqual(client.get(url + "/download").status_code, 404)
                    results = Path(tmp) / "results.json"
                    results.write_text("{", encoding="utf-8")
                    invalid = client.get(url + "/download")
                    self.assertEqual(invalid.status_code, 422)
                    self.assertNotIn("content-disposition", invalid.headers)
                    results.write_text(json.dumps({"brand": "测试", "results": [], "total_questions": 1}), encoding="utf-8")
                    info = client.get(f"/api/jobs/{job_id}").json()
                    self.assertTrue(info["results_ready"] and info["dashboard_ready"])
                    self.assertFalse(info["report_ready"])
                    output = client.get(url + "/download")
                    self.assertEqual(output.status_code, 200)
                    self.assertEqual(output.headers["content-disposition"], f'attachment; filename="GEO-{job_id}.html"')
                    self.assertIn("测试 · GEO 检测报告", output.text)
                    self.assertIn("已中断", output.text)
                    self.assertEqual(output.content, client.get(url).content)


if __name__ == "__main__":
    unittest.main()
