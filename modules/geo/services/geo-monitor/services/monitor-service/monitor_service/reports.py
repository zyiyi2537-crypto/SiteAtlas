"""Freeze observations without submitting jobs or changing rotation plans."""
import copy
import json
import math
import sqlite3
from collections import Counter
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4
from fastapi import HTTPException

TZ = timezone(timedelta(hours=8))
META_FIELDS = ('id', 'title', 'days', 'created_at', 'report_type', 'period')
PRODUCTS = ('deepseek', 'doubao', 'yuanbao', 'wenxin', 'qianwen')
PLATFORMS = {p + '-' + channel for p in PRODUCTS for channel in ('app', 'web')}
ALIASES = dict(zip(PRODUCTS, ('deepseek-web', 'doubao-app', 'yuanbao-app', 'wenxin-web', 'qianwen-web')))
MIN_SENTIMENT_SCORE_SAMPLES = 10
ENTITY_ALIASES = {
    '苏州长光华芯': '长光华芯',
    '长光华芯科技': '长光华芯',
    'broadcom': '博通',
    '博通broadcom': '博通',
    '博通 broadcom': '博通',
}


def canonical_entity_name(value, *, is_our_brand=False, our_brand_name=''):
    if not isinstance(value, str):
        return ''
    normalized = ' '.join(value.strip().split())
    if is_our_brand and our_brand_name:
        return our_brand_name
    return ENTITY_ALIASES.get(normalized.casefold(), normalized)


def report_metadata(row):
    summary = dict(row.get('summary') or report_summary(row))
    sentiment = (row.get('bundle') or {}).get('sentiment') or {}
    total = (sentiment.get('total') or {}).get('total', 0)
    if isinstance(total, (int, float)) and not isinstance(total, bool) and 0 <= total < MIN_SENTIMENT_SCORE_SAMPLES:
        summary['health_score'] = None
        summary['health_label'] = '样本不足' if total else ''
        summary['sentiment_sample_count'] = int(total)
    return {**{key: row[key] for key in META_FIELDS if key in row}, 'summary': summary}


def report_summary(row):
    """Compact index of the frozen report, never a query for current brand data."""
    def finite(value):
        return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)

    def ratio(values):
        return sum(values) / len(values) if values else None

    def channel(value):
        return ALIASES.get(value, value)

    bundle = row.get('bundle') or {}
    window = row.get('period') or {}
    observations = [r for r in (row.get('observations') or []) if channel(r.get('platform')) in PLATFORMS
                    and (not window or window['from'] <= r.get('date', '') <= window['to'])]
    platforms = set()
    questions = set()
    if observations:
        mention, first, top3 = [], [], []
        competitors = Counter()
        our_entities = set()
        for r in observations:
            platforms.add(channel(r['platform']))
            questions.add(r['question_id'])
            entities = r.get('mentioned_brands')
            if not isinstance(entities, list):
                continue
            own = [e for e in entities if e.get('is_our_brand') is True]
            known = bool(own) or all(e.get('is_our_brand') is False for e in entities)
            if not known:
                continue
            mention.append(100 if own else 0)
            positions = [e['rank_position'] for e in own if finite(e.get('rank_position')) and e['rank_position'] > 0]
            if not own or positions:
                first.append(100 if positions and min(positions) == 1 else 0)
                top3.append(100 if positions and min(positions) <= 3 else 0)
            brand_name = (row.get('brand') or {}).get('name', '')
            row_entities = {}
            for entity in entities:
                name = canonical_entity_name(entity.get('entity_name'),
                                             is_our_brand=entity.get('is_our_brand') is True,
                                             our_brand_name=brand_name)
                if name:
                    row_entities[name] = row_entities.get(name, False) or entity.get('is_our_brand') is True
            competitors.update(row_entities.keys())
            our_entities.update(name for name, is_own in row_entities.items() if is_own)
        total_mentions = sum(competitors.values())
        summary = {'snapshot_count': len(observations), 'mention_rate': ratio(mention),
                   'first_rate': ratio(first), 'top3_rate': ratio(top3),
                   'sov': sum(competitors[n] for n in our_entities) / total_mentions * 100 if total_mentions else None}
    else:
        trends = [r for r in bundle.get('trend', []) if channel(r.get('platform')) in PLATFORMS
                  and finite(r.get('snapshot_count')) and r['snapshot_count'] > 0]
        platforms.update(channel(r['platform']) for r in trends)
        for r in (bundle.get('overview') or {}).get('topics', []):
            if r.get('topic_id') and r.get('snapshot_count', 0) > 0:
                questions.add(r['topic_id'])
        def average(key):
            valid = [r for r in trends if finite(r.get(key))]
            count = sum(r['snapshot_count'] for r in valid)
            return sum(r[key] * r['snapshot_count'] for r in valid) / count if count else None
        total_mentions = (bundle.get('competitor_summary') or {}).get('total_mentions')
        own = sum(c.get('mention_count', 0) for c in bundle.get('competitors', []) if c.get('is_our_brand'))
        summary = {'snapshot_count': sum(r['snapshot_count'] for r in trends),
                   'mention_rate': average('mention_rate_pct'), 'first_rate': average('first_place_rate_pct'),
                   'top3_rate': average('top3_rate_pct'), 'sov': own / total_mentions * 100 if finite(total_mentions) and total_mentions > 0 else None}
    sentiment = bundle.get('sentiment') or {}
    health = sentiment.get('health_score')
    sentiment_total = (sentiment.get('total') or {}).get('total', 0)
    enough_sentiment = finite(sentiment_total) and sentiment_total >= MIN_SENTIMENT_SCORE_SAMPLES
    summary.update(question_count=len(questions) if questions or observations else None,
                   platforms=sorted(platforms),
                   health_score=health if finite(health) and enough_sentiment else None,
                   health_label=(sentiment.get('health_label') or '') if enough_sentiment else '样本不足' if sentiment_total else '',
                   sentiment_sample_count=int(sentiment_total) if finite(sentiment_total) and sentiment_total >= 0 else 0,
                   data_source='archived' if observations else 'aggregate')
    return summary


def period_end(value, today):
    if not value:
        return today
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value or parsed > today:
            raise ValueError()
        return parsed
    except (ValueError, TypeError):
        raise HTTPException(422, '报告日期无效，不能选择未来日期') from None


def period(start, end):
    return {'from': start.isoformat(), 'to': end.isoformat()}


def interval_periods(start, end):
    """Partition evenly; never introduce a daily or <15-day trend bucket."""
    days = (end - start).days + 1
    count = max(1, days // 15)
    return [period(start + timedelta(days=i * days // count),
                   start + timedelta(days=(i + 1) * days // count - 1)) for i in range(count)]


def last_year(day):
    try:
        return day.replace(year=day.year - 1)
    except ValueError:
        return day.replace(year=day.year - 1, day=28)


def window_bundle(upstream, tenant, brand, start, end, views=('visibility', 'sentiment', 'competitors', 'citations')):
    combined = {'errors': {}}
    for view in views:
        try:
            bundle = upstream.bundle(tenant, brand, (end-start).days+1, ','.join(sorted(PLATFORMS)), '', view, start.isoformat(), end.isoformat())
            combined.update({k: v for k, v in bundle.items() if k not in ('errors', 'synced_at', 'filter')})
            combined['errors'].update(bundle.get('errors', {}))
        except HTTPException as exc:
            combined['errors'][view] = str(exc.detail)
    for key in ('trend', 'ranks', 'citations'):
        if key in combined:
            rows = combined[key]
            combined[key] = []
            for raw in rows:
                row = copy.deepcopy(raw)
                p = ALIASES.get(row.get('platform'), row.get('platform'))
                if (key != 'citations' or row.get('platform')) and p not in PLATFORMS:
                    continue
                if row.get('date') and not start.isoformat() <= row['date'] <= end.isoformat():
                    continue
                row['platform'] = p
                combined[key].append(row)
    combined['filter'] = period(start, end)
    return combined


def archive_observations(upstream, tenant, brand, state):
    """Stable local IDs survive deletion/recreation of upstream topics."""
    questions = [q for q in state.get('questions', []) if q['brand_id'] == brand]
    exact = {q['question']: q for q in questions}
    upstream_ids = {j.get('upstream_id'): j for j in state.get('jobs', []) if j['brand_id'] == brand}
    observations = {}

    def add(day, topic, local=None):
        if not isinstance(day, str) or len(day) != 10:
            return
        local = local or exact.get(topic.get('search_prompt', '')) or upstream_ids.get(topic.get('topic_id'))
        question_id = local['question_id'] if local and 'question_id' in local else local['id'] if local else topic.get('topic_id')
        if not question_id:
            return
        question = local.get('question') if local else topic.get('search_prompt') or topic.get('topic_keyword')
        for snap in topic.get('snapshots', []):
            p = ALIASES.get(snap.get('platform'), snap.get('platform'))
            if p not in PLATFORMS or not snap.get('raw_response', '').strip():
                continue
            row = {k: copy.deepcopy(snap[k]) for k in ('snapshot_id', 'mentioned_brands', 'citations', 'products') if k in snap}
            row.update(date=day, question_id=question_id, question=question or '未命名问题',
                       upstream_topic_id=topic.get('topic_id'),
                       group=exact.get(question, {}).get('group', ''), platform=p,
                       raw_response=snap['raw_response'][:800])
            observations[(day, question_id, p, snap.get('snapshot_id') or '')] = row

    with closing(upstream.connect()) as conn:
        rows = conn.execute("SELECT key,value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND (key LIKE 'replay:%' OR key LIKE 'rotation-evidence:%')", (upstream.scope, tenant, brand)).fetchall()
    for key, raw in sorted(rows, key=lambda r: r[0].startswith('rotation-evidence:')):
        data = json.loads(raw)
        if key.startswith('rotation-evidence:'):
            add(data.get('day'), data.get('topic', {}), {'question_id': data['question_id'], 'question': data['question']})
        else:
            for topic in data.get('topics', []):
                add(data.get('date'), topic)
    unique = {}
    for row in observations.values():
        key = (row['date'], row['platform'], row.get('snapshot_id') or row['question_id'])
        unique[key] = row
    return sorted(unique.values(), key=lambda r: (r['date'], r['question_id'], r['platform'])), questions


def workspace_owned_sources(upstream, tenant, brand, registered):
    """Combine registered sources with the complete article list saved in the workspace."""
    from .owned_sources import article_key

    try:
        with closing(upstream.connect()) as conn:
            row = conn.execute(
                "SELECT value FROM brand_workspaces WHERE scope=? AND tenant=? AND brand=? AND archived=0",
                (upstream.scope, tenant, brand),
            ).fetchone()
    except sqlite3.OperationalError:
        # Older installations may not have initialized workspace storage yet.
        row = None

    merged = [dict(source) for source in registered if isinstance(source, dict)]
    by_key = {article_key(source.get('url', '')): index for index, source in enumerate(merged)
              if article_key(source.get('url', ''))}
    if not row or not row[0]:
        return merged

    try:
        state = json.loads(row[0])
    except (TypeError, ValueError):
        return merged
    brand_state = state.get('brand') if isinstance(state, dict) else None
    if not isinstance(brand_state, dict):
        return merged

    urls = brand_state.get('websites')
    titles = brand_state.get('articleTitles')
    if not isinstance(urls, list):
        return merged
    title_by_key = {}
    if isinstance(titles, dict):
        title_by_key = {key: value.strip() for url, value in titles.items()
                        if isinstance(value, str) and value.strip()
                        for key in [article_key(url)] if key}

    for url in urls:
        key = article_key(url)
        if not key:
            continue
        title = title_by_key.get(key)
        existing_index = by_key.get(key)
        if existing_index is not None:
            if title:
                merged[existing_index]['title'] = title
            continue
        merged.append({'id': 'workspace-' + str(uuid4()), 'title': title or url, 'url': url})
        by_key[key] = len(merged) - 1
    return merged


def freeze_report(upstream, tenant, brand, payload, today=None):
    today = today or datetime.now(TZ).date()
    end = period_end(payload.end_date, today)
    start = end - timedelta(days=payload.days - 1)
    combined = window_bundle(upstream, tenant, brand, start, end)
    warnings = []
    sentiment_start = start
    if payload.report_type == 'snapshot':
        # A one-day visibility snapshot otherwise makes AI reputation look empty.
        # Match the reputation dashboard's default seven-day range while keeping
        # the selected-day visibility, ranking, competitor and citation metrics.
        sentiment_start = end - timedelta(days=6)
        recent = window_bundle(upstream, tenant, brand, sentiment_start, end, views=('sentiment',))
        if 'sentiment' in recent:
            combined['sentiment'] = recent['sentiment']
            combined['errors'].pop('sentiment', None)
        else:
            sentiment_start = start
            warnings.append('近7天 AI 口碑统计暂不可用，本报告暂以所选日期的口碑数据展示。')
    sentiment_period = period(sentiment_start, end)
    try:
        upstream.replay(tenant, brand, end.isoformat())
    except HTTPException:
        warnings.append('截止日期的回答同步暂不可用，使用已归档证据。')
    state = upstream.get(tenant, '', 'rotation:v1')[0] or {}
    archived, questions = archive_observations(upstream, tenant, brand, state)

    def select(a, b):
        return [r for r in archived if a.isoformat() <= r['date'] <= b.isoformat()]

    observations = select(start, end)
    observed = any(r.get('snapshot_count', 0) > 0 for r in combined.get('trend', []))
    if not observations and not observed:
        raise HTTPException(422, '所选日期范围没有有效检测样本，请选择已有数据的日期后再生成')
    if combined['errors']:
        warnings.append('部分统计未能读取，相应栏目显示暂无数据，不以0替代。')
    comparisons = {}
    if payload.report_type == 'trend':
        previous_end = start - timedelta(days=1)
        for key, a, b in [('previous', previous_end-timedelta(days=payload.days-1), previous_end),
                          ('year_over_year', last_year(start), last_year(end))]:
            comparisons[key] = {'period': period(a, b), 'observations': select(a, b)}
        methodology = '趋势型最短15天，按不短于15天的区间汇总；环比为紧邻的等长上期，同比为去年同日期。效果变化仅比较两期都有结构化提及结果的同一本地问题ID、同一平台及端；先算各问题平台的均值，再对共同组合等权比较。无共同样本则不计算涨跌，不用不同日抽题的差异代替趋势。'
    else:
        methodology = '快照型仅展示所选北京时间日期已采集的回答，反映当日截至生成时的数据，不代表全部问题或所有平台均已完成。'
    methodology += ' 未采集、失败或缺少结构化提及标记的回答不计为未提及。报告生成只读取数据，不启动监测、不改变轮询预算或题库。'
    if observations:
        if payload.report_type == 'snapshot':
            warnings.append('可见度、排名、竞品和引用按所选日期统计；AI口碑按报告截止日向前7天统计，与品牌口碑页默认范围一致。排名分仅使用已返回分值，不由排名位置猜算。')
        else:
            warnings.append('核心指标、排名、竞品和 AI 口碑基于报告区间；口碑使用独立结构化记录，样本量可能不同。排名分仅使用已返回分值，不由排名位置猜算。')
    else:
        warnings.append('本期只有区间统计，缺少逐题归档；同题对比及问题明细留空。')
    row = {'id': str(uuid4()), 'title': payload.title, 'days': payload.days,
           'created_at': datetime.now(timezone.utc).isoformat(), 'report_type': payload.report_type,
           'period': period(start, end), 'sentiment_period': sentiment_period,
           'intervals': interval_periods(start, end),
           'brand': next(r for r in upstream.brands(tenant) if r['id'] == brand),
           'bundle': combined, 'sources': workspace_owned_sources(
               upstream, tenant, brand, upstream.get(tenant, brand, 'sources')[0] or []),
           'observations': observations, 'questions': questions, 'comparisons': comparisons,
           'warnings': warnings, 'methodology': methodology, 'schema_version': 2,
           'replay': {'brand_id': brand, 'date': end.isoformat(), 'status': 'archived', 'topics': []}}
    row['summary'] = report_summary(row)
    upstream.put(tenant, brand, 'report:' + row['id'], row)
    return row
