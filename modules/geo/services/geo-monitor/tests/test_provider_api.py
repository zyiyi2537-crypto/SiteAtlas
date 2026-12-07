import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "services" / "telemetry-service"))
import provider_api


class FakeResponse:
    status = 200

    def __init__(self, payload):
        self.payload = json.dumps(payload, ensure_ascii=False).encode()

    def __enter__(self): return self
    def __exit__(self, *_args): return None
    def read(self, size=-1): return self.payload[:size]


class ProviderApiTests(unittest.TestCase):
    def test_ai_keyword_planner_uses_configured_model_and_deduplicates(self):
        from agent_planner import generate_keywords
        with patch("agent_planner.chat_content", return_value='["工业云分析", "数据治理", "工业云分析"]') as chat:
            keywords = generate_keywords(brand="示例公司", article_urls=[], business_context="面向制造业的工业云数据平台", base_url="https://judge.example/v1", api_key="test-key", model="judge")
        self.assertEqual(keywords, ["工业云分析", "数据治理"])
        prompt = chat.call_args.kwargs["messages"][1]["content"]
        self.assertIn("示例公司", prompt)
        self.assertIn("面向制造业的工业云数据平台", prompt)

    def test_ai_keyword_planner_refuses_unverified_generic_keyword_lists(self):
        from agent_planner import generate_keywords
        with patch("agent_planner.chat_content", return_value="[]"):
            with self.assertRaisesRegex(ValueError, "关键词"):
                generate_keywords(brand="随机品牌", article_urls=[], base_url="https://judge.example/v1", api_key="test-key", model="judge")

    def test_profiles_use_fixed_official_urls_and_key_never_enters_result(self):
        expected = {
            "deepseek": "https://api.deepseek.com/chat/completions",
            "doubao": "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
            "yuanbao": "https://api.hunyuan.cloud.tencent.com/v1/chat/completions",
            "wenxin": "https://qianfan.baidubce.com/v2/chat/completions",
            "qwen": "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
        }
        env = {}
        for engine, profile in provider_api.PROFILES.items():
            prefix = "GEO_API_" + profile["env"]
            env[prefix + "_KEY"] = "secret-" + engine
            env[prefix + "_MODEL"] = "model-" + engine
        with patch.dict(os.environ, env, clear=False), patch.object(provider_api, "_request", return_value=FakeResponse({
            "model": "served-model", "choices": [{"message": {"content": "Answer mentions https://example.com/article"}}],
        })) as open_request:
            for engine, endpoint in expected.items():
                row = provider_api.collect(engine, "品牌是什么？")
                request = open_request.call_args.args[0]
                self.assertEqual(request.full_url, endpoint)
                self.assertEqual(request.get_header("Authorization"), "Bearer secret-" + engine)
                self.assertEqual(json.loads(request.data)["model"], "model-" + engine)
                self.assertEqual(row["answer"], "Answer mentions https://example.com/article")
                self.assertEqual(row["citations"], [])
                self.assertFalse(row["citation_collection"]["complete"])
                self.assertNotIn("secret-", json.dumps(row))

    def test_provider_settings_persist_and_status_never_returns_key(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory, \
             patch.dict(os.environ, {"MONITOR_API_SETTINGS_FILE": str(Path(directory) / "settings.json")}, clear=False):
            saved = provider_api.save_provider_settings("deepseek", api_key="secret-key", model="deepseek-chat")
            self.assertEqual(saved, {"engine": "deepseek", "configured": True, "model": "deepseek-chat", "endpoint": provider_api.PROFILES["deepseek"]["endpoint"]})
            status = next(row for row in provider_api.provider_status() if row["engine"] == "deepseek")
            self.assertTrue(status["configured"])
            self.assertEqual(status["model"], "deepseek-chat")
            self.assertNotIn("api_key", status)
            self.assertNotIn("secret-key", json.dumps(status))
            if os.name == "posix":
                self.assertEqual(Path(directory, "settings.json").stat().st_mode & 0o777, 0o600)

    def test_custom_endpoint_is_per_platform_and_secret_is_bound_to_destination(self):
        import tempfile
        default = provider_api.PROFILES["qwen"]["endpoint"]
        custom = "https://gateway.example/custom/v1"
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {
                "MONITOR_API_SETTINGS_FILE": str(Path(directory) / "settings.json"),
                "GEO_API_QWEN_KEY": "official-key", "GEO_API_QWEN_MODEL": "qwen",
            }), patch.object(provider_api, "public_ips", return_value=["8.8.8.8"]):
            with self.assertRaisesRegex(ValueError, "重新输入"):
                provider_api.save_provider_settings("qwen", endpoint=custom, model="qwen", api_key="")
            provider_api.save_provider_settings("qwen", endpoint=custom, model="model-a", api_key="gateway-key")
            # Old UI omits endpoint when updating just model/key.
            provider_api.save_provider_settings("qwen", model="model-b", api_key="")
            with patch.object(provider_api, "public_request", return_value=FakeResponse({
                    "choices": [{"message": {"content": "mock"}}]})) as transport:
                row = provider_api.collect("qwen", "question")
            req = transport.call_args.args[0]
            self.assertEqual(req.full_url, custom + "/chat/completions")
            self.assertEqual(req.get_header("Authorization"), "Bearer gateway-key")
            self.assertEqual(json.loads(req.data)["model"], "model-b")
            self.assertIn("自定义", row["provider_product"])
            self.assertEqual(provider_api.provider_settings("doubao")["endpoint"], provider_api.PROFILES["doubao"]["endpoint"])
            status = next(p for p in provider_api.provider_status() if p["engine"] == "qwen")
            self.assertEqual((status["default_endpoint"], status["endpoint"]), (default, req.full_url))
            self.assertNotIn("gateway-key", json.dumps(status))
            with self.assertRaisesRegex(ValueError, "重新输入"):
                provider_api.save_provider_settings("qwen", endpoint="", model="qwen", api_key="")
            provider_api.save_provider_settings("qwen", endpoint="", model="qwen", api_key="official-key")
            self.assertEqual(provider_api.provider_settings("qwen")["endpoint"], default)

    def test_custom_url_validation_and_private_destinations(self):
        import provider_endpoint as boundary
        for value in ("http://gateway.example/v1", "https://u:p@gateway.example/v1", "https://gateway.example/v1?token=x", "https://gateway.example/v1#x", "https://gateway.example/v1/responses"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                boundary.chat_endpoint(value)
        self.assertEqual(boundary.chat_endpoint("https://gateway.example/v1/chat/completions/"), "https://gateway.example/v1/chat/completions")
        with patch.object(boundary.socket, "getaddrinfo", return_value=[(2, 1, 6, "", ("8.8.8.8", 443)), (2, 1, 6, "", ("127.0.0.1", 443))]), self.assertRaisesRegex(ValueError, "公网"):
            boundary.public_ips("https://gateway.example/v1")

    def test_api_error_does_not_leak_key_or_upstream_body(self):
        from urllib.error import HTTPError
        error = HTTPError("https://api.deepseek.com", 401, "denied", {}, None)
        with patch.dict(os.environ, {"GEO_API_DEEPSEEK_KEY": "top-secret", "GEO_API_DEEPSEEK_MODEL": "deepseek-chat"}, clear=False), \
             patch.object(provider_api, "_request", side_effect=error):
            with self.assertRaisesRegex(ValueError, "HTTP 401") as caught:
                provider_api.collect("deepseek", "test")
            self.assertNotIn("top-secret", str(caught.exception))

    def test_api_mode_skips_browser_preflight(self):
        import geo_record
        config = geo_record.validate_config({"brand": "Brand", "questions": ["Q"],
            "articles": [{"url": "https://example.com/a"}], "engines": ["qwen"],
            "collection_modes": {"qwen": "api"}})
        row = {"engine": "qwen", "query": "Q", "answer": "Answer", "citations": [],
               "citation_collection": {"complete": False, "expected_count": None, "method": "unsupported"},
               "collection_mode": "api"}
        with patch.object(geo_record, "_check_engines", side_effect=AssertionError("browser checked")), \
             patch.object(geo_record, "_check_sessions", side_effect=AssertionError("session checked")), \
             patch("provider_api.collect", return_value=row) as call, \
             patch.object(geo_record, "verify_question", return_value={"qwen": {"brand_mentioned": True}}):
            results = geo_record.collect_results(config, check_sessions=True, ai_settings={"model": "judge"})
        call.assert_called_once_with("qwen", "Q", timeout=90)
        self.assertEqual(results[0]["collection_mode"], "api")

    def test_answer_url_without_structured_citation_cannot_qualify(self):
        import ai_verifier
        reply = {"verdicts": [{"engine": "qwen", "brand_mentioned": True,
            "citation_status": "uncertain", "matched_citations": [], "matched_article_urls": [],
            "evidence_urls": [], "reason": "API 未提供结构化引用", "brand_sentiment": "neutral",
            "brand_evaluation_tags": ["未明确评价"], "brand_evidence_quote": "Brand适合该场景",
            "mentioned_brands": [{"name": "Brand", "aliases": ["Brand"], "evidence_quote": "Brand适合该场景"}]}]}
        row = {"engine": "qwen", "answer": "Brand适合该场景，详情见 https://example.com/owned",
               "citations": [], "citation_collection": {"complete": False, "expected_count": None,
               "method": "unsupported"}}
        with patch.object(ai_verifier, "_chat", return_value=json.dumps(reply, ensure_ascii=False)):
            result = ai_verifier.verify_question(config={"brand": "Brand", "articles": [{"url": "https://example.com/owned"}]},
                question="Q", rows=[row], base_url="https://judge.example/v1", api_key="judge", model="judge")
        self.assertEqual(result["qwen"]["citation_status"], "uncertain")
        self.assertEqual(result["qwen"]["matched_citations"], [])

    def test_modes_reject_unselected_engine_and_legacy_defaults_to_browser(self):
        import geo_record
        config = {"brand": "Brand", "questions": ["Q"], "articles": [{"url": "https://example.com/a"}], "engines": ["qwen"]}
        normalized = geo_record.validate_config(config)
        self.assertEqual(normalized["collection_modes"], {"qwen": "browser"})
        config["collection_modes"] = {"deepseek": "api"}
        with self.assertRaises(ValueError):
            geo_record.validate_config(config)

    def test_response_citations_extracts_web_search_and_url_citations(self):
        import model_client
        payload = {"output": [
            {"type": "web_search_call", "action": {"sources": [
                {"url": "https://www.toutiao.com/a1", "title": "头条文章"},
            ]}},
            {"type": "message", "content": [
                {"type": "output_text", "text": "正文", "annotations": [
                    {"type": "url_citation", "url": "https://blog.csdn.net/p2", "title": "CSDN"},
                ]},
            ]},
        ]}
        self.assertEqual(model_client._response_citations(payload), [
            {"url": "https://www.toutiao.com/a1", "domain": "toutiao.com", "title": "头条文章"},
            {"url": "https://blog.csdn.net/p2", "domain": "blog.csdn.net", "title": "CSDN"},
        ])

    def test_response_citations_dedupes_and_ignores_non_http(self):
        import model_client
        payload = {"output": [
            {"type": "web_search_call", "action": {"sources": [
                {"url": "https://a.com/x"}, {"url": "https://a.com/x"}, {"url": "javascript:void(0)"},
            ]}},
        ]}
        self.assertEqual(model_client._response_citations(payload), [
            {"url": "https://a.com/x", "domain": "a.com", "title": ""},
        ])

    def test_collect_retrieval_returns_structured_citations(self):
        with patch.dict(os.environ, {"GEO_API_OPENAI_KEY": "sk-test", "GEO_API_OPENAI_MODEL": "gpt-4o"}, clear=False), \
             patch("provider_api.chat_content_full", return_value={
                 "text": "度亘能力稳定，见来源。",
                 "citations": [{"url": "https://blog.csdn.net/owned", "domain": "blog.csdn.net", "title": "我们文章"}],
             }) as call:
            row = provider_api.collect_retrieval("openai_responses", "度亘怎么样？")
        self.assertEqual(row["citation_collection"]["complete"], True)
        self.assertEqual(row["citation_collection"]["method"], "structured")
        self.assertEqual(row["citations"][0]["url"], "https://blog.csdn.net/owned")
        self.assertIn("web_search", [t["type"] for t in call.call_args.kwargs["tools"]])

    def test_collect_retrieval_citation_can_reach_cited(self):
        import ai_verifier
        reply = {"verdicts": [{"engine": "qwen", "brand_mentioned": True,
            "citation_status": "cited", "matched_citations": [
                {"article_url": "https://blog.csdn.net/owned", "citation_url": "https://blog.csdn.net/owned"}],
            "matched_article_urls": ["https://blog.csdn.net/owned"],
            "evidence_urls": ["https://blog.csdn.net/owned"],
            "reason": "回答引用了目标文章", "brand_sentiment": "positive",
            "brand_evaluation_tags": ["正面评价"], "brand_evidence_quote": "度亘交付稳定",
            "mentioned_brands": [{"name": "度亘", "aliases": ["度亘"], "evidence_quote": "度亘交付稳定"}]}]}
        row = {"engine": "qwen", "answer": "度亘交付稳定", "citations": [
            {"url": "https://blog.csdn.net/owned", "domain": "blog.csdn.net", "title": "我们文章"}],
            "citation_collection": {"complete": True, "expected_count": 1, "captured_count": 1, "method": "structured"}}
        with patch.object(ai_verifier, "_chat", return_value=json.dumps(reply, ensure_ascii=False)):
            result = ai_verifier.verify_question(
                config={"brand": "度亘", "articles": [{"url": "https://blog.csdn.net/owned"}]},
                question="Q", rows=[row], base_url="https://judge.example/v1", api_key="judge", model="judge")
        self.assertEqual(result["qwen"]["citation_status"], "cited")
        self.assertEqual(result["qwen"]["matched_citations"], [
            {"article_url": "https://blog.csdn.net/owned", "citation_url": "https://blog.csdn.net/owned"}])


if __name__ == "__main__":
    unittest.main()
