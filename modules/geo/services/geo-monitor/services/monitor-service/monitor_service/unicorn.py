"""Unicorn OpenAPI adapter. Fixed host, server-only key, isolated durable read cache.

Tenancy: the operator tenant owns the upstream account. Other JWT tenants
fail closed unless the Phase 3 P-2 entity map links their tenant_id (the
customer organization id) to specific GEO brands, in which case they see
only those brands (see build_router). No instantaneous crawl API is
assumed; sync only reads already collected data. Mutations are never retried.
"""
from __future__ import annotations

import hashlib
import copy
import json
import os
import sqlite3
import shutil
import threading
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from .connection_safety import backup_connection, check_isolation, fingerprint, verify_connection
from .reputation import topic_sentiment
from .display_cache import display_read, install_display_versions, save_rotation_versions
from .answer_archive import install_answer_index, save_answer_index
from .report_index import install_report_index, save_report_summary
from .sentiment_archive import install_mention_index, _write_mention_rows
from .owned_sources import MAX_OWNED_ARTICLES, article_key, normalize_domain, discover_sources

BASE = "https://geo.yueyuezi.com/open-api/v1"
SHANGHAI = timezone(timedelta(hours=8))
_request_lock = threading.Lock()
_last_request = 0.0
_ERRORS = {"invalid_api_key": "上游密钥无效或已删除", "missing_api_key": "上游未配置密钥", "quota_exceeded": "超出上游套餐配额，请检查品牌/问题额度", "workspace_forbidden": "上游工作区无权访问", "brand_forbidden": "无权访问此品牌", "forbidden": "上游账号没有写权限", "entity_frozen": "上游品牌或问题已被冻结", "rate_limited": "上游请求限流，请稍后重试", "bad_request": "上游拒绝了请求，请检查字段、平台及字数限制", "brand_not_found": "上游品牌不存在", "not_found": "上游资源不存在"}


def upstream_error_detail(code: str, method: str, path: str) -> str:
    if code == "quota_exceeded" and method.upper() == "POST" and path == "/brands":
        return "\u54c1\u724c\u989d\u5ea6\u5df2\u6ee1"
    return _ERRORS.get(code, "上游请求失败，请检查服务配置后重试")


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def platform_key(value: str) -> str:
    return {"deepseek": "deepseek-web", "doubao": "doubao-app", "wenxin": "wenxin-web", "kimi": "kimi-app", "qianwen": "qianwen-web", "yuanbao": "yuanbao-app", "xhs-dots": "xhs-dots-app"}.get(value, value)


class Upstream:
    def __init__(self, data_dir: Path):
        self.owner = os.environ.get("UNICORN_OWNER_TENANT", "tracker-local")
        self.settings_file = data_dir / "unicorn-settings.json"
        # Phase 3 P-2 seam: optional callable(tenant) -> set of visible
        # upstream brand ids (None = unrestricted). Installed by
        # build_router when an entity map is configured; the default
        # keeps the legacy single-operator behavior.
        self.brand_filter = None
        self._settings_lock = threading.RLock()
        self._sources_lock = threading.RLock()
        self.reload_config()
        self.db = data_dir / "unicorn.db"
        self.db.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as conn, conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("CREATE TABLE IF NOT EXISTS unicorn_state (scope TEXT, tenant TEXT, brand TEXT, key TEXT, value TEXT NOT NULL, updated REAL NOT NULL, PRIMARY KEY(scope,tenant,brand,key))")
            install_display_versions(conn)
            install_answer_index(conn)
            install_report_index(conn)
            install_mention_index(conn)

    def reload_config(self):
        with self._settings_lock:
            # P-4 integrated mode (UNICORN_GEO_ENV_ONLY=1): credentials are
            # managed by the platform credential store and injected as env
            # values; the plaintext settings file is never read, so a stale
            # or planted file cannot shadow the managed credential.
            env_only = os.environ.get("UNICORN_GEO_ENV_ONLY", "") == "1"
            stored = {}
            if not env_only:
                try:
                    stored = json.loads(self.settings_file.read_text(encoding="utf-8"))
                    if not isinstance(stored, dict): stored = {}
                except (OSError, ValueError):
                    stored = {}
            stored_key = str(stored.get("api_key") or "").strip()
            if stored_key:
                self.key = stored_key
                self.workspace = str(stored.get("workspace_id") or "").strip()
                self.credential_source = "dashboard"
            else:
                self.key = os.environ.get("UNICORN_GEO_API_KEY", "").strip()
                self.workspace = os.environ.get("UNICORN_GEO_WORKSPACE", "").strip()
                self.credential_source = "environment" if self.key else "none"
            self.credential_id = fingerprint(self.key, self.workspace)
            self.connections = stored.get('connections', {}) if stored_key else {}
            if not isinstance(self.connections,dict):
                raise HTTPException(503, '本地连接映射格式异常，请检查配置备份')
            self.scope = self.connections.get(self.credential_id, self.credential_id)

    def save_credentials(self, api_key: str, workspace_id: str, *, connections=None):
        # P-4 integrated mode: credentials live in the platform store;
        # the local settings file is never written (see reload_config).
        if os.environ.get("UNICORN_GEO_ENV_ONLY", "") == "1":
            raise HTTPException(409, "集成模式下上游凭据由平台凭据存储统一管理，本地设置写入已禁用")
        with self._settings_lock:
            self.settings_file.parent.mkdir(parents=True, exist_ok=True)
            temp = self.settings_file.with_suffix('.' + uuid4().hex + '.tmp')
            config = {'api_key':api_key, 'workspace_id':workspace_id,
                      'connections':self.connections if connections is None else connections}
            try:
                with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'w', encoding='utf-8') as out:
                    json.dump(config, out, ensure_ascii=False)
                    out.flush()
                    os.fsync(out.fileno())
                temp.replace(self.settings_file)
            finally:
                temp.unlink(missing_ok=True)
            self.reload_config()

    def _existing_partition(self, scope):
        with closing(self.connect()) as conn:
            for table in ('unicorn_state','brand_workspaces','mirror_tasks'):
                if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(table,)).fetchone():
                    continue
                if conn.execute(f'SELECT 1 FROM {table} WHERE scope=? LIMIT 1', (scope,)).fetchone():
                    return True
        return False

    def configure(self, api_key: str, workspace_id: str, data_action: str | None = None):
        api_key, workspace_id = api_key.strip(), workspace_id.strip()
        with self._settings_lock:
            self.reload_config()
            data = self.request('GET', '/platforms', api_key=api_key, workspace_id=workspace_id)
            platforms = data.get('platforms') if isinstance(data, dict) else None
            if not isinstance(platforms, list):
                raise HTTPException(502, '平台列表响应格式异常，密钥未保存')
            target_key = fingerprint(api_key, workspace_id)
            target = self.connections.get(target_key, target_key)
            connections = dict(self.connections)
            migrated, backup = False, None
            if self.key and target_key != self.credential_id:
                if data_action not in ('migrate','separate'):
                    raise HTTPException(409, '请选择核验同一账号后沿用历史，或隔离保存')
                if data_action == 'migrate':
                    if target != self.scope and self._existing_partition(target):
                        raise HTTPException(409, '新密钥已有独立历史，无法自动合并两个工作区')
                    verify_connection(self, api_key, workspace_id)
                    target = self.scope
                    migrated = True
                else:
                    check_isolation(self, target)
                    self.request('GET','/brands',api_key=api_key,workspace_id=workspace_id)
                backup = backup_connection(self, 'credential-change')
                connections[self.credential_id] = self.scope
            # A stable partition avoids duplicating the live queue, workspaces and media.
            connections[target_key] = target
            if backup:
                # Invalidate browser copies before the credential file commits,
                # so a cache-write failure cannot make a completed key switch
                # look like a failed operation to the caller.
                with closing(self.connect()) as conn, conn:
                    conn.execute('''INSERT INTO unicorn_state VALUES(?,?,?,?,?,?)
                        ON CONFLICT(scope,tenant,brand,key) DO UPDATE SET
                          value=excluded.value,updated=excluded.updated''',
                        (target, self.owner, '', 'browser-cache-namespace',
                         json.dumps(str(uuid4())), time.time()))
            self.save_credentials(api_key, workspace_id, connections=connections)
            return {'ok':True, 'configured':True, 'credential_source':'dashboard',
                    'workspace_id':self.workspace, 'workspace_set':bool(self.workspace),
                    'platform_count':len(platforms), 'historical_data_migrated':migrated,
                    'backup_id':backup}

    def connect(self):
        conn = sqlite3.connect(self.db, timeout=30)
        conn.execute("PRAGMA busy_timeout=30000")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    def get(self, tenant: str, brand: str, key: str):
        self.reload_config()
        with closing(self.connect()) as conn:
            row = conn.execute("SELECT value, updated FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key=?", (self.scope, tenant, brand, key)).fetchone()
        return (json.loads(row[0]), row[1]) if row else (None, 0)

    def put(self, tenant: str, brand: str, key: str, value: Any):
        self.reload_config()
        with closing(self.connect()) as conn, conn:
            scope = self.scope
            # Keep freshness timestamps (media TTL, replay retries), but let the
            # version trigger compare OLD/NEW instead of replacing an equal row.
            updated = time.time()
            conn.execute('''INSERT INTO unicorn_state VALUES (?,?,?,?,?,?)
                ON CONFLICT(scope,tenant,brand,key) DO UPDATE SET value=excluded.value,updated=excluded.updated''',
                (scope, tenant, brand, key, json.dumps(value, ensure_ascii=False), updated))
            if not brand and key == 'rotation:v1':
                save_rotation_versions(conn, scope, tenant, value)
            if brand:
                save_answer_index(conn, scope, tenant, brand, key, value, updated)
                save_report_summary(conn, scope, tenant, brand, key, value, updated)
                if key == 'mirror:mentions' and isinstance(value, list):
                    _write_mention_rows(conn, scope, tenant, brand, value, replace=True)
                    conn.execute('''INSERT INTO mention_index_state VALUES(?,?,?,1,?)
                        ON CONFLICT(scope,tenant,brand) DO UPDATE SET complete=1,updated=excluded.updated''',
                        (scope, tenant, brand, updated))

            if brand and key.startswith(('mirror:citations:', 'replay:', 'rotation-evidence:')):
                if isinstance(value, list):
                    citations = value
                else:
                    topics = [value.get('topic')] if key.startswith('rotation-evidence:') else value.get('topics')
                    citations = [c for topic in topics or [] if isinstance(topic, dict)
                                 for snap in topic.get('snapshots') or [] if isinstance(snap, dict)
                                 for c in snap.get('citations') or [] if isinstance(c, dict)]
                self._save_candidates(conn, scope, tenant, brand, citations)

    @staticmethod
    def _save_candidates(conn, scope, tenant, brand, citations):
        """Only sync and explicit domain registration can add candidate URLs."""
        def read(key):
            row = conn.execute('SELECT value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key=?',
                               (scope,tenant,brand,key)).fetchone()
            return json.loads(row[0]) if row else []
        rules = read('owned-domains')
        if not rules or not citations:
            return
        previous = read('source-candidates')
        candidates, _ = discover_sources(citations, rules, previous, now())
        if candidates != previous:
            conn.execute('INSERT OR REPLACE INTO unicorn_state VALUES (?,?,?,?,?,?)',
                         (scope,tenant,brand,'source-candidates',json.dumps(candidates,ensure_ascii=False),time.time()))

    def invalidate(self, tenant: str, brand: str, key: str):
        self.reload_config()
        with closing(self.connect()) as conn, conn:
            conn.execute(
                "DELETE FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key=?",
                (self.scope, tenant, brand, key),
            )
            if key.startswith(('replay:', 'rotation-evidence:')):
                conn.execute('DELETE FROM answer_topics WHERE scope=? AND tenant=? AND brand=? AND source_key=?',
                             (self.scope, tenant, brand, key))

    def request(self, method: str, path: str, params=None, body=None, *, api_key: str | None = None, workspace_id: str | None = None):
        self.reload_config()
        key = self.key if api_key is None else api_key
        workspace = self.workspace if workspace_id is None else workspace_id
        if not key:
            raise HTTPException(503, "尚未配置独角兽 GEO OpenAPI Key")
        if not (path.startswith(("/brands", "/topics/", "/platforms")) or (method == "GET" and path == "/account/balance")) or ".." in path or "?" in path:
            raise HTTPException(400, "上游路径无效")
        headers = {"X-API-Key": key, "Accept": "application/json"}
        if workspace:
            headers["X-Active-Workspace"] = workspace
        global _last_request
        for attempt in range(2 if method == "GET" else 1):
            with _request_lock:
                delay = .07 - (time.monotonic() - _last_request)
                if delay > 0:
                    time.sleep(delay)
                _last_request = time.monotonic()
            try:
                with httpx.Client(timeout=12, follow_redirects=False) as client:
                    response = client.request(method, BASE + path, params=params, json=body, headers=headers)
                if response.status_code == 429 and method == "GET" and attempt == 0:
                    try: delay = min(3, max(.2, float(response.headers.get("Retry-After", "1"))))
                    except ValueError: delay = 1
                    time.sleep(delay)
                    continue
                try: payload = response.json()
                except ValueError: raise HTTPException(502, "上游返回了非 JSON 数据") from None
                if not response.is_success:
                    error = payload.get("error", {}) if isinstance(payload, dict) else {}
                    code = error.get("code", "") if isinstance(error, dict) else ""
                    # Do not echo arbitrary upstream messages, paths or secret-bearing input.
                    raise HTTPException(response.status_code if response.status_code in (400, 403, 404, 409, 422, 429) else 502, upstream_error_detail(code, method, path))
                if not isinstance(payload, dict) or "data" not in payload:
                    raise HTTPException(502, "上游缺少 data 字段")
                return payload["data"]
            except httpx.HTTPError:
                raise HTTPException(502, "上游连接失败或超时；写入结果未知时请先刷新列表，不要重复提交") from None
        raise HTTPException(429, "上游限流，请稍后重试")

    def cached(self, tenant, brand, path, params=None, ttl=60):
        key = "cache:" + path + ":" + json.dumps(params or {}, sort_keys=True)
        value, updated = self.get(tenant, brand, key)
        if value is not None and time.time() - updated < ttl:
            return value, updated
        value = self.request("GET", path, params=params)
        self.put(tenant, brand, key, value)
        return value, time.time()

    def brands(self, tenant):
        if getattr(self,'mirror',None):
            rows = self.mirror.read(tenant,'','brands',[])
            allowed = self.brand_filter(tenant) if self.brand_filter else None
            if allowed is not None:
                if not rows and tenant != self.owner:
                    # The brand catalog is account-level data. Until this
                    # tenant's namespace copy is replicated by the mirror
                    # worker, fall back to the operator's mirrored copy;
                    # analytics data stays keyed by the requesting tenant.
                    rows = self.mirror.read(self.owner,'','brands',[])
                rows = [row for row in rows if row.get('id') in allowed]
            return rows
        value, _ = self.cached(tenant, "", "/brands")
        if not isinstance(value, list): raise HTTPException(502, "品牌列表格式异常")
        return value

    def require_brand(self, tenant, brand):
        # A warm validator must still check ownership, but shouldn't enqueue a
        # new catalog read on every check. The sync worker owns that schedule.
        catalog = self.get(tenant, '', 'mirror:brands')[0] if getattr(self, 'mirror', None) else None
        if catalog is None:
            catalog = self.brands(tenant)
        if not any(row.get("id") == brand for row in catalog):
            if getattr(self,'mirror',None) and self.mirror.status(tenant).get('synced_at') is None:
                raise HTTPException(503,'品牌资料首次同步中，请稍后刷新')
            raise HTTPException(404, "此品牌不在当前工作区内")

    def topics(self, tenant, brand):
        value = self.mirror.read(tenant,brand,'topics',[]) if getattr(self,'mirror',None) else self.request("GET", f"/brands/{brand}/topics")
        if not isinstance(value, list): raise HTTPException(502, "监测问题格式异常")
        # Replay contains the exact question sent to the consumer platform; never generate it here.
        prompts, _ = self.get(tenant, brand, "question-texts")
        prompts = dict(prompts or {})
        today = datetime.now(SHANGHAI).date().isoformat()
        replay, _ = self.get(tenant, brand, "replay:" + today)
        if not replay and any(not row.get("search_prompt") and row.get("id") not in prompts for row in value):
            try:
                replay = self.replay(tenant, brand, today)["data"]
            except HTTPException:
                replay = None
        for row in (replay or {}).get("topics", []):
            if row.get("topic_id") and row.get("search_prompt"):
                prompts[row["topic_id"]] = row["search_prompt"]
        return [{**row, **({"search_prompt": prompts[row["id"]]} if not row.get("search_prompt") and row.get("id") in prompts else {})} for row in value]

    def replay(self, tenant, brand, day):
        if getattr(self,'mirror',None):
            self.mirror.request_sync(tenant,brand)
            stored,updated=self.get(tenant,brand,'replay:'+day)
            data=copy.deepcopy(stored or {'brand_id':brand,'date':day,'status':'pending','topics':[]})
            from .answer_archive import archived_topics
            from .reports import workspace_owned_sources
            from .owned_sources import confirmed_keys, qualify_answer, QUALIFICATION_VERSION
            state = self.get(tenant, '', 'rotation:v1')[0] or {}
            registered = self.get(tenant,brand,'sources')[0] or []
            keys = confirmed_keys(workspace_owned_sources(self,tenant,brand,registered))
            rules = self.get(tenant,brand,'owned-domains')[0] or []
            data['topics'] = list(archived_topics(self,tenant,brand,state,day,day))
            data['qualification_version'] = QUALIFICATION_VERSION
            for topic in data['topics']:
                seen = set()
                statuses = []
                for snapshot in topic['snapshots']:
                    statuses.append(qualify_answer(snapshot, keys, rules))
                    if (snapshot.get('raw_response') or '').strip():
                        seen.add(snapshot['platform'])
                    if 'video_archive_status' not in snapshot:
                        has_video=bool(snapshot.get('video_url') or snapshot.get('video_preview_url'))
                        try:
                            expires=datetime.fromisoformat(str(snapshot.get('evidence_expires_at') or '').replace('Z','+00:00'))
                            expired=expires.tzinfo is not None and expires<=datetime.now(timezone.utc)
                        except ValueError:expired=False
                        snapshot['video_archive_status']='expired' if has_video and expired else 'pending' if has_video else 'missing'
                    if 'screenshot_archive_status' not in snapshot:
                        has_screenshot=bool(snapshot.get('screenshot_url'))
                        try:
                            expires=datetime.fromisoformat(str(snapshot.get('evidence_expires_at') or '').replace('Z','+00:00'))
                            expired=expires.tzinfo is not None and expires<=datetime.now(timezone.utc)
                        except ValueError:expired=False
                        snapshot['screenshot_archive_status']='expired' if has_screenshot and expired else 'pending' if has_screenshot else 'missing'
                    snapshot.pop('video_url',None);snapshot.pop('video_preview_url',None);snapshot.pop('video_thumb_url',None);snapshot.pop('screenshot_url',None);snapshot.pop('evidence_expires_at',None)
                missing = set(topic['monitoring_platforms']) - seen
                topic['qualification'] = ('qualified' if 'qualified' in statuses else
                                          'pending' if not seen or missing or 'pending' in statuses else 'not_qualified')
            return {'data':data,'synced_at':datetime.fromtimestamp(updated,timezone.utc).isoformat() if updated else None,'archived':True,'sync':self.mirror.status(tenant,brand)}
        today = datetime.now(SHANGHAI).date()
        stored, _ = self.get(tenant, brand, "replay:" + day)
        if datetime.fromisoformat(day).date() < today - timedelta(days=6):
            return {"data": stored or {"brand_id": brand, "date": day, "status": "unavailable", "topics": []}, "synced_at": None, "archived": True}
        data, updated = self.cached(tenant, brand, f"/brands/{brand}/crawl-replays", {"date": day}, ttl=45)
        if not isinstance(data, dict) or not isinstance(data.get("topics"), list): raise HTTPException(502, "对话记录格式异常")
        # Preserve an earlier nonempty archive if upstream retention/collection momentarily returns empty.
        if data["topics"] or not stored: self.put(tenant, brand, "replay:" + day, data)
        for topic in data.get("topics",[]):
            for snapshot in topic.get("snapshots",[]):
                if "video_archive_status" not in snapshot:
                    has_video=bool(snapshot.get("video_url") or snapshot.get("video_preview_url"))
                    try:
                        expires=datetime.fromisoformat(str(snapshot.get("evidence_expires_at") or "").replace("Z","+00:00"))
                        expired=expires.tzinfo is not None and expires<=datetime.now(timezone.utc)
                    except ValueError:expired=False
                    snapshot["video_archive_status"]="expired" if has_video and expired else "pending" if has_video else "missing"
                if "screenshot_archive_status" not in snapshot:
                    has_screenshot=bool(snapshot.get("screenshot_url"))
                    try:
                        expires=datetime.fromisoformat(str(snapshot.get("evidence_expires_at") or "").replace("Z","+00:00"))
                        expired=expires.tzinfo is not None and expires<=datetime.now(timezone.utc)
                    except ValueError:expired=False
                    snapshot["screenshot_archive_status"]="expired" if has_screenshot and expired else "pending" if has_screenshot else "missing"
                snapshot.pop("video_url",None);snapshot.pop("video_preview_url",None);snapshot.pop("video_thumb_url",None);snapshot.pop("screenshot_url",None);snapshot.pop("evidence_expires_at",None)
        return {"data": data, "synced_at": datetime.fromtimestamp(updated, timezone.utc).isoformat(), "archived": False}

    def bundle(self, tenant, brand, days, platform, topic_id, view, from_date="", to_date=""):
        if getattr(self,'mirror',None):
            return self.mirror.bundle(tenant,brand,days,platform,topic_id,view,from_date,to_date)
        params = {"from": from_date, "to": to_date} if from_date and to_date else {"days": days}
        if platform: params["platform"] = platform
        # Sentiment overview ignores topic_id upstream; aggregate a complete labelled record set.
        paths = {"overview": "overview", "trend": "trend", "ranks": "rank-positions", "sentiment": "sentiment-overview", "competitors": "competitors", "competitor_summary": "competitors/summary", "citations": "citations", "citation_trend": "citations/trend"}
        views = {"dashboard": ["trend", "sentiment"], "visibility": ["overview", "trend", "ranks"], "sentiment": ["sentiment"], "competitors": ["competitors", "competitor_summary"], "citations": ["citations", "citation_trend"]}
        result = {"filter": params | ({"topic_id": topic_id} if topic_id else {}), "errors": {}, "scope_note": "可见度及引用按品牌全部问题统计；口碑与竞品支持单问题过滤。"}
        times = []
        def fetch_topic_records(window):
            """One topic's complete labelled sentiment records for a window,
            with the same pagination discipline for any window (current or
            previous), so both feed identical statistics."""
            records, earliest = [], None
            for page in range(1, 51):
                response, record_time = self.cached(tenant, brand, f"/brands/{brand}/sentiment-mentions", window | {"topic_id": topic_id, "page": page, "page_size": 100})
                if not isinstance(response, dict):
                    raise HTTPException(502, "口碑记录响应格式异常")
                items, total = response.get("items"), response.get("total")
                if not isinstance(items, list) or not isinstance(total, int) or total < 0 or any(not isinstance(row, dict) or row.get("sentiment") not in ("positive", "neutral", "negative") or not isinstance(row.get("snapshot_date"), str) for row in items):
                    raise HTTPException(502, "口碑记录响应格式异常")
                if total > 5000:
                    raise HTTPException(422, "该问题记录较多，请缩小统计周期后查看完整口碑分析")
                records.extend(items)
                earliest = record_time if earliest is None else min(earliest, record_time)
                if len(records) >= total:
                    break
                if not items:
                    raise HTTPException(502, "口碑分页不完整，请稍后重试")
            else:
                raise HTTPException(422, "该问题记录较多，请缩小统计周期后查看完整口碑分析")
            return records, earliest
        for key in views[view]:
            query = dict(params)
            if key.startswith("competitor"):
                if topic_id: query["topic_id"] = topic_id
                if key == "competitors": query["include_self_brand"] = "true"
            try:
                result[key], updated = self.cached(tenant, brand, f"/brands/{brand}/{paths[key]}", query)
                if key == "sentiment" and topic_id:
                    records, records_updated = fetch_topic_records(params)
                    if records_updated is not None: updated = min(updated, records_updated)
                    previous_records, previous_window = None, None
                    if params.get("from") and params.get("to"):
                        # G-19 parity with the mirror path: with an explicit
                        # window, fetch the equally long previous window so
                        # the topic aggregation builds the same prev_compare
                        # (same window math as DataMirror.sentiment). A
                        # failed previous fetch only makes the comparison
                        # unavailable (prev_compare None, the unified
                        # "cannot compare" shape); it never discards the
                        # current window's statistics.
                        start_day = datetime.fromisoformat(params["from"]).date()
                        end_day = datetime.fromisoformat(params["to"]).date()
                        prev_end = start_day - timedelta(days=1)
                        prev_start = prev_end - (end_day - start_day)
                        previous_window = (prev_start.isoformat(), prev_end.isoformat())
                        try:
                            previous_records, _ = fetch_topic_records({"from": previous_window[0], "to": previous_window[1]})
                        except HTTPException:
                            previous_records = None
                    result[key] = topic_sentiment(result[key], records, topic_id, platform_key, previous_records, previous_window)
                times.append(updated)
            except HTTPException as exc:
                result.pop(key, None)
                result["errors"][key] = str(exc.detail)
        result["synced_at"] = datetime.fromtimestamp(min(times), timezone.utc).isoformat() if times else None
        if isinstance(result.get('citations'), list):
            with self._sources_lock:
                rules = self.get(tenant, brand, 'owned-domains')[0] or []
                sources = self.get(tenant, brand, 'sources')[0] or []
                _, result['citations'] = discover_sources(result['citations'], rules, sources, now())
        return result


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class BrandInput(Strict):
    name: str = Field(min_length=1, max_length=200)
    website: str = Field(default="", max_length=4096)
    description: str = Field(default="", max_length=2000)
    aliases: list[str] = Field(default_factory=list, max_length=2)

    @field_validator("website")
    @classmethod
    def website_url(cls, value):
        if value and not valid_url(value): raise ValueError("官网须为无凭据 HTTP(S) URL")
        return value


def valid_url(value):
    try:
        u = urlsplit(value)
        return u.scheme in ("http", "https") and bool(u.hostname) and not u.username and not u.password and not any(c.isspace() for c in value) and "\\" not in value
    except ValueError: return False


class PlanInput(Strict):
    topic_type: Literal["brand", "industry"] | None = None
    monitoring_enabled: bool | None = None
    monitoring_platforms: list[str] | None = Field(default=None, min_length=1, max_length=50)
    screenshot_platforms: list[str] | None = Field(default=None, max_length=50)

    @model_validator(mode="after")
    def nonempty(self):
        if not self.model_dump(exclude_none=True): raise ValueError("至少提供一个监测计划字段")
        return self


class TopicInput(Strict):
    keyword: str = Field(min_length=1, max_length=20)
    search_prompt: str = Field(min_length=1, max_length=50)
    topic_type: Literal["brand", "industry"]
    monitoring_platforms: list[str] = Field(min_length=1, max_length=50)
    screenshot_platforms: list[str] = Field(default_factory=list, max_length=50)


class TopicsInput(Strict):
    topics: list[TopicInput] = Field(min_length=1, max_length=50)


class SourceInput(Strict):
    title: str = Field(min_length=1, max_length=500)
    url: str = Field(min_length=1, max_length=4096)

    @field_validator("url")
    @classmethod
    def check_url(cls, value):
        if not valid_url(value): raise ValueError("文章须为无凭据 HTTP(S) URL")
        return value


class ArticleAnalysisInput(Strict):
    text: str = Field(min_length=1, max_length=40_000)
    existing_urls: list[str] = Field(default_factory=list, max_length=MAX_OWNED_ARTICLES)

    @field_validator('existing_urls')
    @classmethod
    def check_existing(cls, values):
        if any(len(v) > 4096 or not valid_url(v) for v in values):
            raise ValueError('现有文章链接无效')
        return values


class OwnedDomainInput(Strict):
    domain: str = Field(min_length=1, max_length=2048)
    note: str = Field(default='', max_length=200)
    include_subdomains: bool = True

    @field_validator('domain')
    @classmethod
    def check_domain(cls, value):
        return normalize_domain(value)


class MetaInput(Strict):
    groups: dict[str, str] = Field(default_factory=dict, max_length=500)
    followed: list[str] = Field(default_factory=list, max_length=200)
    question_groups: list[str] = Field(default_factory=list, max_length=200)


class ArticleFactsInput(Strict):
    description: str = Field(default="", max_length=2000)
    products: list[str] = Field(default_factory=list, max_length=20)
    points: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("products", "points")
    @classmethod
    def bounded_items(cls, values):
        if any(len(v) > 200 for v in values): raise ValueError("资料条目过长")
        return values


class ArticleDraftInput(Strict):
    platforms: list[Literal["zhihu", "xiaohongshu", "wechat", "baijiahao", "website"]] = Field(min_length=1, max_length=5)
    days: int = Field(default=30, ge=7, le=180)
    facts: ArticleFactsInput | None = None


class ReportInput(Strict):
    title: str = Field(min_length=1, max_length=200)
    days: int = Field(ge=1, le=180)
    report_type: Literal['snapshot', 'trend'] = 'trend'
    end_date: str = Field(default='', max_length=10)

    @model_validator(mode='after')
    def report_window(self):
        if self.report_type == 'snapshot' and self.days != 1:
            raise ValueError('快照型报告只支持单日数据')
        if self.report_type == 'trend' and self.days < 15:
            raise ValueError('轮询监测的趋势型报告最短为15天')
        return self


class UpstreamSettingsInput(Strict):
    api_key: str = Field(min_length=32, max_length=32, pattern=r"^[a-fA-F0-9]{32}$")
    workspace_id: str = Field(default="", max_length=36, pattern=r"^(?:|\d{8}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$")
    data_action: Literal['migrate', 'separate'] | None = None


def build_router(data_dir: Path, user_claims, entity_map_path=None):
    upstream = Upstream(data_dir)
    from .data_mirror import (DataMirror, MAX_REPLAY_VIDEO_BYTES, MAX_REPLAY_ARCHIVE_BYTES_PER_BRAND,
                              MIN_FREE_DISK_BYTES)
    upstream.mirror = DataMirror(upstream)
    router = APIRouter(prefix="/api/upstream")

    # Phase 3 (P-1 decision 3 / P-2): the JWT bridge tenant maps to a
    # customer organization. tenant_id IS the entity-map organization id,
    # and an organization sees exactly the brands its geo_brand links
    # name. With no entity map configured — or no organization row for
    # the tenant — the legacy behavior is unchanged: non-operator
    # tenants fail closed.
    from .tenant_mapping import EntityMapResolver
    map_path = entity_map_path if entity_map_path is not None else os.environ.get("SITEATLAS_ENTITY_MAP_FILE", "")
    resolver = EntityMapResolver(map_path) if map_path else None
    if resolver is not None:
        def brand_filter(tenant):
            if tenant == upstream.owner: return None
            return set(resolver.brands_for_org(tenant))
        upstream.brand_filter = brand_filter

    def identity(request: __import__('starlette.requests', fromlist=['Request']).Request):
        tenant = user_claims(request)["tenant_id"]
        if tenant == upstream.owner: return tenant
        if resolver is not None and resolver.organization(tenant) is not None: return tenant
        raise HTTPException(403, "当前接入仅授权运营工作区，尚未开通第三方租户映射")

    def owned(brand_id: __import__('uuid').UUID, tenant=Depends(identity)):
        brand = str(brand_id)
        upstream.require_brand(tenant, brand)
        return tenant, brand

    from .rotation import build_rotation_router
    rotation_router = build_rotation_router(upstream, identity, owned)
    router.include_router(rotation_router)
    from .workspaces import build_workspace_router
    router.include_router(build_workspace_router(upstream,identity,owned,rotation_router.rotation))

    @router.get("/status")
    def status(tenant=Depends(identity)):
        from . import config
        upstream.reload_config()
        if not config.DISABLE_BACKGROUND_WORKERS:
            upstream.mirror.request_sync(tenant)
        try:
            with closing(upstream.connect()) as conn:conn.execute('SELECT 1').fetchone()
            database_ok=True
        except sqlite3.Error:database_ok=False
        try:free_bytes=shutil.disk_usage(upstream.db.parent).free
        except OSError:free_bytes=None
        from .system_backup import list_system_backups
        backups=list_system_backups(upstream,limit=5,reason='system')
        try:database_bytes=upstream.db.stat().st_size
        except OSError:database_bytes=None
        return {"configured": bool(upstream.key), "source": "unicorn", "credential_source": upstream.credential_source,
                "mode": "daily_sync", "workspace_id": upstream.workspace,
                "workspace_set": bool(upstream.workspace), "auto_sync": True,
                'cache_namespace':upstream.mirror.namespace(tenant),'sync':upstream.mirror.status(tenant),
                'sync_queue':upstream.mirror.queue_status(tenant), 'backups':backups,
                'rotation':rotation_router.rotation.worker_status(),
                'brand_alerts':upstream.mirror.brand_alerts(tenant),
                'storage':{'database_ok':database_ok,'database_bytes':database_bytes,'free_bytes':free_bytes,
                           'recording_limit_bytes':MAX_REPLAY_ARCHIVE_BYTES_PER_BRAND,
                           'low_disk':free_bytes is not None and free_bytes < MIN_FREE_DISK_BYTES + MAX_REPLAY_VIDEO_BYTES},
                'storage_mode':'server_database'}

    @router.get('/ops/backups')
    def list_backups(tenant=Depends(identity)):
        from .system_backup import list_system_backups
        return {'data':list_system_backups(upstream,limit=100)}

    @router.post('/ops/backups',status_code=201)
    def create_backup(tenant=Depends(identity)):
        from . import config
        from provider_api import _settings_path
        from .system_backup import backup_system_data
        result=backup_system_data(upstream,monitor_db=config.DB_PATH,reports_dir=config.REPORTS_DIR,
            settings_files={'ai':config.AI_SETTINGS_FILE,'provider_api':_settings_path()})
        return {'data':{key:result.get(key) for key in (
            'id','created_at','databases','media_files','media_bytes','report_files','report_bytes','private_config_files')}}

    @router.post('/ops/backups/{backup_id}/verify')
    def verify_backup(backup_id: str, tenant=Depends(identity)):
        from .system_backup import verify_system_backup
        return {'data':verify_system_backup(upstream,backup_id)}

    @router.get('/brands/{brand_id}/sync')
    def sync_status(ctx=Depends(owned)):
        return {'data':upstream.mirror.status(*ctx)}

    @router.post('/brands/{brand_id}/sync',status_code=202)
    def sync_brand(ctx=Depends(owned)):
        from . import config
        if config.DISABLE_BACKGROUND_WORKERS:
            raise HTTPException(503, '当前恢复实例已禁用后台同步')
        upstream.mirror.request_sync(*ctx,force=True)
        return {'data':upstream.mirror.status(*ctx)}

    @router.post("/settings")
    def configure_settings(payload: UpstreamSettingsInput, tenant=Depends(identity)):
        with rotation_router.rotation.transaction():
            result=upstream.configure(payload.api_key, payload.workspace_id, payload.data_action)
        upstream.mirror.request_sync(tenant,force=True)
        return result

    @router.get("/platforms")
    def platforms(request: Request, tenant=Depends(identity)):
        return display_read(upstream, request, tenant, '',
                            lambda: {'data': upstream.mirror.read(tenant, '', 'platforms', {'platforms': []})})

    @router.get("/brands")
    def brands(request: Request, tenant=Depends(identity)):
        return display_read(upstream, request, tenant, '', lambda: {'data': upstream.brands(tenant)})

    @router.post("/brands", status_code=201)
    def create_brand(payload: BrandInput, tenant=Depends(identity)):
        data = upstream.request("POST", "/brands", body=payload.model_dump())
        # Avoid turning a successful create into an apparent failure if a follow-up GET fails.
        upstream.invalidate(tenant, "", "cache:/brands:{}")
        current=upstream.mirror.read(tenant,'','brands',[])
        if isinstance(data,dict) and data.get('id'):
            upstream.put(tenant,'','mirror:brands',[r for r in current if r['id']!=data['id']]+[data])
            upstream.mirror.request_sync(tenant,data['id'],force=True)
        return {"data": data}

    @router.get("/brands/{brand_id}/topics")
    def topics(request: Request, ctx=Depends(owned)):
        return display_read(upstream, request, *ctx, lambda: {'data': upstream.topics(*ctx)})

    def validate_platforms(plan, existing=None):
        catalog = upstream.request("GET", "/platforms")
        available = {platform_key(row["platform"]) for row in catalog.get("platforms", [])}
        allowed = available | {platform_key(p) for p in (existing or {}).get("monitoring_platforms", [])}
        selected = plan.get("monitoring_platforms", (existing or {}).get("monitoring_platforms", []))
        if any(platform_key(p) not in allowed for p in selected): raise HTTPException(422, "平台已下线或不存在，请刷新平台列表")
        evidence = plan.get("screenshot_platforms", [])
        if not {platform_key(p) for p in evidence} <= {platform_key(p) for p in selected}: raise HTTPException(422, "存证平台必须属于监测范围")

    @router.post("/brands/{brand_id}/topics", status_code=201)
    def create_topics(payload: TopicsInput, ctx=Depends(owned)):
        tenant, brand = ctx
        with rotation_router.rotation.transaction():
            rotation_router.rotation.require_monitoring(brand)
            for topic in payload.topics: validate_platforms(topic.model_dump())
            data = upstream.request("POST", f"/brands/{brand}/topics", body=payload.model_dump())
            # Older list responses omit search_prompt; retain exact successful input.
            with state_lock:
                prompts, _ = upstream.get(tenant, brand, "question-texts")
                prompts = dict(prompts or {})
                for row in data.get("topics", []) if isinstance(data, dict) else []:
                    original = next((topic for topic in payload.topics if topic.keyword == row.get("keyword")), None)
                    if original and row.get("id"): prompts[row["id"]] = original.search_prompt
                upstream.put(tenant, brand, "question-texts", prompts)
                created=[]
                for row in data.get('topics',[]) if isinstance(data,dict) else []:
                    original=next((topic for topic in payload.topics if topic.keyword==row.get('keyword')),None)
                    if original and row.get('id'):created.append({**original.model_dump(),**row,'monitoring_enabled':row.get('monitoring_enabled',True)})
                if created:
                    current=upstream.mirror.read(tenant,brand,'topics',[])
                    ids={r['id'] for r in created}
                    upstream.put(tenant,brand,'mirror:topics',[r for r in current if r.get('id') not in ids]+created)
        upstream.mirror.request_sync(tenant,brand,force=True)
        return {"data": data}

    def require_topic(tenant, brand, topic):
        # Never authorize a mutation from a possibly stale analytical replica.
        current=upstream.request('GET',f'/brands/{brand}/topics')
        upstream.put(tenant,brand,'mirror:topics',current)
        row = next((r for r in current if r.get("id") == str(topic)), None)
        if row is None: raise HTTPException(404, "问题不属于当前品牌")
        return row

    @router.put("/brands/{brand_id}/topics/{topic_id}")
    def update_topic(topic_id: __import__('uuid').UUID, payload: PlanInput, ctx=Depends(owned)):
        tenant, brand = ctx
        with rotation_router.rotation.transaction():
            rotation_router.rotation.require_unmanaged(str(topic_id))
            if payload.monitoring_enabled is True:
                rotation_router.rotation.require_monitoring(brand)
            current = require_topic(tenant, brand, topic_id)
            body = payload.model_dump(exclude_none=True)
            if body.get('monitoring_enabled', current.get('monitoring_enabled')) is not False:
                rotation_router.rotation.require_monitoring(brand)
            validate_platforms(body, current)
            result=upstream.request("PUT", f"/topics/{topic_id}/monitoring-plan", body=body)
            current_topics=upstream.mirror.read(tenant,brand,'topics',[])
            upstream.put(tenant,brand,'mirror:topics',[{**r,**body} if r.get('id')==str(topic_id) else r for r in current_topics])
            upstream.mirror.request_sync(tenant,brand,force=True)
            return {"data": result}

    @router.delete("/brands/{brand_id}/topics/{topic_id}")
    def delete_topic(topic_id: __import__('uuid').UUID, ctx=Depends(owned)):
        tenant, brand = ctx
        rotation_router.rotation.require_unmanaged(str(topic_id))
        require_topic(tenant, brand, topic_id)
        result=upstream.request("DELETE", f"/topics/{topic_id}")
        upstream.put(tenant,brand,'mirror:topics',[r for r in upstream.mirror.read(tenant,brand,'topics',[]) if r.get('id')!=str(topic_id)])
        upstream.mirror.request_sync(tenant,brand,force=True)
        return {"data": result}

    @router.get("/brands/{brand_id}/data")
    def data(request: Request, days: int = Query(7, ge=1, le=180), platform: str = Query("", max_length=4000, pattern=r"^[a-z0-9,-]*$"), topic_id: __import__('uuid').UUID | None = None, view: Literal["dashboard", "visibility", "sentiment", "competitors", "citations"] = "dashboard", from_date: str = Query("", alias="from", max_length=10), to_date: str = Query("", alias="to", max_length=10), ctx=Depends(owned)):
        tenant, brand = ctx
        if from_date or to_date:
            try:
                start = datetime.strptime(from_date, "%Y-%m-%d").date()
                end = datetime.strptime(to_date, "%Y-%m-%d").date()
            except ValueError:
                raise HTTPException(422, "日期范围无效") from None
            if start.isoformat() != from_date or end.isoformat() != to_date or start > end or (end - start).days >= 180 or end > datetime.now(SHANGHAI).date():
                raise HTTPException(422, "日期范围无效")
        return display_read(upstream, request, *ctx, lambda: upstream.bundle(
            tenant, brand, days, platform, str(topic_id) if topic_id else "", view, from_date, to_date), days=days)

    @router.get("/brands/{brand_id}/sentiment-mentions")
    def sentiment_mentions(request: Request, days: int = Query(7, ge=1, le=180), platform: str = Query("", max_length=4000, pattern=r"^[a-z0-9,-]*$"), topic_id: __import__('uuid').UUID | None = None, sentiment: Literal["", "positive", "neutral", "negative"] = "", q: str = Query("", max_length=200), page: int = Query(1, ge=1, le=10000), page_size: int = Query(20, ge=1, le=100), from_date: str = Query("", alias="from", max_length=10), to_date: str = Query("", alias="to", max_length=10), ctx=Depends(owned)):
        tenant, brand = ctx
        if from_date or to_date:
            try:
                start = datetime.strptime(from_date, "%Y-%m-%d").date()
                end = datetime.strptime(to_date, "%Y-%m-%d").date()
            except ValueError:
                raise HTTPException(422, "日期范围无效") from None
            if start.isoformat() != from_date or end.isoformat() != to_date or start > end or (end - start).days >= 180 or end > datetime.now(SHANGHAI).date():
                raise HTTPException(422, "日期范围无效")
        def load():
            end=to_date or datetime.now(SHANGHAI).date().isoformat();start=from_date or (datetime.fromisoformat(end).date()-timedelta(days=days-1)).isoformat()
            rows=upstream.mirror.mentions(tenant,brand,start,end,{platform_key(p) for p in platform.split(',') if p},str(topic_id) if topic_id else '',sentiment,q)
            rows.sort(key=lambda r:r['snapshot_date'],reverse=True)
            return {'data': {'items':rows[(page-1)*page_size:page*page_size],'total':len(rows),'page':page,'size':page_size}}
        return display_read(upstream, request, *ctx, load, days=days)

    @router.get("/brands/{brand_id}/replays")
    def replays(request: Request, date: str = Query(default="", max_length=10), ctx=Depends(owned)):
        tenant, brand = ctx
        day = date or datetime.now(SHANGHAI).date().isoformat()
        try: parsed = datetime.strptime(day, "%Y-%m-%d").date()
        except ValueError: raise HTTPException(422, "日期格式错误") from None
        if parsed > datetime.now(SHANGHAI).date(): raise HTTPException(422, "不可查询未来日期")
        return display_read(upstream, request, *ctx, lambda: upstream.replay(tenant, brand, day))

    @router.get("/brands/{brand_id}/question-citations")
    def question_citations(request: Request, from_date: str = Query(..., alias="from", min_length=10, max_length=10), to_date: str = Query(..., alias="to", min_length=10, max_length=10), topic_id: __import__('uuid').UUID = Query(...), platform: Literal["deepseek", "doubao", "yuanbao", "wenxin", "qianwen"] = Query(...), ctx=Depends(owned)):
        tenant, brand = ctx
        try:
            start=datetime.strptime(from_date,"%Y-%m-%d").date()
            end=datetime.strptime(to_date,"%Y-%m-%d").date()
        except ValueError:raise HTTPException(422,"日期格式错误") from None
        if start.isoformat()!=from_date or end.isoformat()!=to_date or start>end or (end-start).days>179:
            raise HTTPException(422,"查询日期范围无效")
        if end>datetime.now(SHANGHAI).date():raise HTTPException(422,"不可查询未来日期")
        if not getattr(upstream,"mirror",None):raise HTTPException(503,"本地回答归档暂不可用")
        return display_read(upstream, request, *ctx, lambda: {
            'data': upstream.mirror.question_citations(tenant, brand, from_date, to_date, str(topic_id), platform)})

    @router.get("/brands/{brand_id}/replays/{day}/snapshots/{snapshot_id}/video")
    def replay_video(day: str, snapshot_id: str, ctx=Depends(owned)):
        tenant, brand = ctx
        try: parsed=datetime.strptime(day,"%Y-%m-%d").date()
        except ValueError: raise HTTPException(422,"日期格式错误") from None
        if parsed.isoformat()!=day or parsed>datetime.now(SHANGHAI).date():raise HTTPException(422,"日期无效")
        media=upstream.mirror.replay_video(tenant,brand,day,snapshot_id)
        if not media:raise HTTPException(404,"本地录屏尚未归档或文件不存在")
        path,media_type=media
        return FileResponse(path,media_type=media_type,headers={"Cache-Control":"private, max-age=3600","X-Content-Type-Options":"nosniff"})

    @router.get("/brands/{brand_id}/replays/{day}/snapshots/{snapshot_id}/screenshot")
    def replay_screenshot(day: str, snapshot_id: str, ctx=Depends(owned)):
        tenant, brand = ctx
        try: parsed=datetime.strptime(day,"%Y-%m-%d").date()
        except ValueError: raise HTTPException(422,"日期格式错误") from None
        if parsed.isoformat()!=day or parsed>datetime.now(SHANGHAI).date():raise HTTPException(422,"日期无效")
        media=upstream.mirror.replay_screenshot(tenant,brand,day,snapshot_id)
        if not media:raise HTTPException(404,"本地截图尚未归档或文件不存在")
        path,media_type=media
        return FileResponse(path,media_type=media_type,headers={"Cache-Control":"private, max-age=3600","X-Content-Type-Options":"nosniff"})

    @router.get("/brands/{brand_id}/sources")
    def sources(request: Request, ctx=Depends(owned)):
        return display_read(upstream, request, *ctx, lambda: source_list(*ctx))

    def source_list(tenant, brand):
        from .owned_sources import article_key
        from .reports import workspace_owned_sources
        registered = upstream.get(tenant,brand,'sources')[0] or []
        confirmed = workspace_owned_sources(upstream, tenant, brand, registered)
        candidates = upstream.get(tenant,brand,'source-candidates')[0] or []
        candidates.extend(row for row in registered if row.get('origin')=='owned-domain' and not row.get('confirmed'))
        candidates = list({article_key(row.get('url')):row for row in candidates}.values())
        known={article_key(row.get('url','')) for row in confirmed if article_key(row.get('url',''))}
        return {"data":[*confirmed,*[{**row,'confirmed':False} for row in candidates
            if article_key(row.get('url','')) and article_key(row.get('url','')) not in known]]}

    @router.post('/brands/{brand_id}/sources/analyze')
    def analyze_sources(payload: ArticleAnalysisInput, ctx=Depends(owned)):
        from . import config
        from article_import import analyze_articles
        tenant, brand = ctx
        settings = config.ai_settings()
        if not all(settings.get(k, '').strip() for k in ('base_url', 'api_key', 'model')):
            raise HTTPException(503, '请先在“系统设置”配置判定模型的地址、模型名称和密钥。')
        name = next((b.get('name', '') for b in upstream.brands(tenant) if b.get('id') == brand), '')
        try:
            result = analyze_articles(text=payload.text, brand=name, existing=set(payload.existing_urls), **settings)
        except ValueError as exc:
            raise HTTPException(502, str(exc)) from exc
        return {'data': {'brand_id': brand, **result}}

    @router.get('/brands/{brand_id}/owned-domains')
    def owned_domains(request: Request, ctx=Depends(owned)):
        return display_read(upstream, request, *ctx, lambda: {'data': upstream.get(*ctx, 'owned-domains')[0] or []})

    @router.post('/brands/{brand_id}/owned-domains', status_code=201)
    def create_domain(payload: OwnedDomainInput, ctx=Depends(owned)):
        tenant, brand = ctx
        with state_lock:
            rows = upstream.get(tenant, brand, 'owned-domains')[0] or []
            if any(r['domain'] == payload.domain for r in rows):
                raise HTTPException(409, '该域名已添加')
            if len(rows) >= 100:
                raise HTTPException(422, '每个品牌最多添加100个自有域名')
            row = {'id': str(uuid4()), **payload.model_dump(), 'created_at': now()}
            upstream.put(tenant, brand, 'owned-domains', [*rows, row])
        # Read collected citations only; a domain rule never launches a crawl.
        bundle = upstream.bundle(tenant, brand, 30, '', '', 'citations')
        with closing(upstream.connect()) as conn, conn:
            conn.execute('BEGIN IMMEDIATE')
            upstream._save_candidates(conn, upstream.scope, tenant, brand, bundle.get('citations', []))
        return {'data': row, 'sync_error': '域名已保存，引用数据暂不可用，请稍后刷新。' if bundle.get('errors') else None}

    @router.delete('/brands/{brand_id}/owned-domains/{domain_id}')
    def delete_domain(domain_id: __import__('uuid').UUID, ctx=Depends(owned)):
        tenant, brand = ctx
        with state_lock:
            rows = upstream.get(tenant, brand, 'owned-domains')[0] or []
            if not any(r['id'] == str(domain_id) for r in rows):
                raise HTTPException(404, '自有域名不存在')
            upstream.put(tenant, brand, 'owned-domains', [r for r in rows if r['id'] != str(domain_id)])
        return {'data': {'deleted': True}}

    def require_legacy_sources(tenant, brand):
        from .reports import workspace_article_list
        if workspace_article_list(upstream, tenant, brand) is not None:
            raise HTTPException(409, '该品牌已使用工作区文章清单，请刷新后在“自有文章”中操作')

    @router.post("/brands/{brand_id}/sources", status_code=201)
    def create_source(payload: SourceInput, ctx=Depends(owned)):
        tenant, brand = ctx
        # Serialize read-modify-write operations across FastAPI threadpool workers.
        with state_lock:
            require_legacy_sources(tenant, brand)
            rows = upstream.get(tenant, brand, "sources")[0] or []
            if len(rows) >= 500: raise HTTPException(422, "最多登记 500 篇文章")
            if any(article_key(r['url']) == article_key(payload.url) for r in rows): raise HTTPException(409, "文章已登记")
            row = {"id": str(uuid4()), **payload.model_dump(), "created_at": now(), "confirmed": True}
            upstream.put(tenant, brand, "sources", [*rows, row])
        return {"data": row}

    @router.delete("/brands/{brand_id}/sources/{source_id}")
    def delete_source(source_id: __import__('uuid').UUID, ctx=Depends(owned)):
        tenant, brand = ctx
        with state_lock:
            require_legacy_sources(tenant, brand)
            rows = upstream.get(tenant, brand, "sources")[0] or []
            upstream.put(tenant, brand, "sources", [r for r in rows if r["id"] != str(source_id)])
        return {"data": {"deleted": True}}

    @router.get("/brands/{brand_id}/meta")
    def meta(request: Request, ctx=Depends(owned)):
        return display_read(upstream, request, *ctx, lambda: {
            'data': upstream.get(*ctx, 'meta')[0] or {'groups': {}, 'followed': []}})

    @router.put("/brands/{brand_id}/meta")
    def save_meta(payload: MetaInput, ctx=Depends(owned)):
        tenant, brand = ctx
        if any(len(k) > 128 or len(v) > 100 for k, v in payload.groups.items()) or any(len(v) > 200 for v in payload.followed) or any(not v.strip() or len(v) > 100 for v in payload.question_groups): raise HTTPException(422, "分组或关注字段无效")
        with state_lock:
            current, _ = upstream.get(tenant, brand, "meta")
            updated = {"groups": {}, "followed": [], **(current or {}), **payload.model_dump(exclude_unset=True)}
            upstream.put(tenant, brand, "meta", updated)
        return {"data": updated}

    @router.get("/brands/{brand_id}/reports")
    def reports(request: Request, page: int = Query(1, ge=1, le=10000),
                page_size: int = Query(20, ge=1, le=100),
                report_type: Literal['', 'snapshot', 'trend'] = '', ctx=Depends(owned)):
        return display_read(upstream, request, *ctx,
                            lambda: report_list(*ctx, page, page_size, report_type))

    def report_list(tenant, brand, page=1, page_size=20, report_type=''):
        from .report_index import ensure_report_index
        ensure_report_index(upstream, tenant, brand)
        clauses = ['scope=?', 'tenant=?', 'brand=?']
        args = [upstream.scope, tenant, brand]
        if report_type:
            clauses.append('report_type=?')
            args.append(report_type)
        where = ' AND '.join(clauses)
        with closing(upstream.connect()) as conn:
            total = conn.execute('SELECT COUNT(*) FROM report_summaries WHERE ' + where, args).fetchone()[0]
            total_all = conn.execute('SELECT COUNT(*) FROM report_summaries WHERE scope=? AND tenant=? AND brand=?',
                                     (upstream.scope, tenant, brand)).fetchone()[0]
            rows = conn.execute('SELECT value FROM report_summaries WHERE ' + where +
                ' ORDER BY created_at DESC,report_id DESC LIMIT ? OFFSET ?',
                (*args, page_size, (page-1)*page_size)).fetchall()
        return {'data': [json.loads(row[0]) for row in rows],
                'page': page, 'page_size': page_size, 'total': int(total), 'total_all': int(total_all)}

    @router.post("/brands/{brand_id}/reports", status_code=201)
    def create_report(payload: ReportInput, ctx=Depends(owned)):
        from .reports import freeze_report, report_metadata
        tenant, brand = ctx
        return {'data': report_metadata(freeze_report(upstream, tenant, brand, payload))}

    @router.get("/brands/{brand_id}/reports/{report_id}")
    def report(report_id: __import__('uuid').UUID, ctx=Depends(owned)):
        tenant, brand = ctx
        row, _ = upstream.get(tenant, brand, "report:" + str(report_id))
        if row is None: raise HTTPException(404, "报告不存在")
        return {"data": row}

    @router.post("/brands/{brand_id}/article-drafts", status_code=201)
    def create_article_drafts(payload: ArticleDraftInput, ctx=Depends(owned)):
        # G-18: drafts are generated from mirrored data + customer
        # material only, adapted per publishing platform. Publishing
        # stays with the customer; nothing is submitted anywhere.
        from .article_generation import generate_drafts
        tenant, brand = ctx
        record = next((row for row in upstream.brands(tenant) if row.get("id") == brand), {})
        facts = {"name": record.get("name", ""), "website": record.get("website", ""), "description": record.get("description", "")}
        if payload.facts:
            facts.update({k: v for k, v in payload.facts.model_dump().items() if v})
        return {"data": generate_drafts(upstream, tenant, brand, payload.platforms, payload.days, facts)}

    @router.get("/brands/{brand_id}/article-drafts")
    def article_drafts(ctx=Depends(owned)):
        from .article_generation import list_drafts
        tenant, brand = ctx
        return {"data": list_drafts(upstream, tenant, brand)}

    state_lock = upstream._sources_lock

    @router.on_event("startup")
    def start_sync():
        from . import config
        if not config.DISABLE_BACKGROUND_WORKERS:
            upstream.mirror.start()

    @router.on_event("shutdown")
    def stop_sync():
        from . import config
        if config.DISABLE_BACKGROUND_WORKERS:
            return
        upstream.mirror.stop.set();upstream.mirror.wake.set()
        if upstream.mirror.thread:upstream.mirror.thread.join(timeout=30)

    return router
