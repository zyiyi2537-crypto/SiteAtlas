"""Durable question rotation. Only explicitly managed topics may be deleted.

The explicit brand master switch also stops that brand's daily plans.

Reserve cost before creation; never retry an ambiguous mutation. Snapshot evidence
is committed locally before deletion. A stable local question survives upstream IDs.
"""
from __future__ import annotations

import copy
import hashlib
import json
import logging
import math
import threading
from contextlib import contextmanager, closing
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from .budget_allocation import coverage_forecast, distribute, paced_budget, units
from .answer_archive import normalize, mention_status, archive_observations

LOGGER = logging.getLogger(__name__)

TZ = timezone(timedelta(hours=8))
DEFAULT_PLATFORMS = ["deepseek-web", "doubao-app", "yuanbao-app", "wenxin-web", "qianwen-app"]
platform = normalize


def quota_cooling(job, now):
    if job.get('status') != 'released':
        return False
    if not job.get('release_at'):
        return True
    try:
        release = datetime.fromisoformat(str(job['release_at']).replace('Z', '+00:00'))
        return release.tzinfo is None or release > now
    except (TypeError, ValueError):
        return True  # Invalid provider dates must not free paid slots.


def utcnow():
    return datetime.now(timezone.utc)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class RotationSettings(Strict):
    enabled: bool = False
    allocation_mode: Literal['manual', 'balanced', 'ai'] = 'manual'
    monthly_budget: float = Field(default=4890, ge=1, le=1000000, allow_inf_nan=False)
    reserve_points: float = Field(default=240, ge=0, le=1000000, allow_inf_nan=False)
    daily_budget: float = Field(default=150, ge=1, le=100000, allow_inf_nan=False)
    topic_limit: int = Field(default=200, ge=1, le=10000)
    start_hour: int = Field(default=9, ge=0, le=20)


class BrandPlan(Strict):
    enabled: bool = False
    daily_limit: int = Field(default=15, ge=1, le=100)
    platforms: list[str] = Field(default_factory=lambda: DEFAULT_PLATFORMS.copy(), min_length=1, max_length=10)

    @field_validator("platforms")
    @classmethod
    def supported(cls, values):
        allowed = {f"{name}-{channel}" for name in ["deepseek", "doubao", "yuanbao", "wenxin", "qianwen"] for channel in ["app", "web"]}
        values = list(dict.fromkeys(platform(v) for v in values))
        if any(v not in allowed for v in values):
            raise ValueError("轮换仅支持五个平台的APP和网页端")
        return values


class LibraryQuestion(Strict):
    question: str = Field(min_length=1, max_length=50)
    keyword: str = Field(default="", max_length=20)
    group: str = Field(default="", max_length=100)
    topic_type: str = Field(default="industry", pattern=r"^(brand|industry)$")


class LibraryImport(Strict):
    questions: list[LibraryQuestion] = Field(min_length=1, max_length=500)


class QuestionAnalysisInput(Strict):
    text: str = Field(min_length=1, max_length=40_000)


class QuestionToggle(Strict):
    enabled: bool


class RunInput(Strict):
    limit: int = Field(default=2, ge=1, le=100)


class RotationConfiguration(Strict):
    settings: RotationSettings
    plan: BrandPlan


class Rotation:
    def __init__(self, upstream, clock=utcnow):
        self.upstream = upstream
        self.clock = clock
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.thread = None
        with closing(upstream.connect()) as conn, conn:
            conn.execute("CREATE TABLE IF NOT EXISTS rotation_locks (id INTEGER PRIMARY KEY, owner TEXT, expires REAL)")

    @contextmanager
    def transaction(self):
        # Cross-process exclusion includes upstream mutations. A crashed operation
        # leaves a durable 'creating/deleting' state, which is reconciled, not replayed.
        with self.lock, self.upstream._settings_lock:
            owner = str(uuid4())
            with closing(self.upstream.connect()) as conn, conn:
                conn.execute("BEGIN IMMEDIATE")
                conn.execute("DELETE FROM rotation_locks WHERE expires < ?", (utcnow().timestamp(),))
                if conn.execute("SELECT 1 FROM rotation_locks WHERE id=1").fetchone():
                    raise HTTPException(409, "轮换正在处理，请稍后刷新")
                conn.execute("INSERT INTO rotation_locks VALUES (1,?,?)", (owner, utcnow().timestamp() + 300))
            try:
                yield
            finally:
                with closing(self.upstream.connect()) as conn, conn:
                    conn.execute("DELETE FROM rotation_locks WHERE owner=?", (owner,))

    def load(self):
        state, _ = self.upstream.get(self.upstream.owner, "", "rotation:v1")
        return state or {"settings": RotationSettings().model_dump(), "brands": {}, "questions": [], "jobs": [], "cursor": 0, "error": ""}

    def save(self, state):
        self.upstream.put(self.upstream.owner, "", "rotation:v1", state)

    def forget_brand(self, brand):
        state = self.load()
        ledger=state.setdefault('usage_ledger',[])
        known={row.get('job_id') for row in ledger}
        for job in state.get('jobs',[]):
            if job.get('brand_id')==brand and job.get('status')!='cancelled' and job.get('id') not in known:
                ledger.append({'job_id':job.get('id'),'day':job.get('day',''),'cost':job.get('cost',0)})
        state["brands"].pop(brand, None)
        state.get("brand_monitoring", {}).pop(brand, None)
        state["questions"] = [row for row in state["questions"] if row.get("brand_id") != brand]
        state["jobs"] = [row for row in state["jobs"] if row.get("brand_id") != brand]
        self.save(state)

    def archived_workspace_ids(self, tenant=None):
        self.upstream.reload_config()
        with closing(self.upstream.connect()) as conn:
            table = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='brand_workspaces'").fetchone()
            if not table:
                return set()
            rows = conn.execute(
                'SELECT brand FROM brand_workspaces WHERE scope=? AND tenant=? AND archived=1',
                (self.upstream.scope, tenant or self.upstream.owner),
            ).fetchall()
        return {str(row[0]) for row in rows}

    def set_archived_client_hidden(self, brand, tenant, hidden):
        with self.transaction():
            state = self.load()
            with closing(self.upstream.connect()) as conn:
                workspace = conn.execute(
                    'SELECT archived FROM brand_workspaces WHERE scope=? AND tenant=? AND brand=?',
                    (self.upstream.scope, tenant, brand),
                ).fetchone()
            if not workspace or not workspace[0]:
                raise HTTPException(409, '只能移除已删除工作区的品牌')
            monitoring = self.monitoring_status(brand, state)
            if not self.archived_client_can_be_hidden(brand, state):
                if monitoring.get('status') == 'stopping':
                    raise HTTPException(409, '该品牌正在停止监测，请等待停止确认后再移除')
                detail = '；'.join(monitoring.get('errors') or [])
                raise HTTPException(409, f'该品牌监测尚未确认停止，暂不能移除{": " + detail if detail else ""}')
            hidden_brands = set(state.get('allocation_hidden_archived_brands', []))
            if hidden:
                hidden_brands.add(brand)
            else:
                hidden_brands.discard(brand)
            state['allocation_hidden_archived_brands'] = sorted(hidden_brands)
            if hidden and isinstance(state.get('allocation'), dict):
                allocation = state['allocation']
                row = next((item for item in allocation.get('clients', []) if item.get('brand_id') == brand), None)
                if row:
                    allocation['clients'] = [item for item in allocation.get('clients', []) if item.get('brand_id') != brand]
                    removed = {item.get('brand_id'): item for item in allocation.get('removed_clients', [])}
                    removed[brand] = {'brand_id': brand, 'name': row.get('name', brand)}
                    allocation['removed_clients'] = list(removed.values())
                    state['allocation_fingerprint'] = self._fingerprint(state)
            self.save(state)
        return {'brand_id': brand, 'hidden': hidden}

    def archived_client_can_be_hidden(self, brand, state):
        monitoring = self.monitoring_status(brand, state)
        if monitoring.get('enabled', True):
            return False
        if monitoring.get('status') == 'stopped':
            return True
        # A deleted upstream brand has no topics left to run. Allow list cleanup
        # only when every local rotation job is already in a terminal state.
        if monitoring.get('status') != 'error' or '上游品牌不存在' not in monitoring.get('errors', []):
            return False
        terminal = {'released', 'failed', 'cancelled'}
        return not any(job.get('brand_id') == brand and job.get('status') not in terminal
                       for job in state.get('jobs', []))

    def monitoring_status(self, brand, state=None):
        state = state if state is not None else self.load()
        return copy.deepcopy(state.get('brand_monitoring', {}).get(brand, {'enabled': True, 'status': 'enabled'}))

    def require_monitoring(self, brand, state=None):
        if not self.monitoring_status(brand, state)['enabled']:
            raise HTTPException(409, '该品牌监测已关闭，请先重新允许品牌监测')

    def set_monitoring(self, brand, enabled):
        with self.transaction():
            state = self.load()
            previous = self.monitoring_status(brand, state)
            if enabled and not previous['enabled'] and previous['status'] != 'stopped':
                raise HTTPException(409, '请先等待全部监测停止，或重试停止后再重新允许监测')
            control = {'enabled': enabled, 'status': 'enabled' if enabled else 'stopping',
                       'updated_at': self.clock().isoformat(), 'errors': []}
            state.setdefault('brand_monitoring', {})[brand] = control
            if not enabled:
                for job in state['jobs']:
                    if job['brand_id'] == brand and job['status'] == 'reserved':
                        job['status'] = 'cancelled'
                        job['error'] = '品牌监测已关闭，本次未提交'
            # Persist the admission block before any external operation, even if
            # the upstream is unavailable. The worker finishes/reconciles stops.
            self.save(state)
            if not enabled:
                self._sync_monitoring(state, brand)
        self.wake.set()
        return self.monitoring_status(brand)

    def _sync_monitoring(self, state, brand):
        control = state['brand_monitoring'][brand]
        control.update(status='stopping', errors=[], checked_at=self.clock().isoformat())
        self.save(state)
        try:
            rows = self.upstream.request('GET', f'/brands/{brand}/topics')
            if not isinstance(rows, list) or any(not isinstance(r, dict) or not r.get('id') or not isinstance(r.get('monitoring_enabled'), bool) for r in rows):
                raise HTTPException(502, '监测计划状态不完整，暂不能确认全部停止')
            active = [r for r in rows if r['monitoring_enabled']]
            control.update(total_topics=len(rows), remaining_topics=len(active))
            stopped = {r['id'] for r in rows if not r['monitoring_enabled']}
            for topic in active[:4]:
                try:
                    # An idempotent disable is reconciled with a fresh GET on
                    # the next pass if its result is ambiguous. Never delete.
                    self._disable(brand, topic['id'])
                    stopped.add(topic['id'])
                    control['remaining_topics'] -= 1
                except HTTPException as exc:
                    control['errors'].append(str(exc.detail))
            for job in state['jobs']:
                if job['brand_id'] == brand and job.get('upstream_id') in stopped and job['status'] not in {'released', 'failed', 'cancelled', 'deleting', 'delete_uncertain'}:
                    job['stopped_at'] = self.clock().isoformat()
                    if not job.get('completed_at'):
                        job['status'] = 'paused'
                        job['error'] = '品牌监测已关闭，保留已采集证据并等待归档'
            if getattr(self.upstream,'mirror',None):
                self.upstream.put(self.upstream.owner,brand,'mirror:topics',[{**r,'monitoring_enabled':False} if r['id'] in stopped else r for r in rows])
            # Confirm from the server before claiming completion, including
            # the last successful batch and timed-out writes.
            if any(j['brand_id'] == brand and j['status'] in {'creating', 'uncertain'} for j in state['jobs']):
                control['errors'].append('存在创建结果待核对的任务，已阻止新提交；需确认该任务后才能完成品牌停用')
            control['status'] = 'error' if control['errors'] else 'stopping' if active else 'stopped'
            control['stopped_topics'] = len(rows) - control['remaining_topics']
        except HTTPException as exc:
            control.update(status='error', errors=[str(exc.detail)])
        except Exception:
            control.update(status='error', errors=['停用同步暂不可用，已阻止本平台继续提交，请稍后重试'])
        self.save(state)
        if control['status'] == 'stopping':
            self.wake.set()

    def sync_monitoring(self):
        with self.transaction():
            state = self.load()
            disabled = [(b, c) for b, c in state.get('brand_monitoring', {}).items() if not c['enabled']]
            due = [(b, c) for b, c in disabled if c['status'] == 'stopping' or
                   not c.get('checked_at') or (self.clock() - datetime.fromisoformat(c['checked_at'])).total_seconds() >= 60]
            if due:
                brand, _ = min(due, key=lambda row: row[1].get('checked_at', ''))
                self._sync_monitoring(state, brand)

    def settings(self, value):
        if value.reserve_points >= value.monthly_budget:
            raise HTTPException(422, "预留积分必须小于月度预算")
        with self.transaction():
            state = self.load()
            state["settings"] = value.model_dump()
            self.save(state)
        self.wake.set()
        return self.status()

    def brand_plan(self, brand, value):
        with self.transaction():
            state = self.load()
            state["brands"][brand] = value.model_dump()
            self.save(state)
        self.wake.set()
        return value.model_dump()

    def configure(self, brand, value):
        if value.settings.reserve_points >= value.settings.monthly_budget:
            raise HTTPException(422, '预留积分必须小于月度预算')
        with self.transaction():
            state = self.load()
            state['settings'] = value.settings.model_dump()
            state['brands'][brand] = value.plan.model_dump()
            self.save(state)
        self.wake.set()
        return self.status(brand)

    def import_questions(self, brand, values):
        with self.transaction():
            state = self.load()
            existing = {q["question"] for q in state["questions"] if q["brand_id"] == brand}
            added = 0
            if sum(q["brand_id"] == brand for q in state["questions"]) + len({v.question for v in values} - existing) > 2000:
                raise HTTPException(422, "每个品牌的题库最多保存2000题")
            for value in values:
                if value.question in existing:
                    continue
                state["questions"].append({"id": str(uuid4()), "brand_id": brand, **value.model_dump(), "enabled": True, "created_at": self.clock().isoformat()})
                existing.add(value.question)
                added += 1
            state["brands"].setdefault(brand, BrandPlan().model_dump())
            self.save(state)
        return {"added": added, "duplicates": len(values) - added}

    def toggle(self, brand, question, enabled):
        with self.transaction():
            state = self.load()
            row = next((q for q in state["questions"] if q["id"] == question and q["brand_id"] == brand), None)
            if row is None:
                raise HTTPException(404, "题库问题不存在")
            row["enabled"] = enabled
            self.save(state)
        return {"ok": True}

    def cost(self, platforms):
        catalog = self.upstream.request("GET", "/platforms")
        prices = {platform(p["platform"]): p.get("points") for p in catalog.get("platforms", [])}
        if any(type(prices.get(p)) not in (int, float) or not math.isfinite(prices[p]) or prices[p] < 0 for p in platforms):
            raise HTTPException(422, "部分平台已下线或缺少价格，请调整轮换平台")
        return round(sum(prices[p] for p in platforms), 4)

    def usage(self, state):
        today = self.clock().astimezone(TZ).date().isoformat()
        # A dispatched request keeps its reservation even when it fails or is
        # unresolved. Never assume a provider failure has refunded points.
        jobs = [j for j in state["jobs"] if j["status"] != "cancelled"]
        ledger=state.get('usage_ledger',[])
        monthly = sum(j["cost"] for j in jobs if j["day"][:7] == today[:7]) + sum(r.get('cost',0) for r in ledger if r.get('day','')[:7]==today[:7])
        daily = sum(j["cost"] for j in jobs if j["day"] == today) + sum(r.get('cost',0) for r in ledger if r.get('day')==today)
        month = [j for j in jobs if j['day'][:7] == today[:7]]
        undispatched = sum(j['cost'] for j in month if j['status'] == 'reserved')
        # Only a provider-confirmed, job-specific amount could settle this entry.
        confirmed = [j['confirmed_points'] for j in month if type(j.get('confirmed_points')) in (int,float)]
        return {"undispatched": round(undispatched,4), "confirmed_points": sum(confirmed) if confirmed else None,
                "unsettled": round(max(0, monthly - undispatched - sum(confirmed)), 4), "month": today[:7], "reserved_month": round(monthly, 4), "reserved_day": round(daily, 4), "remaining": round(max(0, state["settings"]["monthly_budget"] - state["settings"]["reserve_points"] - monthly), 4)}

    def inventory(self, state):
        brands = self.upstream.request("GET", "/brands")
        if not isinstance(brands, list):
            raise HTTPException(502, "品牌列表格式异常")
        remote = []
        for brand in brands:
            rows = self.upstream.request("GET", f"/brands/{brand['id']}/topics")
            if not isinstance(rows, list):
                raise HTTPException(502, "监测问题格式异常")
            remote.extend({**row, "brand_id": brand["id"]} for row in rows)
        now = self.clock()
        cooling = sum(quota_cooling(job, now) for job in state["jobs"])
        managed = {j.get("upstream_id") for j in state["jobs"]}
        external = [r for r in remote if r.get("monitoring_enabled") and r["id"] not in managed]
        remote_ids = {r["id"] for r in remote}
        queued = sum(j["status"] not in {"released", "failed", "cancelled"} and j.get("upstream_id") not in remote_ids for j in state["jobs"])
        slots = max(0, state["settings"]["topic_limit"] - len(remote) - cooling - queued)
        return remote, slots, external, cooling

    def _fingerprint(self, state):
        value = {'day': self.clock().astimezone(TZ).date().isoformat(), 'settings': state['settings'],
                 'brands': state['brands'],
                 'disabled_brands': sorted(b for b, c in state.get('brand_monitoring', {}).items() if not c['enabled']),
                 'allocation_hidden_archived_brands': sorted(set(state.get('allocation_hidden_archived_brands', []))),
                 'questions': sorted((q['brand_id'], q['id']) for q in state['questions'] if q['enabled'])}
        return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()

    def _advice_inputs(self, state):
        today = self.clock().astimezone(TZ).date()
        clients = []
        for brand, plan in sorted(state['brands'].items()):
            questions = [q for q in state['questions'] if q['brand_id'] == brand and q['enabled']]
            if not plan['enabled'] or not questions or not self.monitoring_status(brand, state)['enabled']:
                continue
            ids = {q['id'] for q in questions}
            jobs = [j for j in state['jobs'] if j['question_id'] in ids and j.get('completed_at')]
            covered = len({j['question_id'] for j in jobs if j['day'][:7] == today.isoformat()[:7]})
            last = max((j['completed_at'] for j in jobs), default=None)
            clients.append({'brand_id': brand, 'library_count': len(ids), 'covered_this_month': covered,
                            'uncovered_this_month': len(ids) - covered,
                            'coverage_rate': round(covered / len(ids), 4),
                            'days_since_completed': (today - datetime.fromisoformat(last).astimezone(TZ).date()).days if last else None})
        return clients

    def ensure_advice(self):
        """One durable AI attempt per day/configuration, outside the mutation lock."""
        with self.transaction():
            state = self.load()
            if state['settings'].get('allocation_mode', 'manual') != 'ai':
                return
            fingerprint = self._fingerprint(state)
            cache = state.get('allocation_advice', {})
            if cache.get('fingerprint') == fingerprint:
                if cache.get('source') != 'pending' or cache.get('expires', 0) > self.clock().timestamp():
                    return
            clients = self._advice_inputs(state)
            token = str(uuid4())
            state['allocation_advice'] = {'fingerprint': fingerprint, 'source': 'pending', 'token': token,
                                          'expires': self.clock().timestamp() + 120, 'priorities': {}}
            self.save(state)
        source, message, priorities = 'ai', 'AI根据覆盖情况建议权重，程序执行预算约束。', {}
        try:
            if clients:
                from . import config
                from rotation_advisor import advise
                priorities = advise(clients, **config.ai_settings())
        except Exception:
            # Never expose provider exceptions (they may contain credentials).
            source, message = 'fallback', 'AI建议暂不可用，本次按公平分配规则执行；次日或客户配置变化后重试。'
        with self.transaction():
            state = self.load()
            if self._fingerprint(state) == fingerprint and state.get('allocation_advice', {}).get('token') == token:
                state['allocation_advice'] = {'fingerprint': fingerprint, 'source': source, 'message': message,
                                              'priorities': priorities, 'generated_at': self.clock().isoformat()}
                self.save(state)

    def _coverage(self, questions, jobs, local, legacy_samples=None):
        enabled = {question['id'] for question in questions}
        current = local.strftime('%Y-%m')
        previous = (local.date().replace(day=1) - timedelta(days=1)).strftime('%Y-%m')
        covered, pending, blocked = set(), set(), set()
        samples = {current: set(), previous: set()}
        for job in jobs:
            qid = job['question_id']
            if qid not in enabled:
                continue
            month = job['day'][:7]
            if not job.get('completed_at'):
                if job['status'] in ('reserved','collecting') and month == current:
                    pending.add(qid)
                elif job['status'] not in ('released','failed','cancelled'):
                    blocked.add(qid)
                continue
            if month == current:
                covered.add(qid)
            if month in samples:
                samples[month].update((qid,p) for p in job.get('classified_products', []))
        for month, values in (legacy_samples or {}).items():
            if month in samples:
                samples[month].update((qid,product) for qid,product in values if qid in enabled)
        comparable = {qid for qid, _ in samples[current] & samples[previous]}
        return {'covered_count': len(covered), 'uncovered_count':len(enabled - covered),
                'coverage_rate':len(covered) / len(enabled) * 100 if enabled else 0,
                'in_flight_count':len(pending - covered), 'blocked_count':len(blocked - covered),
                'comparable_count':len(comparable)}

    def _allocation(self, state):
        """Calculate the entire account in one snapshot; no external mutations."""
        local = self.clock().astimezone(TZ)
        today = local.date().isoformat()
        settings = state['settings']
        usage = self.usage(state)
        remote, slots, external, cooling = self.inventory(state)
        balance = self.upstream.request('GET', '/account/balance').get('balance_points')
        if type(balance) not in (float, int) or not math.isfinite(balance):
            raise HTTPException(502, '无法读取实际可用积分')
        pending = sum(j['cost'] for j in state['jobs'] if j['status'] in {'reserved', 'creating', 'uncertain', 'collecting', 'stopping', 'paused'})
        balance_available = max(0, balance - settings['reserve_points'] - pending)
        daily_target, available, days = paced_budget(today=local.date(), daily=settings['daily_budget'],
            monthly_remaining=usage['remaining'], balance_available=balance_available, already_today=usage['reserved_day'])
        cache = state.get('allocation_advice', {})
        mode = settings.get('allocation_mode', 'manual')
        valid = cache.get('fingerprint') == self._fingerprint(state)
        source = cache.get('source') if mode == 'ai' and valid else 'balanced'
        priorities = cache.get('priorities', {}) if source == 'ai' else {}
        blockers = []
        if mode == 'manual':
            blockers.append('当前为固定题数模式，请切换到公平分配或AI智能分配。')
        if source == 'pending' or mode == 'ai' and not valid:
            blockers.append('AI正在计算客户优先级，请稍后刷新。')
        if any(j['status'] in {'creating', 'uncertain', 'deleting', 'delete_uncertain'} for j in state['jobs']):
            blockers.append('存在结果待确认的上游操作，需先核对，当前不提交新问题')
        if external:
            blockers.append(f'另有{len(external)}个每日监测问题处于开启状态，请先停用，避免预算外采集')
        if not slots:
            blockers.append('上游名额不足或删除额度尚未释放')
        if not available:
            blockers.append('今日共享预算已安排完，或月度预算、实际余额不足；已提交任务继续执行。')
        if local.hour >= 21:
            blockers.append('21点后不创建新监测，避免任务跨日重复采集')
        catalog = self.upstream.request('GET', '/platforms')
        prices = {platform(p['platform']): p.get('points') for p in catalog.get('platforms', [])}
        names = {b['id']: b.get('name', b['id']) for b in self.upstream.request('GET', '/brands')}
        archived_brands = self.archived_workspace_ids()
        hidden_archived_brands = set(state.get('allocation_hidden_archived_brands', []))
        active = {j['question_id'] for j in state['jobs'] if j['status'] not in {'released', 'failed', 'cancelled'}}
        used = {j['question_id'] for j in state['jobs'] if j['day'] == today}
        history = {}
        for j in state['jobs']:
            if j.get('completed_at'):
                history[j['question_id']] = max(history.get(j['question_id'], ''), j['completed_at'])
        rows = []
        legacy_brands = {j['brand_id'] for j in state['jobs'] if j.get('completed_at') and 'classified_products' not in j
                         and j['day'][:7] in (today[:7], (local.date().replace(day=1)-timedelta(days=1)).strftime('%Y-%m'))}
        for brand, plan in sorted(state['brands'].items()):
            workspace_archived = brand in archived_brands
            if workspace_archived and brand in hidden_archived_brands:
                continue
            questions = [q for q in state['questions'] if q['brand_id'] == brand and q['enabled']]
            jobs = [j for j in state['jobs'] if j['brand_id'] == brand and j['status'] != 'cancelled']
            admitted = [j for j in jobs if j['day'] == today]
            candidates = sorted((q for q in questions if q['id'] not in active | used),
                                key=lambda q: (history.get(q['id'], ''), q['created_at'], q['id']))
            valid_price = all(type(prices.get(p)) in (int, float) and math.isfinite(prices[p]) and prices[p] >= 0 for p in plan['platforms'])
            cost = round(sum(prices[p] for p in plan['platforms']), 4) if valid_price else None
            monitoring = self.monitoring_status(brand, state)
            permitted = monitoring['enabled']
            enabled = plan['enabled'] and brand in names and permitted and not workspace_archived
            priority = priorities.get(brand, {})
            reason = ('品牌监测总开关已关闭' if not permitted else '客户已暂停参与自动轮换' if not plan['enabled'] else '客户已不在当前数据接口中' if brand not in names
                      else '请导入并启用监测问题' if not questions else '监测平台缺少有效价格，请调整平台' if not valid_price
                      else priority.get('reason', '按客户公平分享积分，优先安排最久未完成的问题'))
            legacy_samples = {}
            if brand in legacy_brands:
                first = (local.date().replace(day=1)-timedelta(days=1)).replace(day=1).isoformat()
                archived, _ = archive_observations(self.upstream,self.upstream.owner,brand,state,first,today)
                for answer in archived:
                    if mention_status(answer) is not None:
                        legacy_samples.setdefault(answer['date'][:7],set()).add((answer['question_id'],answer['platform'].split('-')[0]))
            rows.append({'brand_id': brand, 'name': names.get(brand, brand), 'enabled': enabled,
                         'workspace_archived': workspace_archived,
                         'monitoring_status': monitoring.get('status', 'enabled'),
                         'monitoring_remaining_topics': monitoring.get('remaining_topics', 0),
                         'monitoring_errors': monitoring.get('errors', []),
                         'can_remove_archived': workspace_archived and self.archived_client_can_be_hidden(brand, state),
                         'library_count': len(questions), 'eligible_count': len(candidates),
                         'admitted_today': len(admitted), 'spent_today': round(sum(j['cost'] for j in admitted), 4),
                         'last_served': max((j['day'] for j in jobs), default=''),
                         'weight': priority.get('weight', 1), 'reason': reason, 'cost': cost,
                         'capacity': min(len(candidates), max(0, 100 - len(admitted))) if enabled and valid_price else 0,
                         'platforms': plan['platforms'], **self._coverage(questions, jobs, local, legacy_samples),
                         '_candidates': candidates})
        eligible = [r for r in rows if r['capacity']]
        counts = distribute(eligible, available, slots, local.date()) if not blockers else {}
        reference_rows = [{**r, 'capacity': min(100, r['library_count']), 'admitted_today': 0, 'spent_today': 0}
                          for r in rows if r['enabled'] and r['cost'] is not None and r['library_count']]
        reference = distribute(reference_rows, daily_target, settings['topic_limit'], local.date())
        for row in rows:
            row['count'] = counts.get(row['brand_id'], 0)
            row['estimated_points'] = round(row['count'] * (row['cost'] or 0), 4)
            row['reference_count'] = reference.get(row['brand_id'], 0)
            row['cycle_days'] = math.ceil(row['library_count'] / row['reference_count']) if row['reference_count'] else None
        blocked = bool(external or mode == 'manual' or source == 'pending' or mode == 'ai' and not valid
                       or any(j['status'] in {'creating','uncertain','deleting','delete_uncertain'} for j in state['jobs']))
        coverage_forecast(rows, now=local, days=days, settings=settings, balance_available=balance_available,
                          remaining=usage['remaining'], slots=slots, jobs=state['jobs'], blocked=blocked)
        return {'day': today, 'generated_at': self.clock().isoformat(), 'mode': mode, 'source': source,
                'message': cache.get('message', '') if mode == 'ai' and valid else '按公平规则分配共享积分。',
                'ai_generated_at': cache.get('generated_at') if mode == 'ai' and valid else None,
                'enabled': settings['enabled'], 'start_hour': settings['start_hour'],
                'daily_target': daily_target, 'available_points': available, 'days_remaining': days,
                'balance_points': balance, 'available_slots': slots, 'remote_topics': len(remote), 'cooling_slots': cooling,
                'usage': usage, 'blockers': blockers, 'clients': rows,
                'removed_clients': [{'brand_id': brand, 'name': names.get(brand, brand)}
                                    for brand in sorted(archived_brands & hidden_archived_brands)]}

    @staticmethod
    def public_allocation(allocation):
        result = copy.deepcopy(allocation)
        for row in result['clients']:
            for key in ('_candidates', 'capacity', 'last_served'):
                row.pop(key, None)
        return result

    def allocation(self):
        self.ensure_advice()
        with self.transaction():
            state = self.load()
            result = self.public_allocation(self._allocation(state))
            state['allocation'] = result
            state['allocation_fingerprint'] = self._fingerprint(state)
            state.pop('allocation_error', None)
            self.save(state)
        return result

    def _reserve(self, state, brand, questions, platforms, cost):
        today = self.clock().astimezone(TZ).date().isoformat()
        for question in questions:
            identifier = str(uuid4())
            keyword = question['question'][:11] + '-' + identifier[:8]
            state['jobs'].append({'id': identifier, 'brand_id': brand, 'question_id': question['id'],
                'question': question['question'], 'topic_type': question['topic_type'], 'keyword': keyword,
                'platforms': platforms, 'cost': cost, 'day': today, 'created_at': self.clock().isoformat(),
                'status': 'reserved', 'error': ''})

    def admit_shared(self):
        self.ensure_advice()
        with self.transaction():
            state = self.load()
            local = self.clock().astimezone(TZ)
            if not state['settings']['enabled'] or not state['settings']['start_hour'] <= local.hour < 21 or state['settings'].get('allocation_mode', 'manual') == 'manual':
                return
            result = self._allocation(state)
            for row in result['clients']:
                self._reserve(state, row['brand_id'], row['_candidates'][:row['count']], row['platforms'], row['cost'])
                if row['count']:
                    selected = {q['id'] for q in row['_candidates'][:row['count']]}
                    covered = {j['question_id'] for j in state['jobs'] if j['brand_id']==row['brand_id']
                               and j['day'][:7]==result['day'][:7] and j.get('completed_at')}
                    row['in_flight_count'] += len(selected - covered)
                row['admitted_today'] += row['count']
                row['spent_today'] = round(row['spent_today'] + row['estimated_points'], 4)
            result['available_points'] = round(result['available_points'] - sum(r['estimated_points'] for r in result['clients']), 4)
            result['available_slots'] -= sum(r['count'] for r in result['clients'])
            result['usage'] = self.usage(state)
            for row in result['clients']:
                row['count'], row['estimated_points'] = 0, 0
            state['allocation'] = self.public_allocation(result)
            state['allocation_fingerprint'] = self._fingerprint(state)
            state.pop('allocation_error', None)
            state['error'] = ''
            self.save(state)

    def preview(self, brand, limit):
        self.require_monitoring(brand)
        self.ensure_advice()
        with self.transaction():
            return self._preview(self.load(), brand, limit)

    def _preview(self, state, brand, limit):
        self.require_monitoring(brand, state)
        if state['settings'].get('allocation_mode', 'manual') != 'manual':
            result = self._allocation(state)
            row = next((r for r in result['clients'] if r['brand_id'] == brand), None)
            selected = row['_candidates'][:min(limit, row['count'])] if row else []
            blockers = result['blockers'].copy()
            if not selected and not blockers:
                blockers.append('当前客户今日份额已安排，或没有可用问题；剩余预算由其他客户共享。')
            return {**{k: result[k] for k in ('balance_points', 'available_slots', 'remote_topics', 'cooling_slots', 'usage')},
                    'brand_id': brand, 'questions': selected, 'count': len(selected), 'blockers': blockers,
                    'estimated_points': round(len(selected) * (row['cost'] or 0), 4) if row else 0,
                    'points_per_question': row['cost'] if row else 0, 'platforms': row['platforms'] if row else []}
        plan = state["brands"].get(brand, BrandPlan().model_dump())
        cost = self.cost(plan["platforms"])
        remote, slots, external, cooling = self.inventory(state)
        balance = self.upstream.request("GET", "/account/balance").get("balance_points")
        if type(balance) not in (float, int) or not math.isfinite(balance):
            raise HTTPException(502, "无法读取实际可用积分")
        usage = self.usage(state)
        pending = sum(j["cost"] for j in state["jobs"] if j["status"] in {"reserved", "creating", "uncertain", "collecting", "stopping", "paused"})
        affordable = max(0, min(usage["remaining"], state["settings"]["daily_budget"] - usage["reserved_day"], balance - state["settings"]["reserve_points"] - pending))
        active = {j["question_id"] for j in state["jobs"] if j["status"] not in {"released", "failed", "cancelled"}}
        today = self.clock().astimezone(TZ).date().isoformat()
        used_today = {j["question_id"] for j in state["jobs"] if j["day"] == today}
        history = {}
        for job in state["jobs"]:
            if job.get("completed_at"):
                history[job["question_id"]] = max(history.get(job["question_id"], ""), job["completed_at"])
        candidates = sorted((q for q in state["questions"] if q["brand_id"] == brand and q["enabled"] and q["id"] not in active | used_today), key=lambda q: (history.get(q["id"], ""), q["created_at"], q["id"]))
        count = min(limit, max(0, plan["daily_limit"] - sum(j["day"] == today and j["brand_id"] == brand for j in state["jobs"])), slots, len(candidates), units(affordable) // units(cost) if units(cost) else len(candidates))
        blockers = []
        if any(j["status"] in {"creating", "uncertain", "deleting", "delete_uncertain"} for j in state["jobs"]):
            blockers.append("存在结果待确认的上游操作，需先核对，当前不提交新问题")
        if external:
            blockers.append(f"另有{len(external)}个每日监测问题处于开启状态，请先停用，避免预算外采集")
        if not slots:
            blockers.append("上游名额不足或删除额度尚未释放")
        if cost > affordable:
            blockers.append("今日预算、月度预算或实际余额不足")
        if not candidates:
            blockers.append("没有待轮换问题，今天已检测的问题不会重复提交")
        if self.clock().astimezone(TZ).hour >= 21:
            blockers.append("21点后不创建新监测，避免任务跨日重复采集")
        selected = candidates[:count] if not blockers else []
        return {"brand_id": brand, "questions": selected, "count": len(selected), "estimated_points": round(len(selected) * cost, 4), "points_per_question": cost, "balance_points": balance, "available_slots": slots, "remote_topics": len(remote), "cooling_slots": cooling, "blockers": blockers, "usage": usage, "platforms": plan["platforms"]}

    def submit(self, brand, limit):
        self.require_monitoring(brand)
        self.ensure_advice()
        with self.transaction():
            state = self.load()
            preview = self._preview(state, brand, limit)
            if not preview["count"]:
                raise HTTPException(409, "；".join(preview["blockers"]) or "今天的品牌配额已用完")
            self._reserve(state, brand, preview['questions'], preview['platforms'], preview['points_per_question'])
            self.save(state)
        self.wake.set()
        return {"accepted": preview["count"], "estimated_points": preview["estimated_points"]}

    def _write(self, state, job, status):
        job["status"] = status
        job["updated_at"] = self.clock().isoformat()
        self.save(state)

    def _archive_ranks(self, state, job, rows):
        """Deleting a topic removes its analytics upstream, so freeze them first."""
        if job.get('rank_archived_at'):
            return True
        if isinstance(rows,Exception):
            raise rows
        if not isinstance(rows, list):
            raise HTTPException(502, '排名归档格式异常，已保留上游问题等待重试')
        expected = set(job['platforms'])
        ranks = [{**row, 'platform': platform(row.get('platform', ''))} for row in rows
                 if row.get('topic_id') == job['upstream_id'] and row.get('date') == job['day']
                 and platform(row.get('platform', '')) in expected]
        older = self.upstream.get(self.upstream.owner, job['brand_id'], 'rotation-ranks:' + job['id'])[0] or []
        by_channel = {row['platform']:row for row in older}
        for row in ranks:
            previous = by_channel.get(row['platform'], {})
            by_channel[row['platform']] = {**previous, **{k:v for k,v in row.items() if v is not None}}
        ranks = list(by_channel.values())
        self.upstream.put(self.upstream.owner, job['brand_id'], 'rotation-ranks:' + job['id'], ranks)
        # Brand-type questions may not receive the industry ranking metric.
        if job.get('topic_type') == 'industry' and {row['platform'] for row in ranks} < expected:
            job['error'] = '回答已归档并停止监测，排名统计尚未收齐；保留上游问题，暂不删除'
            job['next_retry_at']=(self.clock()+timedelta(minutes=15)).isoformat()
            self.save(state)
            return False
        job['rank_archived_at'] = self.clock().isoformat()
        job['error'] = ''
        self.save(state)
        return True

    def _archive_sentiment(self, state, job, rows):
        """Freeze labelled passages before deleting their only upstream topic.

        Labels may lag answers. Stop daily billing immediately, then allow up to
        24 hours for labels for platforms that actually mentioned our brand.
        Valid empty responses are explicit missing labels, never neutral labels.
        """
        if job.get('sentiment_archived_at') and rows is None:
            return True
        from .sentiment_archive import merge_mentions, record_key
        if isinstance(rows, Exception):
            raise rows
        if not isinstance(rows, list):
            raise HTTPException(502, '口碑数据尚未收齐，保留上游问题等待核对')
        rows = [{**r, 'local_question_id': job['question_id'], 'local_question': job['question']}
                for r in rows if platform(r.get('platform', '')) in set(job['platforms'])]
        evidence = self.upstream.get(self.upstream.owner, job['brand_id'], 'rotation-evidence:' + job['id'])[0] or {}
        snapshots = (evidence.get('topic') or {}).get('snapshots', [])
        expected = {platform(r.get('platform', '')) for r in snapshots
                    if mention_status(r) is True}
        previous = self.upstream.get(self.upstream.owner, job['brand_id'], 'rotation-sentiment:' + job['id'])[0] or {}
        combined = {record_key(r): r for r in previous.get('records', [])}
        combined.update({record_key(r): r for r in rows})
        rows = list(combined.values())
        found = {platform(r.get('platform', '')) for r in rows}
        missing = sorted(expected - found)
        job.setdefault('sentiment_wait_started_at', self.clock().isoformat())
        waited = self.clock() - datetime.fromisoformat(job['sentiment_wait_started_at'])
        # A late brand verdict can expand the set of platforms requiring sentiment.
        # Do not seal an empty archive while those verdicts are outstanding.
        incomplete = bool(missing or job.get('pending_mentions'))
        waiting = incomplete and waited < timedelta(hours=24)
        status = 'waiting' if waiting else 'partial' if incomplete and rows else 'unavailable' if incomplete else 'complete'
        archive = {'day': job['day'], 'question_id': job['question_id'], 'question': job['question'],
                   'upstream_id': job['upstream_id'], 'records': rows, 'missing_platforms': missing,
                   'status': status, 'archived_at': self.clock().isoformat()}
        # Annotation rows and the deletion prerequisite are committed together.
        merge_mentions(self.upstream, self.upstream.owner, job['brand_id'], rows,
                       archive_key='rotation-sentiment:' + job['id'], archive=archive)
        job['sentiment_archive_status'] = status
        job['sentiment_missing_platforms'] = missing
        if waiting:
            job.pop('sentiment_archived_at', None)
            job['error'] = '已停止监测，等待提及判定或口碑标注归档（最多24小时）'
            job['next_retry_at']=(self.clock()+timedelta(minutes=15)).isoformat()
            self.save(state)
            return False
        job['sentiment_archived_at'] = self.clock().isoformat()
        job['error'] = ''
        self.save(state)
        return True

    def _read_batch(self, jobs, reader=None):
        """Read a brand/day once per pass. Hold no mutation lock during GETs or downloads."""
        reader = reader or self.upstream
        from .sentiment_archive import fetch_mentions
        replays, ranks, prepared = {}, {}, {}
        for job in jobs:
            if job['status'] not in ('collecting', 'stopping', 'paused') or self.stop.is_set():
                continue
            brand, day = job['brand_id'], job['day']
            key = (brand, day)
            if key not in replays:
                try:
                    data = reader.request('GET', f'/brands/{brand}/crawl-replays', params={'date': day})
                    if not isinstance(data, dict) or not isinstance(data.get('topics'),list):
                        raise HTTPException(502, '对话归档格式异常')
                    replays[key] = {r.get('topic_id'):r for r in data['topics']}
                except Exception as exc:
                    replays[key] = exc
            try:
                if isinstance(replays[key], Exception):
                    raise replays[key]
                topic = self._prepare_topic(job, replays[key].get(job['upstream_id']), reader)
                if not job.get('rank_archived_at') and key not in ranks:
                    try:
                        ranks[key] = reader.request('GET', f'/brands/{brand}/rank-positions',
                                                           params={'from':day,'to':day})
                    except Exception as exc:
                        ranks[key] = exc
                mentions = None
                if topic and (not topic.get('search_prompt') or topic['search_prompt'] == job['question']):
                    snapshots = topic['snapshots']
                    complete = self._answered(snapshots) >= set(job['platforms'])
                    if (complete or job.get('completed_at')) and (not job.get('sentiment_archived_at') or job.get('pending_mentions')):
                        try:
                            mentions = fetch_mentions(reader, brand, day, day, job['upstream_id'])
                        except Exception as exc:
                            mentions = exc
                prepared[job['id']] = (topic, ranks.get(key), mentions)
            except Exception as exc:
                prepared[job['id']] = (exc, None, None)
        return prepared

    def _prepare_topic(self, job, topic, reader=None):
        reader = reader or self.upstream
        from .snapshot_merge import merge_snapshot
        brand = job['brand_id']
        previous = reader.get(reader.owner,brand,'rotation-evidence:'+job['id'])[0] or {}
        old = previous.get('topic') or {}
        if not topic and not old:
            return None
        topic = topic or {}
        if topic.get('search_prompt') and topic['search_prompt'] != job['question']:
            return topic
        def key(row):
            return (platform(row.get('platform', '')), row.get('snapshot_id') or '')
        snapshots = {key(r): r for r in old.get('snapshots',[])}
        for incoming in topic.get('snapshots', []):
            identity = key(incoming)
            if identity[0] in job['platforms']:
                snapshots[identity] = merge_snapshot(snapshots.get(identity), incoming,
                    source='rotation', saved_at=self.clock().isoformat())
        return {**old, **topic, 'snapshots': list(snapshots.values())}

    @staticmethod
    def _answered(snapshots):
        return {platform(r.get('platform')) for r in snapshots if r.get('snapshot_id')
                and isinstance(r.get('raw_response'), str) and r['raw_response'].strip()}

    def _store_evidence(self, job, topic):
        evidence = copy.deepcopy(topic)
        for snapshot in evidence['snapshots']:
            for field in ('video_url', 'video_preview_url', 'video_thumb_url', 'evidence_expires_at'):
                snapshot.pop(field, None)
        self.upstream.put(self.upstream.owner, job['brand_id'], 'rotation-evidence:' + job['id'],
                          {'day': job['day'], 'question_id': job['question_id'], 'question': job['question'],
                           'upstream_id': job['upstream_id'], 'topic': evidence, 'archived_at': self.clock().isoformat()})

    def _save_media(self, batch, prepared, reader):
        mirror = getattr(reader, 'mirror', None)
        if not mirror:
            return
        downloads = []
        for original in batch:
            topic = prepared.get(original['id'], (None,))[0]
            if not isinstance(topic, dict) or (topic.get('search_prompt') and topic['search_prompt'] != original['question']):
                continue
            snapshots = topic['snapshots']
            media = [r for r in snapshots if r.get('video_url') or r.get('video_preview_url')]
            # Stop all completed topics before the first slow download. Persist
            # the text first so an interrupted download cannot lose an answer.
            if not original.get('stopped_at') and self._answered(snapshots) >= set(original['platforms']):
                with self.transaction():
                    state = self.load()
                    job = next((j for j in state['jobs'] if j['id'] == original['id']), None)
                    if self.upstream.scope != reader.scope or job != original:
                        continue
                    self._store_evidence(job, topic)
                    job.setdefault('completed_at', self.clock().isoformat())
                    if media:
                        job['video_archive_status'] = 'retrying'
                    try:
                        self._stop_topic(state, job)
                    except Exception as exc:
                        self._record_failure(state, job, exc)
                        continue
                    original.update(job)
            if media:
                downloads.append((original, media))
        for job, media in downloads:
            for snapshot in media:
                if self.stop.is_set():
                    return
                try:
                    mirror._archive_video(job['brand_id'], job['day'], snapshot)
                except Exception as exc:
                    LOGGER.warning('Rotation media archive failed: %s', type(exc).__name__)
                    snapshot['video_archive_status'] = 'unavailable'

    def _disable(self, brand, identifier):
        result = self.upstream.request('PUT', f'/topics/{identifier}/monitoring-plan', body={'monitoring_enabled': False})
        if isinstance(result, dict) and result.get('monitoring_enabled') is False and result.get('id', identifier) == identifier:
            return
        # Some API versions only acknowledge the write. Require a positive
        # observation of this exact topic before treating it as stopped.
        rows = self.upstream.request('GET', f'/brands/{brand}/topics')
        if not isinstance(rows, list) or not any(isinstance(r, dict) and r.get('id') == identifier
                                                 and r.get('monitoring_enabled') is False for r in rows):
            raise HTTPException(502, '停用尚未确认，保留名额等待核对')

    def _stop_topic(self, state, job):
        if job.get('stopped_at'):
            return
        self._write(state, job, 'stopping')
        self._disable(job['brand_id'], job['upstream_id'])
        job['stopped_at'] = self.clock().isoformat()
        self.save(state)

    def _manage(self, state, job, prepared=None):
        status = job["status"]
        if status in {"released", "failed", "cancelled"}:
            return
        if status == "reserved":
            if not self.monitoring_status(job['brand_id'], state)['enabled']:
                job['error'] = '品牌监测已关闭，本次未提交'
                self._write(state, job, 'cancelled')
                return
            if job["day"] != self.clock().astimezone(TZ).date().isoformat() or self.clock().astimezone(TZ).hour >= 21:
                self._write(state, job, "cancelled")
                return
            if any(other['status'] in ('creating','uncertain','deleting','delete_uncertain') for other in state['jobs']):
                job['error'] = '存在未核对的创建或回收结果，暂缓提交'
                self.save(state)
                return
            if self.cost(job["platforms"]) > job["cost"]:
                job["error"] = "平台价格已上涨，本次未提交，请重新预览预算"
                self._write(state, job, "cancelled")
                return
            balance = self.upstream.request('GET', '/account/balance').get('balance_points')
            if type(balance) not in (float,int) or not math.isfinite(balance):
                raise HTTPException(502, '暂时无法核对余额，保留预留任务')
            reserved = sum(units(j['cost']) for j in state['jobs'] if j['status'] == 'reserved')
            if units(balance) < units(state['settings']['reserve_points']) + reserved:
                job['error'] = '实际余额不足，未发出创建请求'
                self._write(state, job, 'cancelled')
                return
            job['error'] = ''
            self._write(state, job, "creating")
            result = self.upstream.request("POST", f"/brands/{job['brand_id']}/topics", body={"topics": [{"keyword": job["keyword"], "search_prompt": job["question"], "topic_type": job["topic_type"], "monitoring_platforms": job["platforms"], "screenshot_platforms": []}]})
            rows = result.get("topics", []) if isinstance(result, dict) else []
            match = next((r for r in rows if r.get("keyword") == job["keyword"] and r.get("id")), None)
            if not match:
                self._write(state, job, "uncertain")
                return
            job["upstream_id"] = match["id"]
            self._write(state, job, "collecting")
            return
        if status in {"creating", "uncertain"}:
            rows = self.upstream.request("GET", f"/brands/{job['brand_id']}/topics")
            if not isinstance(rows,list) or any(not isinstance(r,dict) for r in rows):
                raise HTTPException(502, '监测计划状态不完整，暂不能确认创建')
            matches = [r for r in rows if r.get('keyword') == job['keyword'] and r.get('id')
                       and (not r.get('search_prompt') or r['search_prompt'] == job['question'])]
            if len(matches) == 1:
                job["upstream_id"] = matches[0]["id"]
                job["error"] = ""
                self._write(state, job, "collecting")
            else:
                job["error"] = "创建结果待确认，未自动重试；请联系运营核对上游"
                self._write(state, job, "uncertain")
            return
        if status in {"deleting", "delete_uncertain"}:
            rows = self.upstream.request("GET", f"/brands/{job['brand_id']}/topics")
            if not isinstance(rows,list) or any(not isinstance(r,dict) or not r.get('id') for r in rows):
                raise HTTPException(502, '监测计划状态不完整，暂不能确认回收')
            if not any(r["id"] == job["upstream_id"] for r in rows):
                job['error'] = ''
                job["release_at"] = (self.clock() + timedelta(hours=25)).isoformat()
                self._write(state, job, "released")
            else:
                job["error"] = "删除结果待确认，未重复删除；请联系运营核对上游"
                self._write(state, job, "delete_uncertain")
            return
        disabled = not self.monitoring_status(job['brand_id'], state)['enabled']
        late = disabled or self.clock().astimezone(TZ).strftime("%Y-%m-%d %H:%M") >= job["day"] + " 23:00"
        # Cut off future daily runs even when the evidence read is unavailable.
        # A failed replay GET must not prevent the stop request near midnight.
        if late:
            self._stop_topic(state, job)
        topic, ranks, mentions = prepared or (None, None, None)
        if isinstance(topic, Exception):
            raise topic
        video_pending=[]
        video_wait=timedelta(minutes=30)
        if topic:
            if topic.get("search_prompt") and topic["search_prompt"] != job["question"]:
                self._stop_topic(state, job)
                job["error"] = "上游实际问题与原始输入不一致，已停用，请核对"
                job["stopped_at"] = self.clock().isoformat()
                self._write(state, job, "paused")
                return
            evidence = topic
            expected = set(job["platforms"])
            snapshots = [r for r in evidence.get("snapshots", []) if platform(r.get("platform", "")) in expected]
            for snapshot in snapshots:
                snapshot["platform"] = platform(snapshot["platform"])
                had_video=bool(snapshot.get('video_url') or snapshot.get('video_preview_url'))
                if (had_video or snapshot.get('video_archive_status') in ('unavailable','storage_limit')) and snapshot.get('video_archive_status') not in ('saved','expired','too_large','untrusted'):
                    video_pending.append(snapshot)
            evidence["snapshots"] = snapshots
            terminal_media = [r for r in snapshots if r.get('video_archive_status') in ('expired','too_large','untrusted')]
            if video_pending:
                job.setdefault('video_archive_wait_started_at',self.clock().isoformat())
                try:video_wait=self.clock()-datetime.fromisoformat(job['video_archive_wait_started_at'])
                except (TypeError,ValueError):video_wait=timedelta(0)
                if video_wait<timedelta(minutes=30):
                    job['video_archive_status']='retrying'
                    job['next_retry_at']=(self.clock()+timedelta(minutes=15)).isoformat()
                else:
                    job['video_archive_status']='partial'
                job['video_archive_pending_platforms']=sorted({r['platform'] for r in video_pending})
            elif terminal_media:
                job['video_archive_status']='partial'
                job['video_archive_pending_platforms']=sorted({r['platform'] for r in terminal_media})
            else:
                job['video_archive_status']='complete'
                job['video_archive_pending_platforms']=[]
            collected = [r for r in snapshots if r.get('snapshot_id') and isinstance(r.get('raw_response'),str) and r['raw_response'].strip()]
            complete = {r['platform'] for r in collected} >= expected
            job['collected_platforms'] = sorted({r['platform'] for r in collected})
            job['classified_products'] = sorted({normalize(r['platform']).split('-')[0] for r in collected if mention_status(r) is not None})
            job['pending_citations'] = sum(not isinstance(r.get('citations'),list) for r in collected)
            job['pending_mentions'] = sum(mention_status(r) is None for r in collected)
            # Retrying a failed stop may return an empty/partial replay. Never
            # replace a previously complete archive with that weaker response.
            if not job.get("completed_at") or complete:
                self._store_evidence(job, evidence)
                job["snapshots"] = len(collected)
            if complete:
                job.setdefault("completed_at", self.clock().isoformat())
                self._write(state, job, "stopping")
        if not job.get("completed_at") and not late and status != "paused":
            self.save(state)
            return
        self._stop_topic(state, job)
        if not job.get("completed_at"):
            job["error"] = "当日未收齐原文，已停用避免跨日采集；保留名额等待归档，不计为完成"
            self._write(state, job, "paused")
            return
        # Analytics disappear with the upstream topic. Commit both datasets
        # locally before deletion; failures leave the topic stopped for retry.
        if not self._archive_ranks(state, job, ranks):
            return
        if not self._archive_sentiment(state, job, mentions):
            return
        if video_pending and video_wait<timedelta(minutes=30):
            job['error']='回答、排名和口碑已归档，正在重试保存本地录屏；暂缓回收上游名额'
            self._write(state,job,'stopping')
            return
        if job.get('pending_citations') or job.get('pending_mentions'):
            waited = self.clock() - datetime.fromisoformat(job['completed_at'])
            if waited < timedelta(hours=24):
                job['error'] = '提及判定或引用明细待补全，已停用，最多等待24小时'
                job['next_retry_at'] = (self.clock()+timedelta(minutes=15)).isoformat()
                self.save(state)
                return
        self._write(state, job, "deleting")
        result = self.upstream.request("DELETE", f"/topics/{job['upstream_id']}")
        if not isinstance(result, dict) or result.get('deleted') is not True or result.get('id', job['upstream_id']) != job['upstream_id']:
            raise HTTPException(502, '名额回收结果待核对')
        conservative = self.clock() + timedelta(hours=25)
        try:
            release = datetime.fromisoformat(str(result.get("quota_releases_at", "")).replace("Z", "+00:00"))
            if release.tzinfo is None:
                release = conservative
        except (TypeError, ValueError):
            release = conservative
        job["release_at"] = max(release, self.clock() + timedelta(hours=24)).astimezone(timezone.utc).isoformat()
        job["error"] = ('部分平台录屏未能保存在本地'
                         if job.get('video_archive_status')=='partial' else "")
        self._write(state, job, "released")

    @staticmethod
    def _retry_due(job, now):
        value=job.get('next_retry_at')
        if not value:return True
        try:
            retry_at=datetime.fromisoformat(str(value).replace('Z','+00:00'))
            if retry_at.tzinfo is None:retry_at=retry_at.replace(tzinfo=timezone.utc)
            return retry_at<=now
        except (TypeError,ValueError):return True

    def _record_failure(self, state, job, exc):
        now = self.clock()
        job['error'] = str(exc.detail) if isinstance(exc, HTTPException) else f'轮换处理异常（{type(exc).__name__}），状态已保留，请刷新核对'
        if job['status'] == 'creating':
            rejected = isinstance(exc, HTTPException) and exc.status_code in {400, 403, 409, 422, 429}
            job['status'] = 'failed' if rejected else 'uncertain'
        elif job['status'] == 'deleting':
            job['status'] = 'delete_uncertain'
        job['failure_count'] = int(job.get('failure_count', 0)) + 1
        delay = min(3600, 60 * 2 ** min(job['failure_count'] - 1, 6))
        job['next_retry_at'] = (now + timedelta(seconds=delay)).isoformat()
        job['retry_error_at'] = now.isoformat()
        job.setdefault('exception_since', now.isoformat())
        job['last_polled'] = now.isoformat()
        self.save(state)

    def tick(self):
        self.sync_monitoring()
        # Stop future billing before any potentially slow replay or media reads.
        with self.transaction():
            state = self.load()
            late = self.clock().astimezone(TZ).strftime('%Y-%m-%d %H:%M')
            due = [job for job in state['jobs'] if job['status'] in ('collecting','stopping','paused')
                   and not job.get('stopped_at') and self._retry_due(job,self.clock())
                   and (late >= job['day']+' 23:00' or not self.monitoring_status(job['brand_id'],state)['enabled'])]
            for job in due[:4]:
                try:
                    self._stop_topic(state,job)
                except Exception as exc:
                    self._record_failure(state, job, exc)
                    LOGGER.warning('Rotation stop check failed: %s',type(exc).__name__)
        with self.upstream._settings_lock:
            state = self.load()
            reader = copy.copy(self.upstream)
            reader.reload_config = lambda: None
            if getattr(self.upstream,'mirror',None):
                reader.mirror = copy.copy(self.upstream.mirror)
                reader.mirror.u = reader
            scope = reader.scope
        now = self.clock()
        pending = [j for j in state['jobs'] if j['status'] not in ('released','failed','cancelled')
                   and self._retry_due(j, now)]
        pending.sort(key=lambda j: (j['status'] == 'reserved' and bool(j.get('error')),j.get('last_polled', '')))
        batch = pending[:4]
        prepared = self._read_batch(batch, reader)
        self._save_media(batch, prepared, reader)
        with self.transaction():
            state = self.load()
            if self.upstream.scope != scope:
                return
            current = {j['id']:j for j in state['jobs']}
            for original in batch:
                if self.stop.is_set():
                    break
                job = current.get(original['id'])
                if job != original:
                    continue  # Another process or a brand stop changed the job during I/O.
                job.pop('next_retry_at',None)
                try:
                    self._manage(state, job, prepared.get(job['id']))
                    if job['status'] in ('uncertain','delete_uncertain'):
                        job['failure_count'] = job.get('failure_count',0) + 1
                        job['next_retry_at'] = (self.clock()+timedelta(minutes=5)).isoformat()
                    else:
                        job['failure_count']=0
                        if not job.get('next_retry_at') and job.pop('retry_error_at',None) and job['status']=='collecting':
                            job['error'] = ''
                except Exception as exc:
                    self._record_failure(state, job, exc)
                finally:
                    if job.get('error') or job['status'] in ('uncertain','delete_uncertain','paused'):
                        job.setdefault('exception_since', self.clock().isoformat())
                    else:
                        job.pop('exception_since',None)
                    job['revision'] = job.get('revision',0) + 1
                    job["last_polled"] = self.clock().isoformat()
                    self.save(state)
            state["last_tick"] = self.clock().isoformat()
            state["worker_error"] = ""
            state["worker_error_at"] = None
            self.save(state)
        local = self.clock().astimezone(TZ)
        if state["settings"]["enabled"] and state["settings"]["start_hour"] <= local.hour < 21:
            if state['settings'].get('allocation_mode', 'manual') != 'manual':
                try:
                    self.admit_shared()
                except HTTPException as exc:
                    # Keep current commitments, but make admission failures visible.
                    with self.transaction():
                        current = self.load()
                        current['allocation_error'] = str(exc.detail)
                        self.save(current)
                return
            # One brand admission per tick, rotate brand order for fairness.
            brands = [b for b, p in state["brands"].items() if p["enabled"] and self.monitoring_status(b, state)['enabled']]
            if brands:
                index = state.get("cursor", 0) % len(brands)
                try:
                    self.submit(brands[index], state["brands"][brands[index]]["daily_limit"])
                    note = "自动轮换已安排当前客户的今日问题"
                except HTTPException as exc:
                    note = str(exc.detail)
                with self.transaction():
                    state = self.load()
                    state["cursor"] = index + 1
                    state["error"] = note
                    self.save(state)

    def exceptions(self, jobs):
        """All outstanding exceptions, including jobs older than the recent history page."""
        rows = []
        now = self.clock()
        reasons = {'creating': '创建待核对', 'uncertain': '创建待核对', 'deleting':'回收待核对',
                   'delete_uncertain':'回收待核对', 'paused':'已停用，等待补全', 'failed':'提交失败'}
        for job in jobs:
            status = job.get('status') or 'unknown'
            if status in ('released', 'cancelled'):
                continue
            since = job.get('exception_since') or job.get('created_at')
            try:
                wait = max(0, int((now - datetime.fromisoformat(since)).total_seconds()))
            except (TypeError, ValueError):
                wait = None
            reason = job.get('error') or reasons.get(status) or ('任务状态缺失，请核对' if status == 'unknown' else None)
            if not reason and wait is not None and wait >= 3600:
                reason = '超过一小时未收齐回答' if not job.get('completed_at') else '归档或停用尚未完成'
            if reason:
                rows.append({**job,'wait_seconds':wait,'reason':reason,
                             'can_check':status in ('uncertain','creating','delete_uncertain','deleting')
                                         or bool(job.get('upstream_id'))})
        return sorted(rows, key=lambda r: r.get('created_at') or '')

    def check_job(self, brand, job_id):
        """Manual reconciliation only performs upstream GETs, even after a double click."""
        with self.transaction():
            state = self.load()
            job = next((j for j in state['jobs'] if j['brand_id']==brand and j['id']==job_id), None)
            if not job:
                raise HTTPException(404, '未找到当前品牌的轮询任务')
            if job['status'] in ('released','failed','cancelled','reserved'):
                return {'message':'任务已结束或尚未提交，无需核对'}
            if job['status'] in ('creating','uncertain','deleting','delete_uncertain'):
                self._manage(state,job)
                if job['status'] in ('collecting','released'):
                    job.pop('next_retry_at',None)
                    job.pop('exception_since',None)
                    job['failure_count'] = 0
                    message = '创建已确认，等待采集' if job['status']=='collecting' else '已确认回收，进入名额冷却期'
                else:
                    message = job['error']
            else:
                topics = self.upstream.request('GET', f'/brands/{brand}/topics')
                if not isinstance(topics, list):
                    raise HTTPException(502,'监测计划状态不完整，请稍后核对')
                topic = next((t for t in topics if t.get('id')==job.get('upstream_id')), None)
                message = ('上游列表中未找到该问题，保留本地任务' if not topic else
                           '上游监测已停用' if topic.get('monitoring_enabled') is False else
                           '上游监测仍开启' if topic.get('monitoring_enabled') is True else '上游监测开关待确认')
            job['last_check'] = message
            job['checked_at'] = self.clock().isoformat()
            self.save(state)
            return {'message':message}

    def status(self, brand=None):
        with self.lock:
            state = self.load()
            questions = [copy.deepcopy(q) for q in state["questions"] if not brand or q["brand_id"] == brand]
            jobs = [j for j in state["jobs"] if not brand or j["brand_id"] == brand]
            day = self.clock().astimezone(TZ).date().isoformat()
            question_groups = {q['id']: q.get('group', '') for q in questions}
            daily_jobs = [{**copy.deepcopy(j), 'group': question_groups.get(j['question_id'], '')}
                          for j in sorted(jobs, key=lambda j: j['created_at']) if j['day'] == day]
            for q in questions:
                completed = [j for j in jobs if j["question_id"] == q["id"] and j.get("completed_at")]
                q['covered_this_month'] = any(j['day'][:7] == day[:7] for j in completed)
                q["observations"] = len(completed)
                q["last_completed"] = max((j["completed_at"] for j in completed), default=None)
            allocation = copy.deepcopy(state.get('allocation'))
            if allocation:
                for row in allocation.get('clients', []):
                    monitoring = self.monitoring_status(row['brand_id'], state)
                    row['monitoring_status'] = monitoring.get('status', 'enabled')
                    row['monitoring_remaining_topics'] = monitoring.get('remaining_topics', 0)
                    row['monitoring_errors'] = monitoring.get('errors', [])
                    row['can_remove_archived'] = row.get('workspace_archived', False) and self.archived_client_can_be_hidden(row['brand_id'], state)
                    if row.get('reason') == '品牌监测已完全关闭':
                        row['reason'] = '品牌监测总开关已关闭'
                allocation['stale'] = allocation['day'] != self.clock().astimezone(TZ).date().isoformat() or allocation['mode'] != state['settings'].get('allocation_mode', 'manual') or state.get('allocation_fingerprint') != self._fingerprint(state)
                if state.get('allocation_error'):
                    allocation['stale'] = True
                    allocation['blockers'].append('本次未能更新分配：' + state['allocation_error'])
            return {"settings": state["settings"], "plan": state["brands"].get(brand, BrandPlan().model_dump()), "usage": self.usage(state), "questions": questions, "exceptions": self.exceptions(jobs), "jobs": sorted(jobs, key=lambda j: j["created_at"], reverse=True)[:200], "total_jobs": len(jobs), "daily": {"day": day, "jobs": daily_jobs}, "last_tick": state.get("last_tick"), "worker_error":state.get("worker_error", ""), "error": state.get("error", ""), 'allocation': allocation, 'monitoring': self.monitoring_status(brand, state)}

    def report(self, brand):
        state = self.load()
        end = self.clock().astimezone(TZ).date()
        start = end - timedelta(days=29)
        answers, questions = archive_observations(self.upstream, self.upstream.owner, brand, state,
                                                 start.isoformat(), end.isoformat())
        # Include only managed rounds. The same merged snapshots also feed the
        # dashboard and frozen PDF, including late fields from the daily replay.
        jobs = {job['id']: job for job in state['jobs'] if job['brand_id'] == brand}
        rounds = {}
        for row in answers:
            identifier = row['round_id']
            if identifier not in jobs:
                continue
            evidence = rounds.setdefault(identifier, {'day': row['date'], 'question_id': row['question_id'],
                'question': row['question'], 'topic': {'snapshots': []}})
            evidence['topic']['snapshots'].append({k:row[k] for k in (
                'snapshot_id','platform','raw_response','mentioned_brands','citations') if k in row})
        return {'brand_id': brand, 'generated_at': self.clock().isoformat(), 'questions': questions,
                'observations': [{'job':jobs[key], 'evidence':evidence} for key, evidence in rounds.items()],
                'methodology': '最近30天按本地问题和平台对比，保留每条回答与引用。部分平台未完成时单独标记，每日抽题不同，日汇总无法反映同题趋势。'}

    def require_unmanaged(self, identifier):
        state = self.load()
        if any(j.get("upstream_id") == identifier and j["status"] not in {"released", "failed", "cancelled"} for j in state["jobs"]):
            raise HTTPException(409, "该问题由轮换计划管理，请在轮换题库中调整参与状态，避免中断归档与回收")

    def worker_status(self):
        state = self.load()
        jobs = state.get('jobs', [])
        exceptions = self.exceptions(jobs)
        return {'last_tick': state.get('last_tick'), 'worker_error': state.get('worker_error') or state.get('allocation_error',''),
                'oldest_wait_seconds': max((r['wait_seconds'] for r in exceptions if r['wait_seconds'] is not None), default=None),
                'worker_error_at':state.get('worker_error_at'),
                'pending_jobs':sum(job.get('status') not in {'released','failed','cancelled'} for job in jobs),
                'failed_jobs':len(exceptions),
                'enabled':bool(state.get('settings',{}).get('enabled')),'worker_alive':bool(self.thread and self.thread.is_alive())}

    def loop(self):
        while not self.stop.is_set():
            try:
                self.upstream.reload_config()
                if self.upstream.key:
                    self.tick()
            except Exception as exc:
                try:
                    with self.transaction():
                        state=self.load()
                        state['worker_error']=str(exc.detail) if isinstance(exc,HTTPException) else f'轮询调度异常（{type(exc).__name__}），任务状态已保留'
                        state['worker_error_at']=self.clock().isoformat()
                        self.save(state)
                except Exception as failure:
                    LOGGER.error('Cannot persist rotation error: %s (%s)', type(exc).__name__, type(failure).__name__)
            self.wake.wait(60)
            self.wake.clear()

    def start(self):
        if not self.thread:
            self.thread = threading.Thread(target=self.loop, name="question-rotation", daemon=True)
            self.thread.start()


def build_rotation_router(upstream, identity, owned):
    service = Rotation(upstream)
    router = APIRouter()
    router.rotation = service

    @router.get("/rotation")
    def status(tenant=Depends(identity)):
        return {"data": service.status()}

    @router.put("/rotation/settings")
    def settings(payload: RotationSettings, tenant=Depends(identity)):
        return {"data": service.settings(payload)}

    @router.post('/rotation/allocation')
    def allocation(tenant=Depends(identity)):
        return {'data': service.allocation()}

    @router.delete('/rotation/allocation/clients/{brand_id}')
    def remove_archived_client(brand_id: __import__('uuid').UUID, tenant=Depends(identity)):
        return {'data': service.set_archived_client_hidden(str(brand_id), tenant, True)}

    @router.put('/rotation/allocation/clients/{brand_id}')
    def restore_archived_client(brand_id: __import__('uuid').UUID, tenant=Depends(identity)):
        return {'data': service.set_archived_client_hidden(str(brand_id), tenant, False)}

    @router.get("/brands/{brand_id}/rotation")
    def brand_status(ctx=Depends(owned)):
        return {"data": service.status(ctx[1])}

    @router.post('/brands/{brand_id}/rotation/jobs/{job_id}/check')
    def check(job_id: __import__('uuid').UUID, ctx=Depends(owned)):
        return {'data': service.check_job(ctx[1], str(job_id))}

    @router.get('/brands/{brand_id}/monitoring')
    def monitoring(ctx=Depends(owned)):
        return {'data': service.monitoring_status(ctx[1])}

    @router.put('/brands/{brand_id}/monitoring')
    def set_monitoring(payload: QuestionToggle, ctx=Depends(owned)):
        return {'data': service.set_monitoring(ctx[1], payload.enabled)}

    @router.put("/brands/{brand_id}/rotation/plan")
    def plan(payload: BrandPlan, ctx=Depends(owned)):
        return {"data": service.brand_plan(ctx[1], payload)}

    @router.put('/brands/{brand_id}/rotation/configuration')
    def configuration(payload: RotationConfiguration, ctx=Depends(owned)):
        return {'data': service.configure(ctx[1], payload)}

    @router.post("/brands/{brand_id}/rotation/questions", status_code=201)
    def add(payload: LibraryImport, ctx=Depends(owned)):
        return {"data": service.import_questions(ctx[1], payload.questions)}

    @router.post("/brands/{brand_id}/rotation/analyze")
    def analyze(payload: QuestionAnalysisInput, ctx=Depends(owned)):
        from . import config
        from question_import import analyze_questions
        brand = next((row for row in upstream.brands(ctx[0]) if row.get("id") == ctx[1]), {})
        existing = {q["question"] for q in service.status(ctx[1])["questions"]}
        settings = config.ai_settings()
        if not all(settings.get(key, "").strip() for key in ("base_url", "api_key", "model")):
            raise HTTPException(503, "请先在“系统设置”配置判定模型的 API 地址、模型名称和密钥。")
        try:
            result = analyze_questions(text=payload.text, brand=brand.get("name", ""), existing=existing, **settings)
        except ValueError as exc:
            raise HTTPException(502, str(exc)) from exc
        return {"data": {"brand_id": ctx[1], **result}}

    @router.put("/brands/{brand_id}/rotation/questions/{question_id}")
    def toggle(question_id: __import__('uuid').UUID, payload: QuestionToggle, ctx=Depends(owned)):
        return {"data": service.toggle(ctx[1], str(question_id), payload.enabled)}

    @router.post("/brands/{brand_id}/rotation/preview")
    def preview(payload: RunInput, ctx=Depends(owned)):
        return {"data": service.preview(ctx[1], payload.limit)}

    @router.post("/brands/{brand_id}/rotation/run", status_code=202)
    def run(payload: RunInput, ctx=Depends(owned)):
        return {"data": service.submit(ctx[1], payload.limit)}

    @router.get("/brands/{brand_id}/rotation/report")
    def report(ctx=Depends(owned)):
        return {"data": service.report(ctx[1])}

    @router.on_event("startup")
    def startup():
        from . import config
        if not config.DISABLE_BACKGROUND_WORKERS:
            service.start()

    @router.on_event("shutdown")
    def shutdown():
        from . import config
        if config.DISABLE_BACKGROUND_WORKERS:
            return
        service.stop.set()
        service.wake.set()

    return router
