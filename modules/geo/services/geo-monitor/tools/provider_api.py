"""Official model APIs used as an alternative GEO answer source.

These return developer API model responses, not the consumer web products.
Only structured citations returned by an API are accepted as citation evidence.
"""
from __future__ import annotations

import json
from http.client import HTTPException
from threading import Lock
import os
import tempfile
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

try:
    from provider_endpoint import chat_endpoint, public_ips, public_request
    from model_client import chat_content_full
except ImportError:  # pragma: no cover - relative import fallback
    from .provider_endpoint import chat_endpoint, public_ips, public_request
    from .model_client import chat_content_full


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


def _request(request: Request, timeout: float):
    return build_opener(_NoRedirect).open(request, timeout=timeout)


PROFILES = {
    "deepseek": {"label": "DeepSeek API", "endpoint": "https://api.deepseek.com/chat/completions", "env": "DEEPSEEK"},
    "doubao": {"label": "火山方舟（豆包模型）", "endpoint": "https://ark.cn-beijing.volces.com/api/v3/chat/completions", "env": "DOUBAO"},
    "yuanbao": {"label": "腾讯混元 API（非元宝网页）", "endpoint": "https://api.hunyuan.cloud.tencent.com/v1/chat/completions", "env": "YUANBAO"},
    "wenxin": {"label": "百度千帆（文心模型）", "endpoint": "https://qianfan.baidubce.com/v2/chat/completions", "env": "WENXIN"},
    "qwen": {"label": "阿里云百炼（通义千问）", "endpoint": "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", "env": "QWEN"},
}

# Retrieval-capable APIs that return structured citations alongside the answer.
# These are the only API paths that can satisfy "引用来自我们文章".
RETRIEVAL_PROFILES = {
    "openai_responses": {
        "label": "OpenAI Responses（web_search）",
        "endpoint": "https://api.openai.com/v1",
        "env": "OPENAI",
        "wire_api": "responses",
        "default_model": "gpt-4o",
    },
}

WEB_SEARCH_TOOL = [{
    "type": "web_search",
}]


def _citations_from_full(result: dict) -> list[dict[str, str]]:
    citations = result.get("citations") or []
    return [{"url": c["url"], "domain": c.get("domain", ""), "title": c.get("title", "")}
            for c in citations if isinstance(c, dict) and c.get("url")]


def _settings_path() -> Path:
    configured = os.environ.get("MONITOR_API_SETTINGS_FILE", "").strip()
    if configured:
        return Path(configured)
    data_dir = os.environ.get("MONITOR_DATA_DIR", "").strip()
    if data_dir:
        return Path(data_dir) / "provider-api-settings.json"
    return Path(__file__).resolve().parents[1] / "services" / "monitor-service" / "data" / "provider-api-settings.json"


def _saved_settings() -> dict[str, dict[str, str]]:
    try:
        payload = json.loads(_settings_path().read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            return {engine: {key: str(value.get(key) or "") for key in ("api_key", "model", "endpoint")}
                    for engine, value in payload.items() if engine in PROFILES and isinstance(value, dict)}
    except (OSError, ValueError, TypeError):
        pass
    return {}


def provider_settings(engine: str) -> dict[str, str]:
    if engine not in PROFILES:
        raise ValueError("未知官方 API 平台")
    prefix = "GEO_API_" + PROFILES[engine]["env"]
    env_settings = {"api_key": os.environ.get(prefix + "_KEY", "").strip(),
                    "model": os.environ.get(prefix + "_MODEL", "").strip()}
    saved = _saved_settings().get(engine, {})
    url = saved.get("endpoint") or PROFILES[engine]["endpoint"]
    return {"endpoint": url, "model": saved.get("model") or env_settings["model"],
            "api_key": saved.get("api_key") or (env_settings["api_key"] if url == PROFILES[engine]["endpoint"] else "")}


_settings_lock = Lock()


def save_provider_settings(engine: str, *, api_key: str, model: str, endpoint: str | None = None) -> dict[str, Any]:
    if engine not in PROFILES:
        raise ValueError("未知 API 平台")
    # Omitted: legacy client changing just the model/key. Empty: restore official URL.
    target = None if endpoint is None else chat_endpoint(endpoint.strip() or PROFILES[engine]["endpoint"])
    if target and target != PROFILES[engine]["endpoint"]:
        public_ips(target)
    with _settings_lock:
        return _write_settings(engine, api_key, model, target)


def _write_settings(engine: str, api_key: str, model: str, target: str | None) -> dict[str, Any]:
    if engine not in PROFILES:
        raise ValueError("未知官方 API 平台")
    api_key = api_key.strip()
    model = model.strip()
    current = provider_settings(engine)
    target = target or current["endpoint"]
    if not api_key and target != current["endpoint"]:
        raise ValueError("更改 API 地址时必须重新输入该地址的 API Key。")
    if not api_key:
        api_key = current["api_key"]
    if not model:
        model = current["model"]
    if not api_key or not model:
        raise ValueError("API Key 和模型名称均为必填")
    settings = _saved_settings()
    settings[engine] = {"api_key": api_key, "model": model, "endpoint": target}
    path = _settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix="provider-api-", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(settings, handle, ensure_ascii=False, indent=2)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp_name, 0o600)
        os.replace(temp_name, path)
        os.chmod(path, 0o600)
    finally:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass
    return {"engine": engine, "configured": True, "model": model, "endpoint": target}


def provider_status() -> list[dict[str, Any]]:
    output = []
    for engine, profile in PROFILES.items():
        settings = provider_settings(engine)
        mode = os.environ.get(f"GEO_COLLECTION_{engine.upper()}", "browser").strip().lower()
        output.append({"engine": engine, "label": profile["label"],
                       "configured": bool(settings["api_key"] and settings["model"]),
                       "model": settings["model"], "endpoint": settings["endpoint"], "default_endpoint": profile["endpoint"],
                       "default_mode": mode if mode in {"browser", "api"} else "browser"})
    return output


def collect(engine: str, query: str, *, timeout: float = 90) -> dict[str, Any]:
    profile = PROFILES.get(engine)
    if not profile:
        raise ValueError("未知官方 API 平台")
    settings = provider_settings(engine)
    if not settings["api_key"] or not settings["model"]:
        raise ValueError(f"{profile['label']} 尚未配置 API Key 和模型名")
    url = settings["endpoint"]
    custom = url != profile["endpoint"]
    label = f"{engine} 自定义 API" if custom else profile["label"]
    request = Request(chat_endpoint(url) if custom else url, data=json.dumps({
        "model": settings["model"], "messages": [{"role": "user", "content": query}],
        "stream": False,
    }, ensure_ascii=False).encode("utf-8"), method="POST", headers={
        "Accept": "application/json", "Content-Type": "application/json",
        "Authorization": f"Bearer {settings['api_key']}",
    })
    try:
        transport = public_request if custom else _request
        with transport(request, timeout=timeout) as response:
            if getattr(response, "status", 200) != 200:
                raise ValueError(f"{label} 返回 HTTP {response.status}")
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ValueError("模型 API 响应超过 2 MB")
        payload = json.loads(raw.decode("utf-8"))
        answer = payload["choices"][0]["message"]["content"]
        if not isinstance(answer, str) or not answer.strip():
            raise ValueError("模型 API 返回空回答")
        # Do not infer citations from URLs mentioned in free-form answer text.
        citations: list[dict[str, str]] = []
        return {"engine": engine, "query": query, "answer": answer.strip(), "citations": citations,
                "error": None, "collection_mode": "api", "provider_product": label,
                "requested_model": settings["model"], "returned_model": str(payload.get("model") or ""),
                "citation_collection": {"complete": False, "expected_count": None,
                                        "captured_count": 0, "method": "unsupported"}}
    except HTTPError as exc:
        # Avoid exposing response bodies or credentials in persisted job errors.
        raise ValueError(f"{label} 请求失败（HTTP {exc.code}）") from None
    except (URLError, TimeoutError, OSError, HTTPException) as exc:
        raise ValueError(f"{label} 连接失败：{type(exc).__name__}") from None
    except (UnicodeError, json.JSONDecodeError, KeyError, IndexError, TypeError) as exc:
        raise ValueError(f"{label} 返回格式无效（{type(exc).__name__}）") from None


def collect_retrieval(engine: str, query: str, *, timeout: float = 90) -> dict[str, Any]:
    """Collect an answer plus structured citations from a retrieval-capable API.

    This is the only API path that can satisfy the hit condition
    ``brand_mentioned and citation_status == cited`` because it returns the
    sources the model actually drew from (``web_search_call`` sources and
    ``url_citation`` annotations), not free-form text.
    """
    profile = RETRIEVAL_PROFILES.get(engine)
    if not profile:
        raise ValueError("未知检索类 API 平台")
    settings = provider_settings(engine) if engine in PROFILES else {
        "api_key": os.environ.get("GEO_API_" + profile["env"] + "_KEY", "").strip(),
        "model": os.environ.get("GEO_API_" + profile["env"] + "_MODEL", "").strip() or profile["default_model"],
    }
    if not settings["api_key"]:
        raise ValueError(f"{profile['label']} 尚未配置 API Key")
    result = chat_content_full(
        base_url=profile["endpoint"], api_key=settings["api_key"], model=settings["model"],
        messages=[{"role": "user", "content": query}], timeout=timeout,
        wire_api=profile["wire_api"], tools=WEB_SEARCH_TOOL,
        include=["web_search_call.action.sources"],
    )
    citations = _citations_from_full(result)
    captured = len(citations)
    return {"engine": engine, "query": query, "answer": result["text"],
            "citations": citations, "error": None, "collection_mode": "api",
            "provider_product": profile["label"], "requested_model": settings["model"],
            "returned_model": settings["model"],
            "citation_collection": {"complete": True, "expected_count": captured,
                                    "captured_count": captured, "method": "structured"}}
