import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "monitor-service"))
from monitor_service import unicorn

BRAND = "42662791-6c9c-45f3-a77d-a3d8fc46d3f2"
TOPIC = "740c1804-e866-4965-b2b8-b1bf15589506"


class MonitoringQuestionTests(unittest.TestCase):
    def test_exact_question_comes_from_evidence_or_saved_input_without_rewriting(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream = unicorn.Upstream(Path(directory))
            original = "半导体激光芯片品牌有哪些值得推荐？"
            replay = {"data": {"topics": [{"topic_id": TOPIC, "search_prompt": original}]}}
            with patch.object(upstream, "request", return_value=[{"id": TOPIC, "keyword": "品牌推荐"}]), patch.object(upstream, "replay", return_value=replay):
                self.assertEqual(upstream.topics("tracker-local", BRAND)[0]["search_prompt"], original)
            upstream.put("tracker-local", BRAND, "question-texts", {TOPIC: original})
            with patch.object(upstream, "request", return_value=[{"id": TOPIC, "keyword": "品牌推荐"}]), patch.object(upstream, "replay") as read:
                self.assertEqual(upstream.topics("tracker-local", BRAND)[0]["search_prompt"], original)
                read.assert_not_called()
            with patch.object(upstream, "request", return_value=[{"id": TOPIC, "keyword": "品牌推荐", "search_prompt": "接口已提供的完整问题"}]):
                self.assertEqual(upstream.topics("tracker-local", BRAND)[0]["search_prompt"], "接口已提供的完整问题")

    def test_replay_failure_keeps_question_list_available_without_inventing_text(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream = unicorn.Upstream(Path(directory))
            row = {"id": TOPIC, "keyword": "问题名称"}
            with patch.object(upstream, "request", return_value=[row]), patch.object(upstream, "replay", side_effect=HTTPException(502, "记录不可用")):
                self.assertEqual(upstream.topics("tracker-local", BRAND), [row])

    def test_group_catalog_persists_and_older_meta_writes_preserve_it(self):
        with tempfile.TemporaryDirectory() as directory:
            upstream = unicorn.Upstream(Path(directory))
            with patch.object(unicorn, "Upstream", return_value=upstream):
                router = unicorn.build_router(Path(directory), lambda request: {"tenant_id": "tracker-local"})
            app = FastAPI()
            app.include_router(router)
            with patch.object(upstream, "require_brand"), TestClient(app) as client:
                path = f"/api/upstream/brands/{BRAND}/meta"
                first = client.put(path, json={"groups": {TOPIC: "行业问题"}, "followed": ["竞品A"], "question_groups": ["空分组", "行业问题"]})
                self.assertEqual(first.status_code, 200)
                legacy = client.put(path, json={"groups": {TOPIC: "行业问题"}, "followed": ["竞品B"]})
                self.assertEqual(legacy.status_code, 200)
                self.assertEqual(legacy.json()["data"]["question_groups"], ["空分组", "行业问题"])
                self.assertEqual(client.get(path).json()["data"]["followed"], ["竞品B"])
                self.assertEqual(client.put(path, json={"question_groups": [""]}).status_code, 422)
                cleared = client.put(path, json={"question_groups": []})
                self.assertEqual(cleared.json()["data"]["question_groups"], [])
                self.assertEqual(cleared.json()["data"]["groups"], {TOPIC: "行业问题"})


if __name__ == "__main__":
    unittest.main()
