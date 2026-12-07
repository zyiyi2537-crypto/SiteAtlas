"""Durable question rotation. Only explicitly managed topics may be deleted.

The explicit brand master switch also stops that brand's daily plans.

Reserve cost before creation; never retry an ambiguous mutation. Snapshot evidence
is committed locally before deletion. A stable local question survives upstream IDs.
"""
from __future__ import annotations

import copy
import hashlib
import json
import math
import threading
from contextlib import contextmanager, closing
from datetime import datetime, timedelta, timezone
from uuid import uuid4
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from .budget_allocation import distribute, paced_budget

TZ = timezone(timedelta(hours=8))
DEFAULT_PLATFORMS = ["deepseek-web", "doubao-app", "yuanbao-app", "wenxin-web", "qianwen-app"]
ALIASES = {"deepseek": "deepseek-web", "doubao": "doubao-app", "yuanbao": "yuanbao-app", "wenxin": "wenxin-web", "qianwen": "qianwen-web"}


def platform(value):
    return ALIASES.get(value, value)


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
        state["brands"].pop(brand, None)
        state.get("brand_monitoring", {}).pop(brand, None)
        state["questions"] = [row for row in state["questions"] if row.get("brand_id") != brand]
        state["jobs"] = [row for row in state["jobs"] if row.get("brand_id") != brand]
        self.save(state)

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
                    self.upstream.request('PUT', f"/topics/{topic['id']}/monitoring-plan", body={'monitoring_enabled': False})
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
        if any(not isinstance(prices.get(p), (int, float)) or not math.isfinite(prices[p]) or prices[p] < 0 for p in platforms):
            raise HTTPException(422, "部分平台已下线或缺少价格，请调整轮换平台")
        return round(sum(prices[p] for p in platforms), 4)

    def usage(self, state):
        today = self.clock().astimezone(TZ).date().isoformat()
        # A dispatched request keeps its reservation even when it fails or is
        # unresolved. Never assume a provider failure has refunded points.
        jobs = [j for j in state["jobs"] if j["status"] != "cancelled"]
        monthly = sum(j["cost"] for j in jobs if j["day"][:7] == today[:7])
        daily = sum(j["cost"] for j in jobs if j["day"] == today)
        return {"month": today[:7], "reserved_month": round(monthly, 4), "reserved_day": round(daily, 4), "remaining": round(max(0, state["settings"]["monthly_budget"] - state["settings"]["reserve_points"] - monthly), 4)}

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
        cooling = sum(datetime.fromisoformat(j["release_at"]) > now for j in state["jobs"] if j["status"] == "released" and j.get("release_at"))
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
        active = {j['question_id'] for j in state['jobs'] if j['status'] not in {'released', 'failed', 'cancelled'}}
        used = {j['question_id'] for j in state['jobs'] if j['day'] == today}
        history = {}
        for j in state['jobs']:
            if j.get('completed_at'):
                history[j['question_id']] = max(history.get(j['question_id'], ''), j['completed_at'])
        rows = []
        for brand, plan in sorted(state['brands'].items()):
            questions = [q for q in state['questions'] if q['brand_id'] == brand and q['enabled']]
            jobs = [j for j in state['jobs'] if j['brand_id'] == brand and j['status'] != 'cancelled']
            admitted = [j for j in jobs if j['day'] == today]
            candidates = sorted((q for q in questions if q['id'] not in active | used),
                                key=lambda q: (history.get(q['id'], ''), q['created_at'], q['id']))
            valid_price = all(type(prices.get(p)) in (int, float) and math.isfinite(prices[p]) and prices[p] >= 0 for p in plan['platforms'])
            cost = round(sum(prices[p] for p in plan['platforms']), 4) if valid_price else None
            permitted = self.monitoring_status(brand, state)['enabled']
            enabled = plan['enabled'] and brand in names and permitted
            priority = priorities.get(brand, {})
            reason = ('品牌监测已完全关闭' if not permitted else '客户已暂停参与自动轮换' if not plan['enabled'] else '客户已不在当前数据接口中' if brand not in names
                      else '请导入并启用监测问题' if not questions else '监测平台缺少有效价格，请调整平台' if not valid_price
                      else priority.get('reason', '按客户公平分享积分，优先安排最久未完成的问题'))
            rows.append({'brand_id': brand, 'name': names.get(brand, brand), 'enabled': enabled,
                         'library_count': len(questions), 'eligible_count': len(candidates),
                         'admitted_today': len(admitted), 'spent_today': round(sum(j['cost'] for j in admitted), 4),
                         'last_served': max((j['day'] for j in jobs), default=''),
                         'weight': priority.get('weight', 1), 'reason': reason, 'cost': cost,
                         'capacity': min(len(candidates), max(0, 100 - len(admitted))) if enabled and valid_price else 0,
                         'platforms': plan['platforms'], '_candidates': candidates})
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
        return {'day': today, 'generated_at': self.clock().isoformat(), 'mode': mode, 'source': source,
                'message': cache.get('message', '') if mode == 'ai' and valid else '按公平规则分配共享积分。',
                'ai_generated_at': cache.get('generated_at') if mode == 'ai' and valid else None,
                'enabled': settings['enabled'], 'start_hour': settings['start_hour'],
                'daily_target': daily_target, 'available_points': available, 'days_remaining': days,
                'balance_points': balance, 'available_slots': slots, 'remote_topics': len(remote), 'cooling_slots': cooling,
                'usage': usage, 'blockers': blockers, 'clients': rows}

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
        if not isinstance(balance, (float, int)) or not math.isfinite(balance):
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
        count = min(limit, max(0, plan["daily_limit"] - sum(j["day"] == today and j["brand_id"] == brand for j in state["jobs"])), slots, len(candidates), int((affordable + .00001) / cost) if cost else len(candidates))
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

    def _archive_ranks(self, state, job):
        """Deleting a topic removes its analytics upstream, so freeze them first."""
        if job.get('rank_archived_at'):
            return True
        rows = self.upstream.request('GET', f"/brands/{job['brand_id']}/rank-positions",
                                     params={'from': job['day'], 'to': job['day']})
        if not isinstance(rows, list):
            raise HTTPException(502, '排名归档格式异常，已保留上游问题等待重试')
        expected = set(job['platforms'])
        ranks = [{**row, 'platform': platform(row.get('platform', ''))} for row in rows
                 if row.get('topic_id') == job['upstream_id'] and row.get('date') == job['day']
                 and platform(row.get('platform', '')) in expected]
        self.upstream.put(self.upstream.owner, job['brand_id'], 'rotation-ranks:' + job['id'], ranks)
        # Brand-type questions may not receive the industry ranking metric.
        if job.get('topic_type') == 'industry' and {row['platform'] for row in ranks} < expected:
            job['error'] = '回答已归档并停止监测，排名统计尚未收齐；保留上游问题，暂不删除'
            self.save(state)
            return False
        job['rank_archived_at'] = self.clock().isoformat()
        job['error'] = ''
        self.save(state)
        return True

    def _manage(self, state, job):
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
            if self.cost(job["platforms"]) > job["cost"]:
                job["error"] = "平台价格已上涨，本次未提交，请重新预览预算"
                self._write(state, job, "cancelled")
                return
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
            matches = [r for r in rows if r.get("keyword") == job["keyword"]]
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
            if not any(r["id"] == job["upstream_id"] for r in rows):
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
        if late and not job.get("stopped_at"):
            self._write(state, job, "stopping")
            self.upstream.request("PUT", f"/topics/{job['upstream_id']}/monitoring-plan", body={"monitoring_enabled": False})
            job["stopped_at"] = self.clock().isoformat()
            self.save(state)
        # Read original day evidence, even after midnight. Never accept missing
        # response text as a completed five-platform observation.
        data = self.upstream.request("GET", f"/brands/{job['brand_id']}/crawl-replays", params={"date": job["day"]})
        topic = next((r for r in data.get("topics", []) if r.get("topic_id") == job["upstream_id"]), None)
        if topic:
            if topic.get("search_prompt") and topic["search_prompt"] != job["question"]:
                self.upstream.request("PUT", f"/topics/{job['upstream_id']}/monitoring-plan", body={"monitoring_enabled": False})
                job["error"] = "上游实际问题与原始输入不一致，已停用，请核对"
                job["stopped_at"] = self.clock().isoformat()
                self._write(state, job, "paused")
                return
            evidence = copy.deepcopy(topic)
            expected = set(job["platforms"])
            snapshots = [r for r in evidence.get("snapshots", []) if platform(r.get("platform", "")) in expected]
            for snapshot in snapshots:
                snapshot["platform"] = platform(snapshot["platform"])
            evidence["snapshots"] = snapshots
            complete = {platform(r["platform"]) for r in snapshots if r.get("snapshot_id") and str(r.get("raw_response", "")).strip()} >= expected
            # Retrying a failed stop may return an empty/partial replay. Never
            # replace a previously complete archive with that weaker response.
            if not job.get("completed_at") or complete:
                self.upstream.put(self.upstream.owner, job["brand_id"], "rotation-evidence:" + job["id"], {"day": job["day"], "question_id": job["question_id"], "question": job["question"], "upstream_id": job["upstream_id"], "topic": evidence, "archived_at": self.clock().isoformat()})
                job["snapshots"] = len(snapshots)
            if complete:
                job.setdefault("completed_at", self.clock().isoformat())
                self._write(state, job, "stopping")
        if not job.get("completed_at") and not late and status != "paused":
            self.save(state)
            return
        self._write(state, job, "stopping")
        self.upstream.request("PUT", f"/topics/{job['upstream_id']}/monitoring-plan", body={"monitoring_enabled": False})
        job["stopped_at"] = self.clock().isoformat()
        if not job.get("completed_at"):
            job["error"] = "当日未收齐原文，已停用避免跨日采集；保留名额等待归档，不计为完成"
            self._write(state, job, "paused")
            return
        # Archive is already committed. A signed video URL is retained as a link,
        # not represented as a permanently downloaded video.
        if not self._archive_ranks(state, job):
            return
        self._write(state, job, "deleting")
        result = self.upstream.request("DELETE", f"/topics/{job['upstream_id']}")
        conservative = self.clock() + timedelta(hours=25)
        try:
            release = datetime.fromisoformat(str(result.get("quota_releases_at", "")).replace("Z", "+00:00"))
            if release.tzinfo is None:
                release = conservative
        except (TypeError, ValueError):
            release = conservative
        job["release_at"] = max(release, self.clock() + timedelta(hours=24)).astimezone(timezone.utc).isoformat()
        job["error"] = ""
        self._write(state, job, "released")

    def tick(self):
        self.sync_monitoring()
        with self.transaction():
            state = self.load()
            # Bound a pass to < 5 minutes including network timeouts and persist
            # every transition before external writes.
            pending = [j for j in state["jobs"] if j["status"] not in {"released", "failed", "cancelled"}]
            pending.sort(key=lambda j: j.get("last_polled", ""))
            for job in pending[:4]:
                if self.stop.is_set():
                    break
                try:
                    self._manage(state, job)
                except HTTPException as exc:
                    job["error"] = str(exc.detail)
                    if job["status"] == "creating":
                        job["status"] = "failed" if exc.status_code in {400, 403, 409, 422, 429} else "uncertain"
                    if job["status"] == "deleting":
                        job["status"] = "delete_uncertain"
                    self.save(state)
                except Exception:
                    job["error"] = "轮换处理异常，状态已保留，请刷新核对"
                    self.save(state)
                finally:
                    job["last_polled"] = self.clock().isoformat()
                    self.save(state)
            state["last_tick"] = self.clock().isoformat()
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
                q["observations"] = len(completed)
                q["last_completed"] = max((j["completed_at"] for j in completed), default=None)
            allocation = copy.deepcopy(state.get('allocation'))
            if allocation:
                allocation['stale'] = allocation['day'] != self.clock().astimezone(TZ).date().isoformat() or allocation['mode'] != state['settings'].get('allocation_mode', 'manual') or state.get('allocation_fingerprint') != self._fingerprint(state)
                if state.get('allocation_error'):
                    allocation['stale'] = True
                    allocation['blockers'].append('本次未能更新分配：' + state['allocation_error'])
            return {"settings": state["settings"], "plan": state["brands"].get(brand, BrandPlan().model_dump()), "usage": self.usage(state), "questions": questions, "jobs": sorted(jobs, key=lambda j: j["created_at"], reverse=True)[:200], "total_jobs": len(jobs), "daily": {"day": day, "jobs": daily_jobs}, "last_tick": state.get("last_tick"), "error": state.get("error", ""), 'allocation': allocation, 'monitoring': self.monitoring_status(brand, state)}

    def report(self, brand):
        state = self.load()
        rows = []
        start = (self.clock().astimezone(TZ).date() - timedelta(days=30)).isoformat()
        for job in state["jobs"]:
            if job["brand_id"] == brand and job["day"] >= start:
                evidence, _ = self.upstream.get(self.upstream.owner, brand, "rotation-evidence:" + job["id"])
                if evidence:
                    rows.append({"job": job, "evidence": evidence})
        return {"brand_id": brand, "generated_at": self.clock().isoformat(), "questions": [q for q in state["questions"] if q["brand_id"] == brand], "observations": rows, "methodology": "按固定本地问题ID关联历次原始回答；部分平台未完成的记录单独标记。每日题目不同，日汇总不代表同题趋势。存证链接可能过期，回答和引用原文已归档。"}

    def require_unmanaged(self, identifier):
        state = self.load()
        if any(j.get("upstream_id") == identifier and j["status"] not in {"released", "failed", "cancelled"} for j in state["jobs"]):
            raise HTTPException(409, "该问题由轮换计划管理，请在轮换题库中调整参与状态，避免中断归档与回收")

    def loop(self):
        while not self.stop.is_set():
            try:
                self.upstream.reload_config()
                if self.upstream.key:
                    self.tick()
            except Exception:
                pass  # API status exposes per-job errors; no keys in worker logs.
            self.wake.wait(60)
            self.wake.clear()

    def start(self):
        if not self.thread:
            self.thread = threading.Thread(target=self.loop, name="question-rotation", daemon=True)
            self.thread.start()


def build_rotation_router(upstream, identity, owned):
    service = Rotation(upstream)
    router = APIRouter()

    @router.get("/rotation")
    def status(tenant=Depends(identity)):
        return {"data": service.status()}

    @router.put("/rotation/settings")
    def settings(payload: RotationSettings, tenant=Depends(identity)):
        return {"data": service.settings(payload)}

    @router.post('/rotation/allocation')
    def allocation(tenant=Depends(identity)):
        return {'data': service.allocation()}

    @router.get("/brands/{brand_id}/rotation")
    def brand_status(ctx=Depends(owned)):
        return {"data": service.status(ctx[1])}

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
        service.start()

    @router.on_event("shutdown")
    def shutdown():
        service.stop.set()
        service.wake.set()

    router.rotation = service
    return router
