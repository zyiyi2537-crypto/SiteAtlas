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


if __name__ == "__main__":
    unittest.main()
