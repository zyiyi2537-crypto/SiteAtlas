"""Embeddable GEO monitoring service.

Two audiences:

* Subscription-site users (JWT from the parent site): create monitoring jobs,
  follow progress, read reports. Data is strictly tenant-scoped.
* Operators (MONITOR_ADMIN_TOKEN): platform login states, judge-model health,
  and the cross-tenant job queue.

The monitoring core is the desktop pipeline (tools/geo_record + AI verdicts);
this module is only the HTTP shell around it.
"""
from __future__ import annotations

import ipaddress
import mimetypes
import os
import shutil
import time
from contextlib import closing
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import config, runner
from .auth import AuthError, verify_admin, verify_token
from .store import JobStore
from geo_dashboard_report import build_payload, render as render_dashboard

# static/ lives next to the package dir in both layouts
# (repo: services/monitor-service/static, image: /srv/static).
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

app = FastAPI(title="GEO Monitor Module", version="1.0.0")
store = JobStore(config.DB_PATH)
worker = runner.Worker(store)
_started_at = time.monotonic()


@app.on_event("startup")
def _startup() -> None:
    problems = config.validate()
    if problems:
        raise RuntimeError("monitor-service configuration invalid: " + "; ".join(problems))
    if not config.DISABLE_BACKGROUND_WORKERS:
        runner.fail_interrupted(store)
        worker.start()


@app.on_event("shutdown")
def _shutdown() -> None:
    if not config.DISABLE_BACKGROUND_WORKERS:
        worker.stop()


# --------------------------------------------------------------------------
# helpers


def _user_claims(request: Request) -> dict[str, str]:
    header = request.headers.get("authorization", "")
    token = header[7:].strip() if header.startswith("Bearer ") else ""
    if not token:
        token = request.query_params.get("token", "")
    try:
        return verify_token(token, config.MONITOR_JWT_SECRET)
    except AuthError as exc:
        # Direct mode is deliberately limited to private-network clients.
        # It is useful for a standalone server before parent-site integration.
        if config.MONITOR_LOCAL_ACCESS and request.client:
            try:
                private = ipaddress.ip_address(request.client.host).is_private
            except ValueError:
                private = False
            if private:
                return {"user_id": "local-admin", "tenant_id": config.MONITOR_LOCAL_TENANT,
                        "name": "本地管理员", "exp": 0}
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _admin_ok(request: Request) -> None:
    try:
        verify_admin(request.headers.get("authorization", ""), config.MONITOR_ADMIN_TOKEN)
    except AuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc


def _public_job(job: dict[str, Any]) -> dict[str, Any]:
    """Job view safe for the owning tenant (no internal paths)."""
    has_report = bool(job.get("report_dir")) and (Path(job["report_dir"]) / "record.html").is_file()
    has_results = bool(job.get("report_dir")) and (Path(job["report_dir"]) / "results.json").is_file()
    has_dashboard = bool(job.get("report_dir")) and (Path(job["report_dir"]) / "geo-dashboard.html").is_file()
    return {
        "id": job["id"],
        "brand": job["brand"],
        "workspace_id": job["config"].get("workspace_id"),
        "status": job["status"],
        "total_questions": job["total_questions"],
        "completed_questions": job["completed_questions"],
        "error": job["error"],
        "created_at": job["created_at"],
        "started_at": job["started_at"],
        "finished_at": job["finished_at"],
        "report_ready": has_report,
        "dashboard_ready": has_results or has_dashboard,
        "results_ready": has_results,
    }


def _require_owned_job(job_id: str, tenant_id: str) -> dict[str, Any]:
    job = store.get(job_id, tenant_id=tenant_id)
    if job is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return job


# Independent, opt-in daily-data upstream; does not alter the legacy collector.
from .unicorn import build_router as build_unicorn_router
app.include_router(build_unicorn_router(config.DATA_DIR, _user_claims))


# --------------------------------------------------------------------------
# user API (subscription-site identity bridge)


@app.get("/api/me")
def me(request: Request) -> dict[str, Any]:
    return _user_claims(request)


@app.post("/api/jobs", status_code=202)
def create_job(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    claims = _user_claims(request)
    try:
        validated = runner.geo_record.validate_config(payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if len(validated["questions"]) > config.MONITOR_MAX_QUESTIONS:
        raise HTTPException(status_code=422,
                            detail=f"单次最多 {config.MONITOR_MAX_QUESTIONS} 个问题")
    from provider_api import provider_settings
    for engine in validated["engines"]:
        if validated["collection_modes"].get(engine) == "api":
            provider = provider_settings(engine)
            if not provider["api_key"] or not provider["model"]:
                raise HTTPException(status_code=503, detail=f"{engine} 官方 API 尚未配置 API Key 和模型名")
    settings = config.ai_settings()
    missing = [key for key in ("base_url", "model", "api_key") if not settings.get(key, "").strip()]
    if missing:
        raise HTTPException(status_code=503, detail="AI 判定模型配置缺失：" + ", ".join(missing))
    try:
        runner.request_quota(claims["tenant_id"], len(validated["questions"]))
    except runner.QuotaDenied as exc:
        raise HTTPException(status_code=402, detail=str(exc)) from exc
    job = store.create(tenant_id=claims["tenant_id"], user_id=claims["user_id"],
                       config=validated)
    return _public_job(job)


@app.post("/api/import/analyze")
def import_analyze(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    _user_claims(request)
    from spreadsheet_agent import analyze_workbook
    try:
        return analyze_workbook(workbook=payload, **config.ai_settings())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/keywords/generate")
def keywords_generate(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    _user_claims(request)
    brand = str(payload.get("brand") or "").strip()
    article_urls = [str(u).strip() for u in payload.get("article_urls") or [] if str(u).strip()]
    if not brand:
        raise HTTPException(status_code=422, detail="brand 必填")
    business_context = str(payload.get("business_context") or "").strip()
    try:
        keywords = runner.generate_keywords_for(brand, article_urls, business_context)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"keywords": keywords}


@app.post("/api/questions/generate")
def questions_generate(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    _user_claims(request)
    brand = str(payload.get("brand") or "").strip()
    article_urls = [str(u).strip() for u in payload.get("article_urls") or [] if str(u).strip()]
    keywords = [str(k).strip() for k in payload.get("keywords") or [] if str(k).strip()]
    if not brand:
        raise HTTPException(status_code=422, detail="brand 必填")
    try:
        questions = runner.generate_questions_for(brand, article_urls, keywords)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"questions": questions}


@app.get("/api/jobs")
def list_jobs(request: Request, limit: int = 20, brand: str | None = None, workspace_id: str | None = None) -> dict[str, Any]:
    claims = _user_claims(request)
    jobs = store.list(claims["tenant_id"], limit=limit, brand=brand, workspace_id=workspace_id)
    return {"jobs": [_public_job(job) for job in jobs]}


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str, request: Request) -> dict[str, Any]:
    claims = _user_claims(request)
    job = _require_owned_job(job_id, claims["tenant_id"])
    return _public_job(job)


@app.get("/api/jobs/{job_id}/report")
def job_report(job_id: str, request: Request):
    claims = _user_claims(request)
    job = _require_owned_job(job_id, claims["tenant_id"])
    path = Path(job["report_dir"]) / "record.html" if job.get("report_dir") else None
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="报告尚未生成")
    return FileResponse(path, media_type="text/html; charset=utf-8")


def _job_dashboard(job_id: str, request: Request, *, download: bool):
    claims = _user_claims(request)
    job = _require_owned_job(job_id, claims["tenant_id"])
    directory = Path(job["report_dir"]) if job.get("report_dir") else None
    if directory is None:
        raise HTTPException(status_code=404, detail="检测报告尚未生成")
    results = directory / "results.json"
    if not results.is_file():
        # Older stored HTML can still be viewed in the bridge sandbox. Never
        # distribute a legacy document as the newly generated offline export.
        if not download and (directory / "geo-dashboard.html").is_file():
            return FileResponse(directory / "geo-dashboard.html", media_type="text/html")
        raise HTTPException(status_code=404, detail="暂无可导出的检测结果")
    try:
        payload = build_payload(results)
        payload["report_id"] = job["id"]
        if job["status"] == "failed":
            payload["run_status"] = "已中断"
        document = render_dashboard(payload)
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=422, detail="检测结果无法读取，请检查任务记录") from exc
    headers = {"Cache-Control": "no-store"}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="GEO-{job["id"]}.html"'
    return HTMLResponse(document, headers=headers)


@app.get("/api/jobs/{job_id}/dashboard")
def job_dashboard(job_id: str, request: Request):
    return _job_dashboard(job_id, request, download=False)


@app.get("/api/jobs/{job_id}/dashboard/download")
def download_job_dashboard(job_id: str, request: Request):
    return _job_dashboard(job_id, request, download=True)


@app.get("/api/jobs/{job_id}/results")
def job_results(job_id: str, request: Request):
    claims = _user_claims(request)
    job = _require_owned_job(job_id, claims["tenant_id"])
    path = Path(job["report_dir"]) / "results.json" if job.get("report_dir") else None
    if path is None or not path.is_file():
        raise HTTPException(status_code=404, detail="结果尚未生成")
    return FileResponse(path, media_type="application/json; charset=utf-8")


@app.get("/api/providers")
def api_provider_status(request: Request) -> dict[str, Any]:
    _user_claims(request)
    from provider_api import provider_status
    return {"providers": provider_status()}


@app.put("/api/providers/{engine}")
def save_api_provider(engine: str, request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    _user_claims(request)
    if engine not in {"deepseek", "doubao", "yuanbao", "wenxin", "qwen"}:
        raise HTTPException(status_code=404, detail="未知官方 API 平台")
    api_key = payload.get("api_key", "")
    model = payload.get("model", "")
    if not isinstance(api_key, str) or len(api_key) > 4096:
        raise HTTPException(status_code=422, detail="API Key 格式无效")
    if not isinstance(model, str) or len(model.strip()) > 200:
        raise HTTPException(status_code=422, detail="模型名称格式无效")
    endpoint = payload.get("endpoint")
    if "endpoint" in payload and (not isinstance(endpoint, str) or len(endpoint) > 2048):
        raise HTTPException(status_code=422, detail="API 地址格式无效")
    from provider_api import save_provider_settings
    try:
        return save_provider_settings(engine, api_key=api_key, model=model, endpoint=endpoint)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/platform-status")
def platform_status(request: Request) -> dict[str, Any]:
    """Customer-facing readiness: named platforms, no operator detail."""
    _user_claims(request)
    try:
        rows = _fetch_sessions()
    except RuntimeError as exc:
        return {"ready": False, "detail": str(exc), "platforms": []}
    from session_status import session_ready, session_label  # noqa: E402
    platforms = [{
        "engine": row.get("engine"),
        "ready": session_ready(row),
        "label": session_label(row),
    } for row in rows]
    return {"ready": all(p["ready"] for p in platforms), "platforms": platforms}


@app.post("/api/auth/password")
def local_password_authorize(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    _user_claims(request)
    engine = str(payload.get("engine") or "")
    if engine not in {"deepseek", "doubao", "yuanbao", "wenxin", "qwen"}:
        raise HTTPException(status_code=422, detail="未知平台")
    identifier = str(payload.get("identifier") or "")
    password = str(payload.get("password") or "")
    if not identifier or not password:
        raise HTTPException(status_code=422, detail="账号和密码必填")
    import json
    from urllib.request import Request, urlopen
    try:
        request = Request(f"{config.BROWSER_SERVICE_URL.rstrip('/')}/authorize",
                          data=json.dumps({"engine": engine, "identifier": identifier,
                                           "password": password}).encode(),
                          headers={"Content-Type": "application/json"}, method="POST")
        with urlopen(request, timeout=150) as response:
            return json.loads(response.read().decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"密码授权失败：{exc}") from exc


# --------------------------------------------------------------------------
# operator API


def _fetch_sessions() -> list[dict[str, Any]]:
    from geo_record import _check_sessions  # noqa: E402
    try:
        return _check_sessions(config.BROWSER_SERVICE_URL)
    except RuntimeError as exc:
        raise RuntimeError(str(exc)) from exc


@app.get("/api/admin/jobs")
def admin_jobs(request: Request, limit: int = 50) -> dict[str, Any]:
    _admin_ok(request)
    return {"jobs": [_public_job(job) | {"tenant_id": job["tenant_id"],
                                         "user_id": job["user_id"]}
                     for job in store.list_all(limit=limit)]}


@app.get("/api/admin/browser-sessions")
def admin_browser_sessions(request: Request) -> dict[str, Any]:
    _admin_ok(request)
    from session_status import complete_session_results, session_label  # noqa: E402
    from geo_record import ENGINES  # noqa: E402
    try:
        rows = _fetch_sessions()
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    full = complete_session_results(rows, ENGINES)
    return {"sessions": [{"engine": engine, **info, "label": session_label(info)}
                         for engine, info in full.items()]}


@app.get("/api/admin/model")
def admin_model(request: Request) -> dict[str, Any]:
    _user_claims(request)
    settings = config.ai_settings()
    return {"base_url": settings["base_url"], "model": settings["model"],
            "wire_api": settings["wire_api"], "api_key_set": bool(settings["api_key"])}


@app.put("/api/admin/model")
def save_model_settings(request: Request, payload: dict[str, Any]) -> dict[str, Any]:
    _user_claims(request)
    base_url = str(payload.get("base_url") or "").strip()
    model = str(payload.get("model") or "").strip()
    api_key = str(payload.get("api_key") or "").strip()
    wire_api = str(payload.get("wire_api") or "chat").strip()
    if not base_url or not model or (not api_key and not config.ai_settings()["api_key"]):
        raise HTTPException(status_code=422, detail="API 地址、模型名和 API Key 均需填写")
    if wire_api not in {"chat", "responses"}:
        raise HTTPException(status_code=422, detail="接口协议只支持 chat 或 responses")
    current = config.ai_settings()
    config.save_ai_settings({"base_url": base_url, "model": model,
                             "api_key": api_key or current["api_key"], "wire_api": wire_api})
    return {"ok": True, "base_url": base_url, "model": model, "wire_api": wire_api,
            "api_key_set": True}


@app.post("/api/admin/model/test")
def admin_model_test(request: Request) -> dict[str, Any]:
    _user_claims(request)
    try:
        runner.preflight_model()
    except (ValueError, RuntimeError, OSError) as exc:
        return {"ok": False, "detail": str(exc)}
    settings = config.ai_settings()
    return {"ok": True, "model": settings["model"], "wire_api": settings["wire_api"]}


# --------------------------------------------------------------------------
# embeddable UI


@app.get("/", include_in_schema=False)
def index() -> HTMLResponse:
    return HTMLResponse("<script>location.replace('/app/')</script>")


app.mount("/app", StaticFiles(directory=STATIC_DIR, html=True), name="app")


@app.get("/healthz", include_in_schema=False)
def healthz() -> dict[str, Any]:
    # Liveness deliberately avoids external calls and disk writes.
    return {"ok": True, "service": "monitor",
            "uptime_seconds": round(max(0.0, time.monotonic() - _started_at), 1)}


@app.get("/readyz", include_in_schema=False)
def readyz() -> JSONResponse:
    checks: dict[str, Any] = {
        "database": False,
        "worker": "stopped",
        "reports": False,
        "free_disk_bytes": 0,
        "reports_free_disk_bytes": 0,
        "queue": {"queued": 0, "running": 0, "done": 0, "failed": 0},
        "queue_age": {"oldest_queued_seconds": None, "oldest_running_seconds": None,
                       "last_success_at": None, "last_failure_at": None},
        "worker_threads": {"alive": 0, "expected": max(1, config.MONITOR_WORKERS),
                             "disabled": config.DISABLE_BACKGROUND_WORKERS},
    }
    try:
        with closing(store._connect()) as conn:
            checks["database"] = conn.execute("SELECT 1").fetchone()[0] == 1
        checks["queue"] = store.health()
        checks["queue_age"] = store.health_details()
        checks["database_bytes"] = config.DB_PATH.stat().st_size
    except Exception:
        checks["database"] = False
    try:
        config.DATA_DIR.mkdir(parents=True, exist_ok=True)
        config.REPORTS_DIR.mkdir(parents=True, exist_ok=True)
        checks["reports"] = config.REPORTS_DIR.is_dir() and os.access(config.REPORTS_DIR, os.W_OK)
        checks["free_disk_bytes"] = shutil.disk_usage(config.DATA_DIR).free
        checks["reports_free_disk_bytes"] = shutil.disk_usage(config.REPORTS_DIR).free
    except OSError:
        checks["reports"] = False
    alive_workers = sum(thread.is_alive() for thread in worker._threads)
    expected_workers = max(1, config.MONITOR_WORKERS)
    checks["worker_threads"] = {"alive": alive_workers, "expected": expected_workers,
                                   "disabled": config.DISABLE_BACKGROUND_WORKERS}
    checks["worker"] = ("running" if not config.DISABLE_BACKGROUND_WORKERS
                           and alive_workers == expected_workers else "stopped")
    ready = (checks["database"] is True and checks["reports"] is True
             and checks["worker"] == "running" and checks["free_disk_bytes"] > 0
             and checks["reports_free_disk_bytes"] > 0)
    return JSONResponse({
        "ready": ready,
        "service": "monitor",
        "uptime_seconds": round(max(0.0, time.monotonic() - _started_at), 1),
        "checks": checks,
    }, status_code=200 if ready else 503)
